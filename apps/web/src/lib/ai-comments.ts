// Paragraph comments shared through Supabase, plus calls to the AI reader endpoint.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReaderProfile } from "./ai-readers/cast.ts";
import type { Density } from "./ai-readers/moments.ts";

export type Comment = {
  id: string;
  block_id: string;
  chapter_id: string | null;
  author: "user" | "ai";
  profile_id: string | null;
  parent_id: string | null;
  reply_to: string | null;
  body: string;
  seq: number;
  created_at: string;
  /** Local-only: saved in this browser, not yet accepted by the server. */
  pending?: boolean;
};

export type Cast = {
  seed: string;
  profiles: ReaderProfile[];
  enabled: boolean;
  density: Density;
};

export type ThreadGroup = { root: Comment; replies: Comment[] };

const COLUMNS =
  "id,block_id,chapter_id,author,profile_id,parent_id,reply_to,body,seq,created_at";

/** Merge by id; server rows replace pending local copies. Sorted oldest first. */
export function mergeComments(a: Comment[], b: Comment[]): Comment[] {
  const byId = new Map<string, Comment>();
  for (const c of [...a, ...b]) {
    const prev = byId.get(c.id);
    if (!prev || (prev.pending && !c.pending)) byId.set(c.id, c);
  }
  return [...byId.values()].sort(
    (x, y) =>
      Number(!!x.pending) - Number(!!y.pending) ||
      x.seq - y.seq ||
      x.created_at.localeCompare(y.created_at),
  );
}

/** Top-level comments in order, each with its replies (one level). */
export function groupThread(comments: Comment[]): ThreadGroup[] {
  const groups = new Map<string, ThreadGroup>();
  const orphans: Comment[] = [];
  for (const c of comments)
    if (!c.parent_id) groups.set(c.id, { root: c, replies: [] });
  for (const c of comments) {
    if (!c.parent_id) continue;
    const g = groups.get(c.parent_id);
    if (g) g.replies.push(c);
    else orphans.push(c);
  }
  return [
    ...groups.values(),
    ...orphans.map((root) => ({ root, replies: [] })),
  ];
}

export function countByBlock(comments: Comment[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of comments)
    counts.set(c.block_id, (counts.get(c.block_id) || 0) + 1);
  return counts;
}

const cacheKey = (bookId: string) => "readmd:comments:" + bookId;
const outboxKey = "readmd:comment-outbox";

export function cachedComments(bookId: string): Comment[] {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(bookId)) || "[]");
  } catch {
    return [];
  }
}
export function cacheComments(bookId: string, comments: Comment[]) {
  try {
    localStorage.setItem(
      cacheKey(bookId),
      JSON.stringify(comments.slice(-3000)),
    );
  } catch {}
}

export type OutboxItem = {
  id: string;
  bookId: string;
  blockId: string;
  chapterId: string;
  parentId: string | null;
  replyTo: string | null;
  body: string;
  created: number;
};
export function readOutbox(): OutboxItem[] {
  try {
    return JSON.parse(localStorage.getItem(outboxKey) || "[]");
  } catch {
    return [];
  }
}
function writeOutbox(items: OutboxItem[]) {
  try {
    localStorage.setItem(outboxKey, JSON.stringify(items));
  } catch {}
}
export function asPending(item: OutboxItem): Comment {
  return {
    id: item.id,
    block_id: item.blockId,
    chapter_id: item.chapterId,
    author: "user",
    profile_id: null,
    parent_id: item.parentId,
    reply_to: item.replyTo,
    body: item.body,
    seq: Number.MAX_SAFE_INTEGER,
    created_at: new Date(item.created).toISOString(),
    pending: true,
  };
}

export async function loadCast(
  client: SupabaseClient,
  bookId: string,
): Promise<Cast | null> {
  const read = () =>
    client
      .from("readmd_ai_casts")
      .select("seed,profiles,enabled,density")
      .eq("book_id", bookId)
      .maybeSingle();
  let { data, error } = await read();
  if (error) throw new Error(error.message);
  if (!data) {
    const made = await callAi({ action: "cast", bookId });
    if (made.status !== "cast") return null;
    ({ data, error } = await read());
    if (error) throw new Error(error.message);
  }
  return (data as Cast) || null;
}

export async function loadComments(
  client: SupabaseClient,
  bookId: string,
  blockIds: string[],
) {
  const out: Comment[] = [];
  for (let i = 0; i < blockIds.length; i += 150) {
    const { data, error } = await client
      .from("readmd_comments")
      .select(COLUMNS)
      .eq("book_id", bookId)
      .in("block_id", blockIds.slice(i, i + 150))
      .order("seq");
    if (error) throw new Error(error.message);
    out.push(...(data as Comment[]));
  }
  return out;
}

/** Block ids whose automatic comments already finished, so they are not requested again. */
export async function finishedMoments(
  client: SupabaseClient,
  bookId: string,
  chapterId: string,
) {
  const { data } = await client
    .from("readmd_ai_jobs")
    .select("block_id,status")
    .eq("book_id", bookId)
    .eq("chapter_id", chapterId)
    .eq("kind", "moment")
    .in("status", ["completed", "failed"]);
  return new Set((data || []).map((r) => r.block_id as string));
}

/** Save a comment locally first, then send it. Returns the server row, or null if still queued. */
export async function postComment(
  client: SupabaseClient,
  item: OutboxItem,
): Promise<Comment | null> {
  writeOutbox([...readOutbox().filter((o) => o.id !== item.id), item]);
  return flushOne(client, item);
}

async function flushOne(
  client: SupabaseClient,
  item: OutboxItem,
): Promise<Comment | null> {
  const { data, error } = await client.rpc("readmd_post_comment", {
    p_id: item.id,
    p_book_id: item.bookId,
    p_block_id: item.blockId,
    p_chapter_id: item.chapterId,
    p_parent_id: item.parentId,
    p_reply_to: item.replyTo,
    p_body: item.body,
  });
  if (error) {
    // Validation errors will never succeed; drop them so the outbox cannot jam.
    if (
      /must be|not in this paragraph|not available|Missing/.test(error.message)
    )
      writeOutbox(readOutbox().filter((o) => o.id !== item.id));
    throw new Error(error.message);
  }
  writeOutbox(readOutbox().filter((o) => o.id !== item.id));
  return (data as Comment[])[0] || null;
}

/** Retry queued comments; returns the ones the server accepted. */
export async function flushOutbox(
  client: SupabaseClient,
): Promise<OutboxItem[]> {
  const sent: OutboxItem[] = [];
  for (const item of readOutbox()) {
    try {
      if (await flushOne(client, item)) sent.push(item);
    } catch {}
  }
  return sent;
}

export type AiResponse = {
  status: string;
  message?: string;
  reason?: string;
  added?: number;
};

export async function callAi(
  body: Record<string, string>,
): Promise<AiResponse> {
  try {
    const res = await fetch("/api/ai-readers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await res.json()) as AiResponse;
  } catch {
    return { status: "error", message: "Could not reach the AI readers." };
  }
}

export function newCommentId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // LAN HTTP lacks randomUUID; build a v4 uuid from random bytes.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
