// Server-side AI reader generation. Runs only in the Next.js API route, which holds
// the Gemini key and the Supabase service key. The browser sends ids, never prompts.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  type Block,
  type Chapter,
  type Manifest,
  blockText,
} from "../book-schema.ts";
import {
  generateCast,
  pickSpeakers,
  type ReaderProfile,
  TRAIT_CATALOG_VERSION,
} from "./cast.ts";
import { generateJson } from "./gemini.ts";
import { type Density, isMoment } from "./moments.ts";
import {
  buildMomentPrompt,
  responseSchema,
  type ThreadMessage,
  toCommentRows,
  validateMessages,
} from "./prompt.ts";
import { hashString, seededRng } from "./random.ts";

export type AiResult =
  | { status: "cast"; cast: CastInfo }
  | {
      status: "done" | "skipped" | "paused" | "busy" | "gone" | "failed";
      added?: number;
    }
  | { status: "limited"; reason: "chapter_cap" | "daily_cap" | "ip_cap" }
  | { status: "unconfigured" | "error"; message: string };

export type CastInfo = {
  profiles: ReaderProfile[];
  enabled: boolean;
  density: Density;
};

type Env = {
  url: string;
  serviceKey: string;
  geminiKey: string;
  model: string;
  dailyCap: number;
  ipCap: number;
  chapterCap: number;
};

function env(): Env | null {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    "";
  const geminiKey = process.env.GEMINI_API_KEY || "";
  if (!url || !serviceKey || !geminiKey) return null;
  const num = (v: string | undefined, d: number) =>
    v && Number.isFinite(+v) && +v >= 0 ? Math.floor(+v) : d;
  return {
    url,
    serviceKey,
    geminiKey,
    model: process.env.GEMINI_MODEL || "gemini-3.5-flash",
    dailyCap: num(process.env.AI_READERS_DAILY_CAP, 40),
    ipCap: num(process.env.AI_READERS_IP_DAILY_CAP, 30),
    chapterCap: num(process.env.AI_READERS_CHAPTER_CAP, 6),
  };
}

