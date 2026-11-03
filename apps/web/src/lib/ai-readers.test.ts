import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { generateCast, pickSpeakers } from "./ai-readers/cast";
import { isMoment, selectMoments } from "./ai-readers/moments";
import {
  buildMomentPrompt,
  toCommentRows,
  validateMessages,
} from "./ai-readers/prompt";
import { seededRng } from "./ai-readers/random";
import {
  countByBlock,
  groupThread,
  mergeComments,
  type Comment,
} from "./ai-comments";

describe("cast", () => {
  it("is deterministic per seed, 8 to 10 readers, with distinct names and spread traits", () => {
    expect(generateCast("book-a")).toEqual(generateCast("book-a"));
    expect(generateCast("book-a")).not.toEqual(generateCast("book-b"));
    for (const seed of ["a", "b", "c", "d", "e", "f"]) {
      const cast = generateCast(seed);
      expect(cast.length).toBeGreaterThanOrEqual(8);
      expect(cast.length).toBeLessThanOrEqual(10);
      expect(new Set(cast.map((p) => p.name)).size).toBe(cast.length);
      // Traits are dealt from decks, so no single temperament dominates.
      const counts = Object.values(
        cast.reduce<Record<string, number>>(
          (m, p) => ({ ...m, [p.temperament]: (m[p.temperament] || 0) + 1 }),
          {},
        ),
      );
      expect(Math.max(...counts)).toBeLessThanOrEqual(2);
    }
  });
  it("prefers readers already in a conversation and avoids recent speakers", () => {
    const cast = generateCast("seed");
    let present = 0,
      recent = 0;
    for (let i = 0; i < 300; i++) {
      const picked = pickSpeakers(
        cast,
        "a quiet line",
        seededRng(i),
        2,
        ["r1"],
        ["r2"],
      );
      if (picked.some((p) => p.id === "r2")) present++;
      if (picked.some((p) => p.id === "r1")) recent++;
    }
    expect(present).toBeGreaterThan(recent);
  });
});

describe("moments", () => {
  const paragraphs = Array.from({ length: 200 }, (_, i) => ({
    id: "block" + i,
    text:
      "This paragraph has enough words to be chosen sometimes, " +
      "word ".repeat(i % 40),
  }));
  it("chooses a sparse, stable subset that does not depend on chapter boundaries", () => {
    const all = selectMoments("seed", paragraphs);
    expect(all.length).toBeGreaterThan(10);
    expect(all.length).toBeLessThan(110);
    const firstHalf = selectMoments("seed", paragraphs.slice(0, 100));
    expect(firstHalf).toEqual(all.filter((id) => +id.slice(5) < 100));
    expect(selectMoments("seed", paragraphs, "sparse").length).toBeLessThan(
      all.length,
    );
  });
  it("never picks very short paragraphs", () => {
    expect(isMoment("seed", { id: "x", text: "Too short." })).toBe(false);
  });
});

