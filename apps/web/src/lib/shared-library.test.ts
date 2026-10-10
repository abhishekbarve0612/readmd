import "fake-indexeddb/auto";
import { createClient } from "@supabase/supabase-js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { afterEach, expect, it, vi } from "vitest";
import { example } from "./test-fixtures";
import { exportBook } from "./export";
import { openRepository } from "./repository";
import { syncOnce } from "./sync-engine";
import type { CloudState } from "./sync-engine";
import { sharedLibraryProvider } from "./shared-library";
const owner = "11111111-1111-4111-8111-111111111111";
afterEach(() => vi.unstubAllEnvs());
it("two readers sync books, progress and bookmarks using the real SDK without signing in", async () => {
  vi.stubEnv("NEXT_PUBLIC_READMD_MODE", "reader");
  const book = example(),
    blob = await exportBook(book),
    bytes = await blob.arrayBuffer();
  const hash = bytesToHex(sha256(new Uint8Array(bytes)));
  const row = {
    book_id: "book1",
    manifest: book.manifest,
    object_path: `${owner}/book1/${hash}.readmd.zip`,
    content_hash: hash,
    revision: 1,
    deleted_at: null,
  };
  let state: CloudState | undefined;
  const requests: Request[] = [];
  const client = () =>
    createClient("https://shared-test.supabase.co", "sb_publishable_test", {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: async (input, init) => {
          const request = new Request(input, init);
          requests.push(request);
          const path = new URL(request.url).pathname;
          if (path.endsWith("/readmd_public_reader"))
            return Response.json([{ owner_id: owner }]);
          if (path.endsWith("/readmd_books")) return Response.json([row]);
          if (path.endsWith("/readmd_reading_state"))
            return Response.json(state ? [state] : []);
          if (path.includes("/storage/"))
            return new Response(bytes, {
              headers: { "Content-Type": "application/zip" },
            });
          if (path.endsWith("/rpc/readmd_save_shared_state")) {
            const body = await request.json();
            if ((state?.revision || 0) !== body.p_expected)
              return Response.json([]);
            state = {
              book_id: body.p_book_id,
              state: body.p_state,
              revision: body.p_expected + 1,
            };
            return Response.json([state]);
          }
          throw new Error("Unexpected request: " + path);
        },
      },
    });
  const a = await openRepository("shared-a-" + crypto.randomUUID(), {
    sync: true,
  });
  const b = await openRepository("shared-b-" + crypto.randomUUID(), {
    sync: true,
  });
  try {
    const providerA = await sharedLibraryProvider(client()),
      providerB = await sharedLibraryProvider(client());
    await syncOnce(a, providerA);
    await syncOnce(b, providerB);
    expect((await b.getBook("book1"))?.manifest.title).toBe("Letters");
    const anchor = { chapterId: "ch1", blockId: "p2", offset: 3 };
    await a.saveState("book1", {
      position: anchor,
      bookmark: anchor,
      updated: 1,
    });
    await syncOnce(a, providerA);
    await syncOnce(b, providerB);
    expect((await b.getState("book1")).position).toEqual(anchor);
    expect((await b.getState("book1")).bookmark).toEqual(anchor);
    const before = requests.length;
    await expect(providerA.upload(book)).rejects.toThrow(/local app/);
    await expect(providerA.saveBook(row, 1)).rejects.toThrow(/local app/);
    expect(requests.length).toBe(before);
    expect(requests.some((r) => r.url.includes("/auth/"))).toBe(false);
    expect(
      requests
        .filter((r) => r.method !== "GET")
        .every((r) => r.url.includes("/rpc/readmd_save_shared_state")),
    ).toBe(true);
  } finally {
    a.db.close();
    b.db.close();
  }
});
