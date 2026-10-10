import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import type { Book, ReadingState } from "./book-schema";
import { example } from "./test-fixtures";
import { openRepository } from "./repository";
import {
  syncOnce,
  type CloudBook,
  type CloudState,
  type SyncProvider,
} from "./sync-engine";
import { getSyncMeta } from "./sync-store";
const repo = () =>
  openRepository("device-" + crypto.randomUUID(), { sync: true });
class Cloud implements SyncProvider {
  books = new Map<string, CloudBook>();
  states = new Map<string, CloudState>();
  files = new Map<string, Book>();
  uploads = 0;
  fail = false;
  duringUpload?: () => Promise<void>;
  async listBooks() {
    return structuredClone([...this.books.values()]);
  }
  async listStates() {
    return structuredClone([...this.states.values()]);
  }
  async download(row: CloudBook) {
    return structuredClone(this.files.get(row.object_path)!);
  }
  async upload(book: Book) {
    this.uploads++;
    if (this.fail) throw new Error("Network unavailable");
    const path = "path-" + this.uploads;
    this.files.set(path, structuredClone(book));
    if (this.duringUpload) {
      const fn = this.duringUpload;
      this.duringUpload = undefined;
      await fn();
    }
    return { object_path: path, content_hash: "a".repeat(64) };
  }
  async saveBook(row: Omit<CloudBook, "revision">, expected: number) {
    if ((this.books.get(row.book_id)?.revision || 0) !== expected) return null;
    const saved = { ...row, revision: expected + 1 };
    this.books.set(row.book_id, structuredClone(saved));
    return saved;
  }
  async saveState(id: string, state: ReadingState, expected: number) {
    if ((this.states.get(id)?.revision || 0) !== expected) return null;
    const saved = {
      book_id: id,
      state: structuredClone(state),
      revision: expected + 1,
    };
    this.states.set(id, saved);
    return saved;
  }
}
it("reader mode syncs progress without publishing previously queued content", async () => {
  const device = await repo(),
    cloud = new Cloud();
  try {
    await device.putBook(example());
    await syncOnce(device, cloud);
    await device.putBook({
      ...example(),
      manifest: { ...example().manifest, title: "Queued edit" },
    });
    await device.putBook({
      ...example(),
      manifest: { ...example().manifest, id: "local-only" },
    });
    vi.stubEnv("NEXT_PUBLIC_READMD_MODE", "reader");
    await device.saveState("book1", {
      position: { chapterId: "ch1", blockId: "p2", offset: 1 },
      bookmark: null,
      updated: 1,
    });
    await syncOnce(device, cloud);
    expect(cloud.uploads).toBe(1);
    expect(cloud.books.get("book1")?.manifest.title).toBe("Letters");
    expect(cloud.books.has("local-only")).toBe(false);
    expect(cloud.states.get("book1")?.state.position?.blockId).toBe("p2");
  } finally {
    vi.unstubAllEnvs();
    device.db.close();
  }
});
it("transfers a book and progress between devices without uploading on scroll", async () => {
  const a = await repo(),
    b = await repo(),
    cloud = new Cloud();
  await a.putBook(example());
  await syncOnce(a, cloud);
  await syncOnce(b, cloud);
  expect((await b.getBook("book1"))?.manifest.title).toBe("Letters");
  await a.saveState("book1", {
    position: { chapterId: "ch1", blockId: "p2", offset: 2 },
    bookmark: null,
    updated: 1,
  });
  await syncOnce(a, cloud);
  await syncOnce(b, cloud);
  expect((await b.getState("book1")).position?.blockId).toBe("p2");
  expect(cloud.uploads).toBe(1);
});
it("offline edits remain queued across failures and upload races", async () => {
  const a = await repo(),
    cloud = new Cloud();
  await a.putBook(example());
  cloud.fail = true;
  await expect(syncOnce(a, cloud)).rejects.toThrow("Network");
  expect((await getSyncMeta(a.db, "book1")).bookToken).toBeTruthy();
  cloud.fail = false;
  cloud.duringUpload = () =>
    a.putBook({
      ...example(),
      manifest: { ...example().manifest, title: "Edited during upload" },
    });
  await syncOnce(a, cloud);
  expect((await getSyncMeta(a.db, "book1")).bookToken).toBeTruthy();
  await syncOnce(a, cloud);
  expect(cloud.books.get("book1")?.manifest.title).toBe("Edited during upload");
});
it("retains both versions of concurrent chapter edits", async () => {
  const a = await repo(),
    b = await repo(),
    cloud = new Cloud();
  await a.putBook(example());
  await syncOnce(a, cloud);
  await syncOnce(b, cloud);
  await a.putBook({
    ...example(),
    manifest: { ...example().manifest, title: "Computer edit" },
  });
  await syncOnce(a, cloud);
  await b.putBook({
    ...example(),
    manifest: { ...example().manifest, title: "Phone edit" },
  });
  const notices = await syncOnce(b, cloud);
  expect((await b.list()).map((m) => m.title).sort()).toEqual([
    "Computer edit",
    "Phone edit (conflict copy)",
  ]);
  expect(notices.join(" ")).toContain("conflict copy");
});
it("a position update does not erase a bookmark changed on another device", async () => {
  const a = await repo(),
    b = await repo(),
    cloud = new Cloud();
  await a.putBook(example());
  await syncOnce(a, cloud);
  await syncOnce(b, cloud);
  await a.saveState("book1", {
    position: null,
    bookmark: { chapterId: "ch1", blockId: "p1", offset: 0 },
    updated: 1,
  });
  await syncOnce(a, cloud);
  await b.saveState("book1", {
    position: { chapterId: "ch1", blockId: "p2", offset: 2 },
    bookmark: null,
    updated: 2,
  });
  await syncOnce(b, cloud);
  expect(cloud.states.get("book1")?.state.bookmark?.blockId).toBe("p1");
  expect((await b.getState("book1")).bookmark?.blockId).toBe("p1");
});
it("propagates tombstones instead of recreating deleted books from offline caches", async () => {
  const a = await repo(),
    b = await repo(),
    cloud = new Cloud();
  await a.putBook(example());
  await syncOnce(a, cloud);
  await syncOnce(b, cloud);
  await a.remove("book1");
  await syncOnce(a, cloud);
  await syncOnce(b, cloud);
  expect(await b.list()).toEqual([]);
  await syncOnce(b, cloud);
  expect(cloud.books.get("book1")?.deleted_at).toBeTruthy();
});
it("acknowledges sent bookmark changes independently of a scroll during upload", async () => {
  const a = await repo(),
    b = await repo(),
    cloud = new Cloud();
  await a.putBook(example());
  await syncOnce(a, cloud);
  await syncOnce(b, cloud);
  await a.saveState("book1", {
    position: null,
    bookmark: { chapterId: "ch1", blockId: "p1", offset: 0 },
    updated: 1,
  });
  const save = cloud.saveState.bind(cloud);
  let first = true;
  cloud.saveState = async (id, state, revision) => {
    const result = await save(id, state, revision);
    if (first) {
      first = false;
      await a.saveState(
        "book1",
        {
          position: { chapterId: "ch1", blockId: "p2", offset: 2 },
          bookmark: { chapterId: "ch1", blockId: "p1", offset: 0 },
          updated: 2,
        },
        ["position"],
      );
    }
    return result;
  };
  await syncOnce(a, cloud);
  await syncOnce(b, cloud);
  await b.saveState(
    "book1",
    {
      position: null,
      bookmark: { chapterId: "ch1", blockId: "p2", offset: 0 },
      updated: 3,
    },
    ["bookmark"],
  );
  await syncOnce(b, cloud);
  await syncOnce(a, cloud);
  expect(cloud.states.get("book1")?.state.bookmark?.blockId).toBe("p2");
  expect(cloud.states.get("book1")?.state.position?.offset).toBe(2);
});
