import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
const owner = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222";
it("enforces owner isolation, immutable files, revisions and tombstones in Postgres", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth,storage,public to anon,authenticated;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id bigint generated always as identity primary key,bucket_id text,name text);
      alter table storage.objects enable row level security;
      grant select,insert,update,delete on storage.objects to anon,authenticated;
      grant usage on sequence storage.objects_id_seq to anon,authenticated;`);
    await db.exec(
      readFileSync(
        new URL(
          "../../../../supabase/002_readmd_books_sync.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await db.exec(
      `set role authenticated; select set_config('request.jwt.claim.sub','${owner}',false)`,
    );
    await db.query(
      "insert into storage.objects(bucket_id,name) values('readmd-books',$1)",
      [owner + "/book1/" + "a".repeat(64) + ".readmd.zip"],
    );
    const save = (revision: number, deleted = false) =>
      db.query(
        "select revision from public.readmd_save_book($1,$2,$3::jsonb,$4,$5,$6)",
        [
          "book1",
          revision,
          JSON.stringify({ id: "book1" }),
          owner + "/book1/" + "a".repeat(64) + ".readmd.zip",
          "a".repeat(64),
          deleted,
        ],
      );
    expect((await save(0)).rows).toEqual([{ revision: 1 }]);
    expect((await save(0)).rows).toEqual([]);
    expect((await save(1)).rows).toEqual([{ revision: 2 }]);
    expect((await save(1)).rows).toEqual([]);
    const state = { position: null, bookmark: null, updated: 1 };
    const saveState = (expected: number) =>
      db.query(
        "select revision from public.readmd_save_state($1,$2,$3::jsonb)",
        ["book1", expected, JSON.stringify(state)],
      );
    expect((await saveState(0)).rows).toEqual([{ revision: 1 }]);
    expect((await saveState(0)).rows).toEqual([]);
    expect((await saveState(1)).rows).toEqual([{ revision: 2 }]);
    await expect(
      db.query("update public.readmd_books set revision=999"),
    ).rejects.toThrow();
    await db.query(
      "insert into storage.objects(bucket_id,name) values('readmd-books',$1)",
      [owner + "/book1/a.readmd.zip"],
    );
    expect(
      (await db.query("update storage.objects set name='changed' returning id"))
        .rows,
    ).toEqual([]);
    expect(
      (await db.query("delete from storage.objects returning id")).rows,
    ).toEqual([]);
    await expect(
      db.query(
        "insert into storage.objects(bucket_id,name) values('readmd-books',$1)",
        [other + "/book1/a.readmd.zip"],
      ),
    ).rejects.toThrow();
    await db.exec(
      `select set_config('request.jwt.claim.sub','${other}',false)`,
    );
    expect((await db.query("select * from public.readmd_books")).rows).toEqual(
      [],
    );
    expect(
      (await db.query("select * from public.readmd_reading_state")).rows,
    ).toEqual([]);
    expect((await db.query("select * from storage.objects")).rows).toEqual([]);
    await expect(save(0)).rejects.toThrow();
    await db.exec(
      `select set_config('request.jwt.claim.sub','${owner}',false)`,
    );
    expect((await save(2, true)).rows).toEqual([{ revision: 3 }]);
    expect(
      (
        await db.query(
          "select deleted_at is not null as deleted from public.readmd_books",
        )
      ).rows,
    ).toEqual([{ deleted: true }]);
    await db.exec(
      "reset role; set role anon; select set_config('request.jwt.claim.sub','',false)",
    );
    expect((await db.query("select * from public.readmd_books")).rows).toEqual(
      [],
    );
    await expect(save(0)).rejects.toThrow();
  } finally {
    await db.close();
  }
}, 30000);
it("shared reading exposes one library and permits only revision-checked progress updates", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth,storage,public to anon,authenticated;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id bigint generated always as identity primary key,bucket_id text,name text);
      alter table storage.objects enable row level security;
      grant select,insert,update,delete on storage.objects to anon,authenticated;
      grant usage on sequence storage.objects_id_seq to anon,authenticated;`);
    await db.exec(
      readFileSync(
        new URL(
          "../../../../supabase/002_readmd_books_sync.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const seed = async (uid: string, id: string, deleted = false) => {
      const object = `${uid}/${id}/${"a".repeat(64)}.readmd.zip`;
      await db.query(
        "insert into public.readmd_books(user_id,book_id,manifest,object_path,content_hash,deleted_at) values($1,$2,$3::jsonb,$4,$5,$6)",
        [
          uid,
          id,
          JSON.stringify({ id }),
          object,
          "a".repeat(64),
          deleted ? new Date().toISOString() : null,
        ],
      );
      await db.query(
        "insert into storage.objects(bucket_id,name) values('readmd-books',$1)",
        [object],
      );
    };
    await seed(owner, "active");
    await seed(owner, "removed", true);
    await db.exec(
      readFileSync(
        new URL(
          "../../../../supabase/003_readmd_public_reader.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await seed(other, "private");
    await db.query(
      "insert into storage.objects(bucket_id,name) values('readmd-books',$1)",
      [`${owner}/active/${"b".repeat(64)}.readmd.zip`],
    );
    await db.query(
      "insert into public.readmd_reading_state(user_id,book_id,state) values($1,'active','{}')",
      [owner],
    );
    await db.exec("set role anon");
    expect(
      (
        await db.query(
          "select book_id from public.readmd_books order by book_id",
        )
      ).rows,
    ).toEqual([{ book_id: "active" }, { book_id: "removed" }]);
    expect(
      (await db.query("select book_id from public.readmd_reading_state")).rows,
    ).toEqual([{ book_id: "active" }]);
    expect((await db.query("select name from storage.objects")).rows).toEqual([
      { name: `${owner}/active/${"a".repeat(64)}.readmd.zip` },
    ]);
    await expect(
      db.query("update public.readmd_public_reader set owner_id=$1", [other]),
    ).rejects.toThrow();
    await expect(
      db.query("select * from public.readmd_save_state('active',0,'{}')"),
    ).rejects.toThrow();
    const state = JSON.stringify({
      position: null,
      bookmark: null,
      updated: 2,
    });
    expect(
      (
        await db.query(
          "select revision from public.readmd_save_shared_state('active',1,$1::jsonb)",
          [state],
        )
      ).rows,
    ).toEqual([{ revision: 2 }]);
    expect(
      (
        await db.query(
          "select revision from public.readmd_save_shared_state('active',1,$1::jsonb)",
          [state],
        )
      ).rows,
    ).toEqual([]);
    await expect(
      db.query(
        "select * from public.readmd_save_shared_state('private',0,$1::jsonb)",
        [state],
      ),
    ).rejects.toThrow();
    await expect(
      db.query(
        "select * from public.readmd_save_shared_state('removed',0,$1::jsonb)",
        [state],
      ),
    ).rejects.toThrow();
    await expect(
      db.query(
        "select * from public.readmd_save_shared_state('active',2,'{}')",
      ),
    ).rejects.toThrow();
    for (const invalid of [
      '{"position":null,"bookmark":null,"updated":1e400}',
      '{"position":{"chapterId":123,"blockId":"p1","offset":0},"bookmark":null,"updated":2}',
      '{"position":{"chapterId":"ch1","blockId":123,"offset":0},"bookmark":null,"updated":2}',
    ])
      await expect(
        db.query(
          "select * from public.readmd_save_shared_state('active',2,$1::jsonb)",
          [invalid],
        ),
      ).rejects.toThrow();
    await expect(
      db.query(
        "insert into storage.objects(bucket_id,name) values('readmd-books','test')",
      ),
    ).rejects.toThrow();
    expect(
      (await db.query("delete from storage.objects returning id")).rows,
    ).toEqual([]);
  } finally {
    await db.close();
  }
}, 30000);