describe("prompt", () => {
  const cast = generateCast("seed");
  const thread = [
    { id: "u-1", author: "user" as const, text: "I dread this question." },
    {
      id: "a-1",
      author: "ai" as const,
      profileId: "r2",
      replyTo: "u-1",
      text: "Same.",
    },
  ];
  it("only includes text up to the target and labels existing comments", () => {
    const built = buildMomentPrompt(
      {
        bookTitle: "B",
        chapterTitle: "C",
        paragraphsUpToTarget: ["First paragraph.", "Target paragraph."],
        speakers: cast.slice(0, 2),
        thread,
        triggerId: "u-1",
      },
      cast,
    );
    expect(built.prompt).toContain("Target paragraph.");
    expect(built.prompt).toContain(
      "[c1] the human reader: I dread this question.",
    );
    expect(built.prompt).toContain("(replying to c1)");
    expect(built.prompt).toContain("The human reader just wrote [c1]");
    expect([...built.labels]).toEqual([
      ["c1", "u-1"],
      ["c2", "a-1"],
    ]);
    expect(built.max).toBe(2);
  });
  it("drops invalid output and keeps replies one level deep with their addressee", () => {
    const { messages, dropped } = validateMessages(
      {
        messages: [
          {
            id: "m1",
            speaker: "r1",
            reply_to: "c2",
            text: "Not the same at all.",
          },
          { id: "m2", speaker: "r9", reply_to: null, text: "Unknown reader." },
          {
            id: "m3",
            speaker: "r2",
            reply_to: "m7",
            text: "Points at nothing.",
          },
          { id: "m4", speaker: "r2", reply_to: "m1", text: "Pick a side." },
          { id: "m5", speaker: "r3", reply_to: null, text: "x ".repeat(200) },
          { id: "m6", speaker: "r1", reply_to: null, text: "Over the limit." },
        ],
      },
      ["r1", "r2", "r3"],
      ["c1", "c2"],
      2,
    );
    expect(messages.map((m) => m.id)).toEqual(["m1", "m4"]);
    expect(dropped).toHaveLength(4);
    let n = 0;
    const rows = toCommentRows(
      messages,
      new Map([
        ["c1", "u-1"],
        ["c2", "a-1"],
      ]),
      thread,
      () => "new-" + ++n,
      (id) => (id === "a-1" ? "u-1" : null),
    );
    expect(rows).toEqual([
      {
        id: "new-1",
        author: "ai",
        profile_id: "r1",
        parent_id: "u-1",
        reply_to: "a-1",
        body: "Not the same at all.",
      },
      {
        id: "new-2",
        author: "ai",
        profile_id: "r2",
        parent_id: "u-1",
        reply_to: "new-1",
        body: "Pick a side.",
      },
    ]);
  });
});

describe("comment threads", () => {
  const c = (
    id: string,
    seq: number,
    parent: string | null = null,
    block = "b1",
    pending = false,
  ): Comment => ({
    id,
    block_id: block,
    chapter_id: "ch",
    author: "user",
    profile_id: null,
    parent_id: parent,
    reply_to: parent,
    body: id,
    seq,
    created_at: new Date(seq).toISOString(),
    pending,
  });
  it("merges by id, groups one level and counts every message", () => {
    const merged = mergeComments(
      [c("a", 1), c("p", 99, "a", "b1", true)],
      [c("p", 3, "a"), c("b", 2, null, "b2")],
    );
    expect(merged.map((m) => [m.id, !!m.pending])).toEqual([
      ["a", false],
      ["b", false],
      ["p", false],
    ]);
    expect(groupThread(merged.filter((m) => m.block_id === "b1"))).toEqual([
      { root: merged[0], replies: [merged[2]] },
    ]);
    expect(countByBlock(merged)).toEqual(
      new Map([
        ["b1", 2],
        ["b2", 1],
      ]),
    );
  });
});

