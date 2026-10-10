import type { Book, Manifest, ReadingState } from "./book-schema";
import { validateBook } from "./book-schema";
import type { BookRepository } from "./repository";
import { readerOnly } from "./app-mode";
import {
  acknowledge,
  applyRemoteBook,
  applyRemoteDelete,
  applyRemoteState,
  emptyState,
  getSyncMeta,
  preserveConflict,
  remapState,
  type SyncMeta,
} from "./sync-store";
export type CloudBook = {
  book_id: string;
  manifest: Manifest;
  object_path: string;
  content_hash: string;
  revision: number;
  deleted_at: string | null;
};
export type CloudState = {
  book_id: string;
  state: ReadingState;
  revision: number;
};
export interface SyncProvider {
  listBooks(): Promise<CloudBook[]>;
  listStates(): Promise<CloudState[]>;
  download(row: CloudBook): Promise<Book>;
  upload(book: Book): Promise<{ object_path: string; content_hash: string }>;
  saveBook(
    row: Omit<CloudBook, "revision">,
    expected: number,
  ): Promise<CloudBook | null>;
  saveState(
    id: string,
    state: ReadingState,
    expected: number,
  ): Promise<CloudState | null>;
}
const runs = new WeakMap<object, Promise<string[]>>();
export function syncOnce(
  repo: BookRepository,
  provider: SyncProvider,
): Promise<string[]> {
  const active = runs.get(repo.db);
  if (active) return active;
  const run = synchronize(repo, provider).finally(() => runs.delete(repo.db));
  runs.set(repo.db, run);
  return run;
}
async function synchronize(
  repo: BookRepository,
  provider: SyncProvider,
): Promise<string[]> {
  if (!repo.syncEnabled) return [];
  const [books, states] = await Promise.all([
    provider.listBooks(),
    provider.listStates(),
  ]);
  const remoteBooks = new Map(books.map((b) => [b.book_id, b])),
    remoteStates = new Map(states.map((s) => [s.book_id, s]));
  const notices: string[] = [];
  for (const remote of books) {
    let meta = await getSyncMeta(repo.db, remote.book_id);
    if (meta.bookToken && remote.revision !== meta.bookRevision) {
      const wasDelete = meta.deleted;
      if (!(await preserveConflict(repo.db, remote.book_id, meta.bookToken)))
        continue;
      notices.push(
        wasDelete
          ? "A book changed elsewhere, so its removal was not synced. Review it before removing it again."
          : "Conflicting edits were preserved in a separate book marked ‘conflict copy’. ",
      );
      meta = await getSyncMeta(repo.db, remote.book_id);
    }
    if (remote.deleted_at) {
      await applyRemoteDelete(repo.db, remote.book_id, remote.revision);
      continue;
    }
    if (
      remote.revision > meta.bookRevision ||
      !(await repo.getBook(remote.book_id))
    ) {
      const book = await provider.download(remote);
      validateBook(book.manifest, book.chapters);
      if (book.manifest.id !== remote.book_id)
        throw new Error("The synced book identity does not match its content.");
      await applyRemoteBook(repo.db, book, remote.revision);
    }
  }
  const entries: SyncMeta[] = await repo.db.getAll("sync");
  for (const entry of entries) {
    if (readerOnly()) break;
    const meta = await getSyncMeta(repo.db, entry.id);
    if (!meta.bookToken) continue;
    const remote = remoteBooks.get(entry.id);
    if (meta.deleted) {
      if (remote && !remote.deleted_at) {
        const saved = await provider.saveBook(
          { ...remote, deleted_at: new Date().toISOString() },
          meta.bookRevision,
        );
        if (!saved)
          throw new Error(
            "This book changed on another device. Sync again to review the changes.",
          );
        await acknowledge(
          repo.db,
          entry.id,
          "book",
          meta.bookToken,
          saved.revision,
        );
        remoteBooks.set(entry.id, saved);
      } else
        await acknowledge(
          repo.db,
          entry.id,
          "book",
          meta.bookToken,
          remote?.revision || 0,
        );
      continue;
    }
    const book = await repo.getBook(entry.id);
    if (!book) continue;
    const uploaded = await provider.upload(book);
    const saved = await provider.saveBook(
      {
        book_id: entry.id,
        manifest: book.manifest,
        ...uploaded,
        deleted_at: null,
      },
      meta.bookRevision,
    );
    if (!saved)
      throw new Error(
        "Another device changed this book during upload. Sync again; your edits are still saved here.",
      );
    await acknowledge(
      repo.db,
      entry.id,
      "book",
      meta.bookToken,
      saved.revision,
    );
    remoteBooks.set(entry.id, saved);
  }
  const ids = new Set([
    ...remoteStates.keys(),
    ...((await repo.db.getAllKeys("sync")) as string[]),
  ]);
  for (const id of ids) {
    if (readerOnly() && !remoteBooks.has(id)) continue;
    const book = await repo.getBook(id);
    if (!book || remoteBooks.get(id)?.deleted_at) continue;
    const meta = await getSyncMeta(repo.db, id),
      remote = remoteStates.get(id);
    if (meta.stateToken) {
      const local = await repo.getState(id),
        merged = { ...(remote?.state || emptyState()), updated: Date.now() };
      for (const field of meta.stateFields || []) merged[field] = local[field];
      const state = remapState(book, merged);
      const saved = await provider.saveState(id, state, remote?.revision || 0);
      if (!saved)
        throw new Error(
          "Reading progress changed on another device. Sync again; your position is saved here.",
        );
      await acknowledge(
        repo.db,
        id,
        "state",
        meta.stateToken,
        saved.revision,
        meta.stateTokens,
      );
      await applyRemoteState(repo.db, id, saved.state, saved.revision);
    } else if (
      remote &&
      (remote.revision > meta.stateRevision ||
        remote.state.position?.chapterId !==
          remapState(book, remote.state).position?.chapterId)
    ) {
      await applyRemoteState(
        repo.db,
        id,
        remapState(book, remote.state),
        remote.revision,
      );
    }
  }
  return notices;
}
