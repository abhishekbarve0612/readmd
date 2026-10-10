import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { supabaseProvider } from "./supabase-sync";
import { example } from "./test-fixtures";
import { exportBook } from "./export";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
const uid = "11111111-1111-4111-8111-111111111111";
async function connection(fetcher: (request: Request) => Promise<Response>) {
  const store = new Map<string, string>();
  const client = createClient(
    "https://reader-test.supabase.co",
    "sb_publishable_test",
    {
      global: {
        fetch: async (input, init) => fetcher(new Request(input, init)),
      },
      auth: {
        autoRefreshToken: false,
        persistSession: true,
        storage: {
          getItem: (k) => store.get(k) || null,
          setItem: (k, v) => {
            store.set(k, v);
          },
          removeItem: (k) => {
            store.delete(k);
          },
        },
      },
    },
  );
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    payload = btoa(
      JSON.stringify({ sub: uid, exp: Math.floor(Date.now() / 1000) + 3600 }),
    );
  // Supply an unexpired local test session, never a credential for the user's project.
  store.set(
    "sb-reader-test-auth-token",
    JSON.stringify({
      access_token: `${header}.${payload}.test`,
      refresh_token: "test",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      expires_in: 3600,
      token_type: "bearer",
      user: {
        id: uid,
        email: "reader@example.test",
        aud: "authenticated",
        created_at: new Date().toISOString(),
        app_metadata: {},
        user_metadata: {},
      },
    }),
  );
  return { client, provider: supabaseProvider(client, uid) };
}
it("uses the actual SDK to upload privately and publishes a conditional revision", async () => {
  const requests: Request[] = [];
  const { provider } = await connection(async (request) => {
    requests.push(request);
    if (request.url.includes("/storage/"))
      return Response.json({ Key: "saved" });
    if (request.url.includes("/rpc/")) return Response.json([]);
    throw new Error("Unexpected request");
  });
  const book = example(),
    file = await provider.upload(book);
  expect(file.object_path.startsWith(uid + "/book1/")).toBe(true);
  expect(requests[0].headers.get("x-upsert")).toBe("false");
  expect(requests[0].url).toContain("/storage/v1/object/readmd-books/");
  expect(
    await provider.saveBook(
      { book_id: "book1", manifest: book.manifest, ...file, deleted_at: null },
      4,
    ),
  ).toBeNull();
  expect(await requests[1].json()).toMatchObject({
    p_expected: 4,
    p_book_id: "book1",
    p_deleted: false,
  });
});
it("rejects another account before making a network request", async () => {
  let requests = 0;
  const { client } = await connection(async () => {
    requests++;
    return Response.json([]);
  });
  const provider = supabaseProvider(
    client,
    "22222222-2222-4222-8222-222222222222",
  );
  await expect(provider.upload(example())).rejects.toThrow("Sign in");
  expect(requests).toBe(0);
});
it("verifies downloaded bytes and rejects invalid progress data", async () => {
  const blob = await exportBook(example()),
    bytes = await blob.arrayBuffer(),
    hash = bytesToHex(sha256(new Uint8Array(bytes)));
  const { provider } = await connection(async (request) =>
    request.url.includes("/storage/")
      ? new Response(bytes, { headers: { "Content-Type": "application/zip" } })
      : Response.json([
          {
            book_id: "book1",
            revision: 1,
            state: {
              position: { chapterId: "ch1", blockId: "p1", offset: -1 },
              bookmark: null,
              updated: 1,
            },
          },
        ]),
  );
  const row = {
    book_id: "book1",
    manifest: example().manifest,
    object_path: `${uid}/book1/${hash}.readmd.zip`,
    content_hash: hash,
    revision: 1,
    deleted_at: null,
  };
  expect((await provider.download(row)).manifest.title).toBe("Letters");
  await expect(
    provider.download({ ...row, content_hash: "b".repeat(64) }),
  ).rejects.toThrow("incomplete");
  await expect(provider.listStates()).rejects.toThrow("anchor");
});
it("turns missing schema into an actionable setup message", async () => {
  const { provider } = await connection(async () =>
    Response.json(
      { code: "PGRST205", message: "missing table" },
      { status: 404 },
    ),
  );
  await expect(provider.listBooks()).rejects.toThrow("setup is incomplete");
});
it("pins requests to the original token if the shared auth session changes mid-request", async () => {
  let header = "";
  const client = createClient(
    "https://pinned-test.supabase.co",
    "sb_publishable_test",
    {
      accessToken: async () => "original-account-token",
      global: {
        fetch: async (input, init) => {
          header = new Request(input, init).headers.get("authorization") || "";
          return Response.json([]);
        },
      },
    },
  );
  const provider = supabaseProvider(client, uid, async () => {});
  await provider.saveState(
    "book1",
    { position: null, bookmark: null, updated: 1 },
    0,
  );
  expect(header).toBe("Bearer original-account-token");
});