describe("database", () => {
  const owner = "11111111-1111-4111-8111-111111111111";
  const sql = (name: string) =>
    readFileSync(
      new URL(`../../../../supabase/${name}`, import.meta.url),
      "utf8",
    );
  async function setup() {
    const db = new PGlite();
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth,storage,public to anon,authenticated,service_role;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id bigint generated always as identity primary key,bucket_id text,name text);`);
    await db.exec(sql("002_readmd_books_sync.sql"));
    for (const id of ["book1", "gone"])
      await db.query(
        "insert into public.readmd_books(user_id,book_id,manifest,object_path,content_hash,deleted_at) values($1,$2,$3::jsonb,$4,$5,$6)",
        [
          owner,
          id,
          JSON.stringify({ id }),
          `${owner}/${id}/${"a".repeat(64)}.readmd.zip`,
          "a".repeat(64),
          id === "gone" ? new Date().toISOString() : null,
        ],
      );
    await db.exec(sql("003_readmd_public_reader.sql"));
    await db.exec(sql("004_readmd_ai_readers.sql"));
    return db;
  }
  const uuid = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const post = (
    db: PGlite,
    id: number,
    parent: number | null,
    body = "hello",
    book = "book1",
    block = "blk1",
  ) =>
    db.query(
      "select id,parent_id,reply_to from public.readmd_post_comment($1,$2,$3,'ch1',$4,null,$5)",
      [uuid(id), book, block, parent ? uuid(parent) : null, body],
    );

  it("lets anonymous readers post replayable comments but not AI rows or jobs", async () => {
    const db = await setup();
    try {
      await db.exec("set role anon");
      expect((await post(db, 1, null)).rows).toEqual([
        { id: uuid(1), parent_id: null, reply_to: null },
      ]);
      expect((await post(db, 1, null)).rows).toHaveLength(1);
      expect(
        (
          await db.query(
            "select count(*)::int as n from public.readmd_comments",
          )
        ).rows,
      ).toEqual([{ n: 1 }]);
      await post(db, 2, 1);
      // A reply to a reply nests under the top-level comment and keeps its addressee.
      expect((await post(db, 3, 2)).rows).toEqual([
        { id: uuid(3), parent_id: uuid(1), reply_to: uuid(2) },
      ]);
      await expect(post(db, 4, 1, "x", "book1", "other-block")).rejects.toThrow(
        /not in this paragraph/,
      );
      await expect(post(db, 5, null, "   ")).rejects.toThrow(/1 to 2000/);
      await expect(post(db, 6, null, "x", "gone")).rejects.toThrow(
        /not available/,
      );
      await expect(
        db.query(
          "insert into public.readmd_comments(id,owner_id,book_id,block_id,author,profile_id,body) values($1,$2,'book1','b','ai','r1','x')",
          [uuid(9), owner],
        ),
      ).rejects.toThrow();
      await expect(
        db.query(
          "select public.readmd_ai_claim('k',$1,'book1','ch1','blk1','moment',null,40,30,6,90)",
          [owner],
        ),
      ).rejects.toThrow();
    } finally {
      await db.close();
    }
  });

  it("claims each job once, enforces caps, and stores results atomically", async () => {
    const db = await setup();
    try {
      await db.exec("set role service_role");
      const claim = async (
        key: string,
        opts: {
          block?: string;
          kind?: string;
          ip?: string | null;
          daily?: number;
          chapter?: number;
          book?: string;
        } = {},
      ) =>
        (
          await db.query<{ r: string }>(
            "select public.readmd_ai_claim($1,$2,$3,'ch1',$4,$5,$6,$7,30,$8,90) as r",
            [
              key,
              owner,
              opts.book ?? "book1",
              opts.block ?? "blk1",
              opts.kind ?? "moment",
              opts.ip ?? "ip1",
              opts.daily ?? 40,
              opts.chapter ?? 2,
            ],
          )
        ).rows[0].r;
      expect(await claim("m1")).toBe("claimed");
      expect(await claim("m1")).toBe("busy");
      await db.query(
        "select public.readmd_ai_complete('m1',$1::jsonb,'gemini-test','{}'::jsonb)",
        [
          JSON.stringify([
            {
              id: uuid(10),
              profile_id: "r1",
              parent_id: null,
              reply_to: null,
              body: "first",
            },
            {
              id: uuid(11),
              profile_id: "r2",
              parent_id: uuid(10),
              reply_to: uuid(10),
              body: "reply",
            },
          ]),
        ],
      );
      expect(await claim("m1")).toBe("done");
      expect(
        (
          await db.query(
            "select author,profile_id,parent_id from public.readmd_comments order by seq",
          )
        ).rows,
      ).toEqual([
        { author: "ai", profile_id: "r1", parent_id: null },
        { author: "ai", profile_id: "r2", parent_id: uuid(10) },
      ]);
      expect(await claim("m2", { block: "blk2" })).toBe("claimed");
      expect(await claim("m3", { block: "blk3" })).toBe("chapter_cap");
      expect(await claim("r1", { kind: "reply", daily: 3 })).toBe("claimed");
      expect(await claim("r2", { kind: "reply", daily: 3 })).toBe("daily_cap");
      expect(await claim("x", { book: "gone" })).toBe("gone");
      await db.query("select public.readmd_ai_fail('r1','boom')");
      expect(
        (
          await db.query(
            "select status,error from public.readmd_ai_jobs where job_key='r1'",
          )
        ).rows,
      ).toEqual([{ status: "failed", error: "boom" }]);
    } finally {
      await db.close();
    }
  });
});
