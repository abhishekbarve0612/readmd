import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import JSZip from "jszip";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { isMoment } from "./ai-readers/moments";

// End to end through the real route logic, real supabase-js and the real SQL:
// a tiny PostgREST stand-in forwards requests to PGlite, and Gemini is stubbed.
const owner = "11111111-1111-4111-8111-111111111111";
const db = new PGlite();
const geminiPrompts: string[] = [];
let geminiReply: (offered: string[]) => unknown = () => ({ messages: [] });

const paragraphs = Array.from({ length: 40 }, (_, i) => ({
  id: `p${i}`,
  text: `Paragraph ${i} where the narrator notices something specific about the old house and the letter on the table.`,
}));
const chapter = {
  id: "ch1",
  title: "Arrival",
  words: 0,
  blocks: paragraphs.map((p) => ({
    id: p.id,
    type: "paragraph",
    content: [{ type: "text", text: p.text }],
    source: [],
  })),
};
const manifest = {
  schemaVersion: 1,
  id: "book1",
  title: "Letters",
  source: { format: "markdown", sha256: "a".repeat(64) },
  converter: { version: "0.1.0", profile: "fast" },
  chapters: [
    {
      id: "ch1",
      title: "Arrival",
      path: "chapters/ch1.json",
      words: 0,
      depth: 0,
    },
  ],
  words: 0,
  issues: [],
};
let bundle: ArrayBuffer;

function where(params: URLSearchParams) {
  const clauses: string[] = [];
  const values: unknown[] = [];
  for (const [key, raw] of params) {
    if (["select", "order", "limit", "on_conflict", "columns"].includes(key))
      continue;
    const [op, ...rest] = raw.split(".");
    const value = rest.join(".");
    if (op === "eq")
      (values.push(value), clauses.push(`${key} = $${values.length}`));
    else if (op === "is" && value === "null") clauses.push(`${key} is null`);
    else if (op === "in") {
      const list = value
        .slice(1, -1)
        .split(",")
        .map((v) => v.replace(/^"|"$/g, ""));
      values.push(list);
      clauses.push(`${key} = any($${values.length})`);
    } else throw new Error("unsupported filter " + key + "=" + raw);
  }
  return {
    sql: clauses.length ? " where " + clauses.join(" and ") : "",
    values,
  };
}

async function postgrest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/storage/"))
    return new Response(bundle, {
      headers: { "content-type": "application/zip" },
    });
  const path = url.pathname.replace("/rest/v1/", "");
  if (path.startsWith("rpc/")) {
    const args = await request.json();
    const names = Object.keys(args);
    const sql = `select * from public.${path.slice(4)}(${names.map((n, i) => `${n} => $${i + 1}`).join(",")})`;
    const result = await db.query(
      sql,
      names.map((n) =>
        args[n] !== null && typeof args[n] === "object"
          ? JSON.stringify(args[n])
          : args[n],
      ),
    );
    const rows = result.rows as Record<string, unknown>[];
    const scalar =
      rows.length === 1 &&
      Object.keys(rows[0]).length === 1 &&
      Object.keys(rows[0])[0] === path.slice(4);
    return Response.json(scalar ? rows[0][path.slice(4)] : rows);
  }
  if (request.method === "GET") {
    const { sql, values } = where(url.searchParams);
    const order = url.searchParams.get("order");
    const limit = url.searchParams.get("limit");
    const rows = (
      await db.query(
        `select ${url.searchParams.get("select") || "*"} from public.${path}${sql}` +
          (order
            ? ` order by ${order.split(".")[0]} ${order.includes("desc") ? "desc" : "asc"}`
            : "") +
          (limit ? ` limit ${+limit}` : ""),
        values,
      )
    ).rows;
    const single = request.headers.get("accept")?.includes("vnd.pgrst.object");
    return single
      ? rows.length
        ? Response.json(rows[0])
        : new Response(null, { status: 406 })
      : Response.json(rows);
  }
  if (request.method === "POST") {
    const body = await request.json();
    const rows = Array.isArray(body) ? body : [body];
    for (const row of rows) {
      const cols = Object.keys(row);
      await db.query(
        `insert into public.${path}(${cols.join(",")}) values(${cols.map((_, i) => `$${i + 1}`).join(",")}) on conflict do nothing`,
        cols.map((c) =>
          row[c] !== null && typeof row[c] === "object"
            ? JSON.stringify(row[c])
            : row[c],
        ),
      );
    }
    return new Response(null, { status: 201 });
  }
  throw new Error("unsupported " + request.method + " " + url);
}