let client: SupabaseClient | null = null;
function db(e: Env) {
  if (!client)
    client = createClient(e.url, e.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  return client;
}

async function sharedOwner(sb: SupabaseClient): Promise<string> {
  const { data, error } = await sb
    .from("readmd_public_reader")
    .select("owner_id")
    .eq("singleton", true)
    .maybeSingle();
  if (error || !data?.owner_id)
    throw new Error(
      "Shared library setup is incomplete. Run supabase/003 and 004.",
    );
  return data.owner_id;
}

type BookRow = { book_id: string; object_path: string; manifest: Manifest };
async function liveBook(
  sb: SupabaseClient,
  owner: string,
  bookId: string,
): Promise<BookRow | null> {
  const { data, error } = await sb
    .from("readmd_books")
    .select("book_id,object_path,manifest")
    .eq("user_id", owner)
    .eq("book_id", bookId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// Small cache of parsed bundles: warm serverless instances skip the download.
const bundles = new Map<string, Promise<Map<string, Chapter>>>();
async function chapters(
  sb: SupabaseClient,
  book: BookRow,
): Promise<Map<string, Chapter>> {
  let entry = bundles.get(book.object_path);
  if (!entry) {
    entry = (async () => {
      const { data, error } = await sb.storage
        .from("readmd-books")
        .download(book.object_path);
      if (error || !data)
        throw new Error("Could not load the book from storage");
      const { default: JSZip } = await import("jszip");
      const zip = await JSZip.loadAsync(await data.arrayBuffer());
      const out = new Map<string, Chapter>();
      for (const c of book.manifest.chapters) {
        const f = zip.file(c.path);
        if (f) out.set(c.id, JSON.parse(await f.async("string")) as Chapter);
      }
      return out;
    })();
    bundles.set(book.object_path, entry);
    entry.catch(() => bundles.delete(book.object_path));
    while (bundles.size > 4) bundles.delete(bundles.keys().next().value!);
  }
  return entry;
}

const commentable = (b: Block) => b.type === "paragraph" || b.type === "quote";

function locate(
  chs: Map<string, Chapter>,
  manifest: Manifest,
  blockId: string,
) {
  for (const meta of manifest.chapters) {
    const ch = chs.get(meta.id);
    if (!ch) continue;
    const paragraphs = ch.blocks
      .filter(commentable)
      .map((b) => ({
        id: b.id,
        text: blockText(b).replace(/\s+/g, " ").trim(),
      }));
    const index = paragraphs.findIndex((p) => p.id === blockId);
    if (index !== -1) return { chapter: ch, paragraphs, index };
  }
  return null;
}

export async function ensureCast(
  sb: SupabaseClient,
  owner: string,
  bookId: string,
) {
  const read = () =>
    sb
      .from("readmd_ai_casts")
      .select("seed,profiles,enabled,density")
      .eq("owner_id", owner)
      .eq("book_id", bookId)
      .maybeSingle();
  let { data } = await read();
  if (!data) {
    const seed = crypto.randomUUID();
    await sb
      .from("readmd_ai_casts")
      .upsert(
        {
          owner_id: owner,
          book_id: bookId,
          seed,
          catalog_version: TRAIT_CATALOG_VERSION,
          profiles: generateCast(seed),
        },
        { onConflict: "owner_id,book_id", ignoreDuplicates: true },
      );
    ({ data } = await read());
  }
  if (!data) throw new Error("Could not create the reader cast");
  return data as {
    seed: string;
    profiles: ReaderProfile[];
    enabled: boolean;
    density: Density;
  };
}

type Row = {
  id: string;
  author: "user" | "ai";
  profile_id: string | null;
  parent_id: string | null;
  reply_to: string | null;
  body: string;
  block_id: string;
  book_id: string;
};

async function thread(
  sb: SupabaseClient,
  owner: string,
  bookId: string,
  blockId: string,
): Promise<Row[]> {
  const { data, error } = await sb
    .from("readmd_comments")
    .select("id,author,profile_id,parent_id,reply_to,body,block_id,book_id")
    .eq("owner_id", owner)
    .eq("book_id", bookId)
    .eq("block_id", blockId)
    .order("seq");
  if (error) throw new Error(error.message);
  return data as Row[];
}

async function recentSpeakers(
  sb: SupabaseClient,
  owner: string,
  bookId: string,
): Promise<string[]> {
  const { data } = await sb
    .from("readmd_comments")
    .select("profile_id")
    .eq("owner_id", owner)
    .eq("book_id", bookId)
    .eq("author", "ai")
    .order("seq", { ascending: false })
    .limit(8);
  return (data || []).map((r) => r.profile_id as string);
}

async function generate(
  e: Env,
  sb: SupabaseClient,
  owner: string,
  book: BookRow,
  cast: { profiles: ReaderProfile[] },
  where: NonNullable<ReturnType<typeof locate>>,
  jobKey: string,
  kind: "moment" | "reply",
  ip: string | null,
  triggerId?: string,
): Promise<AiResult> {
  const target = where.paragraphs[where.index];
  const claim = await sb.rpc("readmd_ai_claim", {
    p_job_key: jobKey,
    p_owner: owner,
    p_book_id: book.book_id,
    p_chapter_id: where.chapter.id,
    p_block_id: target.id,
    p_kind: kind,
    p_ip: ip,
    p_daily_cap: e.dailyCap,
    p_ip_cap: e.ipCap,
    p_chapter_cap: e.chapterCap,
    p_lease_seconds: 90,
  });
  if (claim.error) throw new Error(claim.error.message);
  const claimed = claim.data as string;
  if (
    claimed === "chapter_cap" ||
    claimed === "daily_cap" ||
    claimed === "ip_cap"
  )
    return { status: "limited", reason: claimed };
  if (claimed !== "claimed")
    return { status: claimed as "done" | "busy" | "gone" | "failed" };
  try {
    const rows = await thread(sb, owner, book.book_id, target.id);
    const messages: ThreadMessage[] = rows.map((r) => ({
      id: r.id,
      author: r.author,
      profileId: r.profile_id,
      replyTo: r.reply_to,
      text: r.body,
    }));
    const present = [
      ...new Set(rows.map((r) => r.profile_id).filter((x): x is string => !!x)),
    ];
    const speakers = pickSpeakers(
      cast.profiles,
      target.text,
      seededRng(jobKey),
      kind === "reply" ? 2 : 3,
      await recentSpeakers(sb, owner, book.book_id),
      kind === "reply" ? present : [],
    );
    const built = buildMomentPrompt(
      {
        bookTitle: book.manifest.title,
        chapterTitle: where.chapter.title,
        paragraphsUpToTarget: where.paragraphs
          .slice(0, where.index + 1)
          .map((p) => p.text),
        speakers,
        thread: messages,
        triggerId,
      },
      cast.profiles,
    );
    const ids = speakers.map((s) => s.id);
    const result = await generateJson({
      apiKey: e.geminiKey,
      model: e.model,
      prompt: built.prompt,
      schema: responseSchema(ids),
    });
    const { messages: valid } = validateMessages(
      result.json,
      ids,
      [...built.labels.keys()],
      built.max,
    );
    const parents = new Map(rows.map((r) => [r.id, r.parent_id]));
    const out = toCommentRows(
      valid,
      built.labels,
      messages,
      () => crypto.randomUUID(),
      (id) => parents.get(id) ?? null,
    );
    const done = await sb.rpc("readmd_ai_complete", {
      p_job_key: jobKey,
      p_rows: out,
      p_model: result.model,
      p_usage: result.usage ?? null,
    });
    if (done.error) throw new Error(done.error.message);
    return { status: "done", added: done.data as number };
  } catch (err) {
    await sb.rpc("readmd_ai_fail", {
      p_job_key: jobKey,
      p_error: (err as Error).message,
    });
    console.error(
      "ai-readers generation failed",
      jobKey,
      (err as Error).message,
    );
    return {
      status: "error",
      message: "The AI readers could not respond right now.",
    };
  }
}

export type AiRequest =
  | { action: "cast"; bookId: string }
  | { action: "moment"; bookId: string; blockId: string }
  | { action: "reply"; commentId: string };

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRequest(body: unknown): AiRequest | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const str = (k: string, re: RegExp) =>
    typeof b[k] === "string" && re.test(b[k] as string)
      ? (b[k] as string)
      : null;
  if (b.action === "cast" && str("bookId", ID))
    return { action: "cast", bookId: b.bookId as string };
  if (b.action === "moment" && str("bookId", ID) && str("blockId", ID))
    return {
      action: "moment",
      bookId: b.bookId as string,
      blockId: b.blockId as string,
    };
  if (b.action === "reply" && str("commentId", UUID))
    return { action: "reply", commentId: b.commentId as string };
  return null;
}

export async function handleAi(
  req: AiRequest,
  ipHash: string | null,
): Promise<AiResult> {
  const e = env();
  if (!e)
    return {
      status: "unconfigured",
      message: "AI readers are not configured on this server.",
    };
  const sb = db(e);
  const owner = await sharedOwner(sb);

  if (req.action === "cast") {
    if (!(await liveBook(sb, owner, req.bookId))) return { status: "gone" };
    const c = await ensureCast(sb, owner, req.bookId);
    return {
      status: "cast",
      cast: { profiles: c.profiles, enabled: c.enabled, density: c.density },
    };
  }

  let bookId: string, blockId: string, triggerId: string | undefined;
  if (req.action === "moment") {
    ({ bookId, blockId } = req);
  } else {
    const { data } = await sb
      .from("readmd_comments")
      .select("book_id,block_id,author")
      .eq("owner_id", owner)
      .eq("id", req.commentId)
      .maybeSingle();
    if (!data || data.author !== "user") return { status: "gone" };
    bookId = data.book_id;
    blockId = data.block_id;
    triggerId = req.commentId;
  }
  const book = await liveBook(sb, owner, bookId);
  if (!book) return { status: "gone" };
  const cast = await ensureCast(sb, owner, bookId);
  if (!cast.enabled) return { status: "paused" };
  const where = locate(await chapters(sb, book), book.manifest, blockId);
  if (!where) return { status: "gone" };
  const target = where.paragraphs[where.index];
  if (req.action === "moment") {
    if (!isMoment(cast.seed, target, cast.density))
      return { status: "skipped" };
    const key = `m:${bookId}:${blockId}:${hashString(target.text).toString(16)}`;
    return generate(e, sb, owner, book, cast, where, key, "moment", ipHash);
  }
  return generate(
    e,
    sb,
    owner,
    book,
    cast,
    where,
    `r:${req.commentId}`,
    "reply",
    ipHash,
    triggerId,
  );
}
