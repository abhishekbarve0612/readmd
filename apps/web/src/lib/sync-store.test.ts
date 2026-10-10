import "fake-indexeddb/auto";
import { expect, it } from "vitest";
import { openRepository, readBundle } from "./repository";
import { example } from "./test-fixtures";
import { exportBook } from "./export";
import {
  acknowledge,
  applyRemoteBook,
  applyRemoteState,
  getSyncMeta,
} from "./sync-store";

const repository = () =>
  openRepository("sync-test-" + crypto.randomUUID(), { sync: true });
it("persists a book and its pending upload together across repository reopen", async () => {
  const repo = await repository();
  await repo.putBook(example());
  const reopened = await openRepository(repo.db.name, { sync: true });
  expect((await getSyncMeta(reopened.db, "book1")).bookToken).toBeTruthy();
  expect((await reopened.list()).length).toBe(1);
});
it("an upload acknowledgement cannot discard a newer local edit", async () => {
  const repo = await repository();
  await repo.putBook(example());
  const first = await getSyncMeta(repo.db, "book1");
  await repo.putBook({
    ...example(),
    manifest: { ...example().manifest, title: "New title" },
  });
  await acknowledge(repo.db, "book1", "book", first.bookToken!, 1);
  const next = await getSyncMeta(repo.db, "book1");
  expect(next.bookToken).toBeTruthy();
  expect(next.bookToken).not.toBe(first.bookToken);
  expect(next.bookRevision).toBe(1);
});
it("applies clean remote content without queuing an echo upload", async () => {
  const repo = await repository();
  expect(await applyRemoteBook(repo.db, example(), 1)).toBe(true);
  expect((await getSyncMeta(repo.db, "book1")).bookToken).toBeUndefined();
  await repo.putBook(example());
  expect(
    await applyRemoteBook(
      repo.db,
      { ...example(), manifest: { ...example().manifest, title: "Remote" } },
      2,
    ),
  ).toBe(false);
  expect((await repo.getBook("book1"))?.manifest.title).toBe("Letters");
});
it("marks position separately from bookmarks and keeps remote changes clean", async () => {
  const repo = await repository();
  await applyRemoteBook(repo.db, example(), 1);
  await applyRemoteState(
    repo.db,
    "book1",
    { position: null, bookmark: null, updated: 1 },
    1,
  );
  await repo.saveState("book1", {
    position: { chapterId: "ch1", blockId: "p2", offset: 1 },
    bookmark: null,
    updated: 2,
  });
  const meta = await getSyncMeta(repo.db, "book1");
  expect(meta.stateFields).toEqual(["position"]);
  expect(meta.bookToken).toBeUndefined();
});
it("account repositories and decoding cannot substitute another cached book", async () => {
  const first = await repository(),
    second = await repository();
  await first.putBook(example());
  expect(await second.list()).toEqual([]);
  const changed = {
    ...example(),
    manifest: { ...example().manifest, title: "Cloud title" },
  };
  expect((await readBundle(await exportBook(changed))).manifest.title).toBe(
    "Cloud title",
  );
  expect((await first.getBook("book1"))?.manifest.title).toBe("Letters");
});
it("refuses to save edits from a reader that predates a remote revision or deletion", async () => {
  const repo = await repository(),
    original = example();
  await applyRemoteBook(repo.db, original, 1);
  const remote = {
    ...example(),
    manifest: { ...example().manifest, title: "Changed elsewhere" },
  };
  await applyRemoteBook(repo.db, remote, 2);
  await expect(
    repo.saveRevision(
      original,
      { position: null, bookmark: null, updated: 1 },
      original,
    ),
  ).rejects.toThrow("changed");
  expect((await repo.getBook("book1"))?.manifest.title).toBe(
    "Changed elsewhere",
  );
  const { applyRemoteDelete } = await import("./sync-store");
  await applyRemoteDelete(repo.db, "book1", 3);
  await expect(
    repo.saveRevision(
      original,
      { position: null, bookmark: null, updated: 1 },
      remote,
    ),
  ).rejects.toThrow("removed");
  expect(await repo.getBook("book1")).toBeUndefined();
});
it("a stale position save preserves a bookmark already pulled into the cache", async () => {
  const repo = await repository();
  await applyRemoteBook(repo.db, example(), 1);
  await applyRemoteState(
    repo.db,
    "book1",
    {
      position: null,
      bookmark: { chapterId: "ch1", blockId: "p1", offset: 1 },
      updated: 1,
    },
    1,
  );
  await repo.saveState(
    "book1",
    {
      position: { chapterId: "ch1", blockId: "p2", offset: 2 },
      bookmark: null,
      updated: 2,
    },
    ["position"],
  );
  expect((await repo.getState("book1")).bookmark?.blockId).toBe("p1");
});
it("late responses cannot roll a newer cloud revision or bookmark backwards", async () => {
  const repo = await repository();
  await applyRemoteBook(repo.db, example(), 3);
  await applyRemoteState(
    repo.db,
    "book1",
    {
      position: null,
      bookmark: { chapterId: "ch1", blockId: "p2", offset: 0 },
      updated: 3,
    },
    3,
  );
  await acknowledge(repo.db, "book1", "state", "old-token", 2);
  await applyRemoteState(
    repo.db,
    "book1",
    {
      position: null,
      bookmark: { chapterId: "ch1", blockId: "p1", offset: 0 },
      updated: 2,
    },
    2,
  );
  expect((await repo.getState("book1")).bookmark?.blockId).toBe("p2");
  expect((await getSyncMeta(repo.db, "book1")).stateRevision).toBe(3);
  const older = {
    ...example(),
    manifest: { ...example().manifest, title: "Older" },
  };
  expect(await applyRemoteBook(repo.db, older, 2)).toBe(false);
  expect((await repo.getBook("book1"))?.manifest.title).toBe("Letters");
});
it("an open reader cannot queue progress for a remotely removed book", async () => {
  const repo = await repository();
  await applyRemoteBook(repo.db, example(), 1);
  const { applyRemoteDelete } = await import("./sync-store");
  await applyRemoteDelete(repo.db, "book1", 2);
  await expect(
    repo.saveState(
      "book1",
      {
        position: { chapterId: "ch1", blockId: "p1", offset: 0 },
        bookmark: null,
        updated: 1,
      },
      ["position"],
    ),
  ).rejects.toThrow("removed");
  expect((await getSyncMeta(repo.db, "book1")).stateToken).toBeUndefined();
});