beforeAll(async () => {
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify(manifest));
  zip.file("chapters/ch1.json", JSON.stringify(chapter));
  bundle = await zip.generateAsync({ type: "arraybuffer" });
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id bigint generated always as identity primary key,bucket_id text,name text);`);
  const sql = (n: string) =>
    readFileSync(new URL(`../../../../supabase/${n}`, import.meta.url), "utf8");
  await db.exec(sql("002_readmd_books_sync.sql"));
  await db.query(
    "insert into public.readmd_books(user_id,book_id,manifest,object_path,content_hash) values($1,'book1',$2::jsonb,$3,$4)",
    [
      owner,
      JSON.stringify(manifest),
      `${owner}/book1/${"a".repeat(64)}.readmd.zip`,
      "a".repeat(64),
    ],
  );
  await db.exec(sql("003_readmd_public_reader.sql"));
  await db.exec(sql("004_readmd_ai_readers.sql"));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://server-test.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test");
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubEnv("AI_READERS_CHAPTER_CAP", "2");
  const realFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url.includes("generativelanguage.googleapis.com")) {
        const prompt = (await request.json()).contents[0].parts[0]
          .text as string;
        geminiPrompts.push(prompt);
        const offered = [...prompt.matchAll(/^(r\d+) "/gm)].map((m) => m[1]);
        return Response.json({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify(geminiReply(offered)) }],
              },
            },
          ],
          usageMetadata: { totalTokenCount: 42 },
        });
      }
      if (request.url.startsWith("https://server-test.supabase.co"))
        return postgrest(request);
      return realFetch(input, init);
    },
  );
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await db.close();
});

it("creates a cast, generates a selected moment once, and answers a reader's comment", async () => {
  const { handleAi } = await import("./ai-readers/server");
  const cast = await handleAi({ action: "cast", bookId: "book1" }, null);
  expect(cast.status).toBe("cast");
  const { rows } = await db.query<{ seed: string }>(
    "select seed from public.readmd_ai_casts",
  );
  const seed = rows[0].seed;
  const chosen = paragraphs.filter((p) => isMoment(seed, p));
  const quiet = paragraphs.find((p) => !isMoment(seed, p))!;
  expect(chosen.length).toBeGreaterThan(2);

  expect(
    await handleAi(
      { action: "moment", bookId: "book1", blockId: quiet.id },
      "ip",
    ),
  ).toEqual({ status: "skipped" });
  expect(geminiPrompts).toHaveLength(0);

  const target = chosen[1];
  geminiReply = (offered) => ({
    messages: [
      {
        id: "m1",
        speaker: offered[0],
        reply_to: null,
        text: "That letter is going to matter.",
      },
      {
        id: "m2",
        speaker: offered[1],
        reply_to: "m1",
        text: "Or it is just a letter.",
      },
      { id: "m3", speaker: "nobody", reply_to: null, text: "dropped" },
    ],
  });
  const speakerIds = (
    await db.query<{ profiles: { id: string }[] }>(
      "select profiles from public.readmd_ai_casts",
    )
  ).rows[0].profiles.map((p) => p.id);
  const first = await handleAi(
    { action: "moment", bookId: "book1", blockId: target.id },
    "ip",
  ).catch((e) => e);
  expect(geminiPrompts).toHaveLength(1);
  const prompt = geminiPrompts[0];
  // Only text up to the target paragraph is sent.
  expect(prompt).toContain(target.text);
  expect(prompt).not.toContain(paragraphs[+target.id.slice(1) + 1].text);
  const offered = [...prompt.matchAll(/^(r\d+) "/gm)].map((m) => m[1]);
  expect(offered.every((id) => speakerIds.includes(id))).toBe(true);
  expect(first).toEqual({ status: "done", added: 2 });
  const saved = (
    await db.query<{
      profile_id: string;
      parent_id: string | null;
      author: string;
    }>(
      "select profile_id,parent_id,author from public.readmd_comments order by seq",
    )
  ).rows;
  expect(saved).toHaveLength(2);
  expect(saved[1].parent_id).not.toBeNull();

  // Completed work is never regenerated.
  expect(
    await handleAi(
      { action: "moment", bookId: "book1", blockId: target.id },
      "ip",
    ),
  ).toEqual({ status: "done" });
  expect(geminiPrompts).toHaveLength(1);

  // A reader comments; one or two readers answer it in the same thread.
  const mine = "00000000-0000-4000-8000-000000000001";
  await db.query(
    "select * from public.readmd_post_comment($1,'book1',$2,'ch1',null,null,'I do not trust this narrator.')",
    [mine, target.id],
  );
  geminiReply = (o) => ({
    messages: o
      .slice(0, 2)
      .map((s, i) => ({
        id: `m${i + 1}`,
        speaker: s,
        reply_to: "c3",
        text: `Answer ${i}`,
      })),
  });
  expect(
    await handleAi({ action: "reply", commentId: mine }, "ip"),
  ).toMatchObject({ status: "done" });
  expect(geminiPrompts[1]).toContain("The human reader just wrote");
  expect(geminiPrompts[1]).toContain("I do not trust this narrator.");
  const replies = (
    await db.query<{ parent_id: string; reply_to: string; body: string }>(
      "select parent_id,reply_to,body from public.readmd_comments where job_key like 'r:%' order by seq",
    )
  ).rows;
  expect(replies).toHaveLength(2);
  expect(
    replies.every((r) => r.parent_id === mine && r.reply_to === mine),
  ).toBe(true);
  expect(await handleAi({ action: "reply", commentId: mine }, "ip")).toEqual({
    status: "done",
  });
  expect(geminiPrompts).toHaveLength(2);

  // Per-chapter cap (2 here) stops further automatic requests without a model call.
  geminiReply = () => ({ messages: [] });
  expect(
    await handleAi(
      { action: "moment", bookId: "book1", blockId: chosen[0].id },
      "ip",
    ),
  ).toMatchObject({ status: "done", added: 0 });
  expect(
    await handleAi(
      { action: "moment", bookId: "book1", blockId: chosen[2].id },
      "ip",
    ),
  ).toEqual({ status: "limited", reason: "chapter_cap" });
  expect(geminiPrompts).toHaveLength(3);

  // Pausing stops generation.
  await db.query("update public.readmd_ai_casts set enabled=false");
  expect(
    await handleAi(
      { action: "moment", bookId: "book1", blockId: chosen[0].id },
      "ip",
    ),
  ).toEqual({ status: "paused" });
}, 30000);
