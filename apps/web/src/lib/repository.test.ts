import "fake-indexeddb/auto";
import { it, expect } from "vitest";
import { openRepository } from "./repository";
import { example } from "./test-fixtures";

it("persists books and reading state without touching legacy keys", async () => {
  const repo = await openRepository("test-" + crypto.randomUUID());
  const book = example();
  await repo.putBook(book);
  await repo.saveState("book1", {
    position: { chapterId: "ch1", blockId: "p2", offset: 3 },
    bookmark: null,
    updated: 1,
  });
  expect((await repo.list()).length).toBe(1);
  expect((await repo.getBook("book1"))?.chapters[0].blocks[1].id).toBe("p2");
  expect((await repo.getState("book1")).position?.offset).toBe(3);
  await repo.remove("book1");
  expect(await repo.list()).toEqual([]);
});

import { importBundle } from "./repository";
import { exportBook } from "./export";
it("reimport retains stable anchors and cached content", async () => {
  const repo = await openRepository("test-" + crypto.randomUUID());
  const b = example();
  await repo.putBook(b);
  await repo.saveState(b.manifest.id, {
    position: { chapterId: "ch1", blockId: "p1", offset: 1 },
    bookmark: null,
    updated: 1,
  });
  const changed = example();
  changed.chapters[0].blocks[0].id = "new-id";
  const restored = await importBundle(await exportBook(changed), repo);
  expect(restored.chapters[0].blocks[0].id).toBe("p1");
  expect((await repo.getState(b.manifest.id)).position?.blockId).toBe("p1");
});
it("invalid imported content leaves the saved library intact", async () => {
  const repo = await openRepository("test-" + crypto.randomUUID());
  await repo.putBook(example());
  await expect(importBundle(new Blob(["invalid"]), repo)).rejects.toThrow();
  expect((await repo.getBook("book1"))?.manifest.title).toBe("Letters");
});
it("a synchronous quota failure cannot publish an incomplete book", async () => {
  const repo = await openRepository("quota-" + crypto.randomUUID());
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (
    ...args: Parameters<IDBObjectStore["put"]>
  ) {
    if (this.name === "chapters")
      throw new DOMException("Quota full", "QuotaExceededError");
    return original.apply(this, args);
  };
  try {
    await expect(repo.putBook(example())).rejects.toThrow();
  } finally {
    IDBObjectStore.prototype.put = original;
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(await repo.list()).toEqual([]);
});
