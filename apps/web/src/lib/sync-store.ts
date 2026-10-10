import type { IDBPDatabase, IDBPTransaction } from "idb";
import type { Book, ReadingState } from "./book-schema";
import { validateBook } from "./book-schema";
import { randomId } from "./ids";
export type StateField = "position" | "bookmark";
export type SyncMeta = {
  id: string;
  bookRevision: number;
  stateRevision: number;
  bookToken?: string;
  stateToken?: string;
  stateFields?: StateField[];
  stateTokens?: Partial<Record<StateField, string>>;
  deleted?: boolean;
};
export const syncStores = [
  "manifests",
  "chapters",
  "state",
  "revisions",
  "sync",
];
export const emptyMeta = (id: string): SyncMeta => ({
  id,
  bookRevision: 0,
  stateRevision: 0,
});
export const emptyState = (): ReadingState => ({
  position: null,
  bookmark: null,
  updated: 0,
});
export async function getSyncMeta(
  db: IDBPDatabase,
  id: string,
): Promise<SyncMeta> {
  return (await db.get("sync", id)) || emptyMeta(id);
}
export async function recordChange(
  tx: IDBPTransaction<any, any, "readwrite">,
  id: string,
  kind: "book" | "state" | "delete",
  fields: StateField[] = [],
) {
  const store = tx.objectStore("sync"),
    meta: SyncMeta = (await store.get(id)) || emptyMeta(id);
  if (kind === "state") {
    if (!fields.length) return;
    meta.stateToken = randomId();
    meta.stateTokens ||= {};
    for (const old of meta.stateFields || [])
      meta.stateTokens[old] ||= randomId();
    for (const field of fields) meta.stateTokens[field] = randomId();
    meta.stateFields = Object.keys(meta.stateTokens) as StateField[];
  } else {
    meta.bookToken = randomId();
    meta.deleted = kind === "delete";
  }
  await store.put(meta, id);
}
export function changed() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("readmd:local-change"));
}
export async function acknowledge(
  db: IDBPDatabase,
  id: string,
  kind: "book" | "state",
  token: string,
  revision: number,
  sentFields?: Partial<Record<StateField, string>>,
) {
  const tx = db.transaction("sync", "readwrite"),
    store = tx.objectStore("sync");
  const meta: SyncMeta = (await store.get(id)) || emptyMeta(id);
  if (revision < (kind === "book" ? meta.bookRevision : meta.stateRevision)) {
    await tx.done;
    return;
  }
  if (kind === "book") {
    meta.bookRevision = revision;
    if (meta.bookToken === token) delete meta.bookToken;
  } else {
    meta.stateRevision = revision;
    if (sentFields && meta.stateTokens) {
      for (const field of Object.keys(sentFields) as StateField[])
        if (meta.stateTokens[field] === sentFields[field])
          delete meta.stateTokens[field];
      meta.stateFields = Object.keys(meta.stateTokens) as StateField[];
      if (!meta.stateFields.length) {
        delete meta.stateToken;
        delete meta.stateFields;
        delete meta.stateTokens;
      }
    } else if (meta.stateToken === token) {
      delete meta.stateToken;
      delete meta.stateFields;
      delete meta.stateTokens;
    }
  }
  await store.put(meta, id);
  await tx.done;
}
export async function writeBook(
  tx: IDBPTransaction<any, any, "readwrite">,
  book: Book,
) {
  await tx.objectStore("manifests").put(book.manifest);
  const store = tx.objectStore("chapters");
  const keys = await store.getAllKeys();
  for (const key of keys)
    if (Array.isArray(key) && key[0] === book.manifest.id)
      await store.delete(key);
  for (const chapter of book.chapters)
    await store.put(chapter, [book.manifest.id, chapter.id]);
}
export async function eraseBook(
  tx: IDBPTransaction<any, any, "readwrite">,
  id: string,
) {
  for (const name of ["manifests", "state", "revisions"])
    await tx.objectStore(name).delete(id);
  const store = tx.objectStore("chapters");
  for (const key of await store.getAllKeys())
    if (Array.isArray(key) && key[0] === id) await store.delete(key);
}
export async function applyRemoteBook(
  db: IDBPDatabase,
  book: Book,
  revision: number,
) {
  validateBook(book.manifest, book.chapters);
  const tx = db.transaction(syncStores, "readwrite"),
    store = tx.objectStore("sync");
  const id = book.manifest.id,
    meta: SyncMeta = (await store.get(id)) || emptyMeta(id);
  if (meta.bookToken || revision < meta.bookRevision) {
    await tx.done;
    return false;
  }
  await writeBook(tx, book);
  await store.put({ ...meta, bookRevision: revision, deleted: false }, id);
  await tx.done;
  return true;
}
export function remapState(book: Book, state: ReadingState): ReadingState {
  const anchor = (a: ReadingState["position"]) => {
    if (!a) return null;
    const chapter = book.chapters.find((c) =>
      c.blocks.some((b) => b.id === a.blockId),
    );
    return chapter ? { ...a, chapterId: chapter.id } : null;
  };
  return {
    ...state,
    position: anchor(state.position),
    bookmark: anchor(state.bookmark),
  };
}
export async function applyRemoteState(
  db: IDBPDatabase,
  id: string,
  state: ReadingState,
  revision: number,
) {
  const tx = db.transaction(["state", "sync"], "readwrite"),
    store = tx.objectStore("sync");
  const meta: SyncMeta = (await store.get(id)) || emptyMeta(id);
  if (meta.stateToken || revision < meta.stateRevision) {
    await tx.done;
    return false;
  }
  await tx.objectStore("state").put(state, id);
  await store.put({ ...meta, stateRevision: revision }, id);
  await tx.done;
  return true;
}
export async function applyRemoteDelete(
  db: IDBPDatabase,
  id: string,
  revision: number,
) {
  const tx = db.transaction(syncStores, "readwrite"),
    store = tx.objectStore("sync");
  const meta: SyncMeta = (await store.get(id)) || emptyMeta(id);
  if (meta.bookToken || revision < meta.bookRevision) {
    await tx.done;
    return false;
  }
  await eraseBook(tx, id);
  await store.put(
    { ...emptyMeta(id), bookRevision: revision, deleted: true },
    id,
  );
  await tx.done;
  return true;
}
// Preserve an independently edited copy before adopting the cloud revision.
export async function preserveConflict(
  db: IDBPDatabase,
  id: string,
  token: string,
): Promise<boolean> {
  const tx = db.transaction(syncStores, "readwrite"),
    store = tx.objectStore("sync");
  const meta: SyncMeta = (await store.get(id)) || emptyMeta(id);
  if (meta.bookToken !== token) {
    await tx.done;
    return false;
  }
  const manifest = await tx.objectStore("manifests").get(id);
  if (manifest) {
    const copyId = randomId();
    const chapters = await Promise.all(
      manifest.chapters.map((c: { id: string }) =>
        tx.objectStore("chapters").get([id, c.id]),
      ),
    );
    await writeBook(tx, {
      manifest: {
        ...manifest,
        id: copyId,
        title: manifest.title + " (conflict copy)",
      },
      chapters,
    });
    await tx
      .objectStore("state")
      .put((await tx.objectStore("state").get(id)) || emptyState(), copyId);
    await recordChange(tx, copyId, "book");
    await recordChange(tx, copyId, "state", ["position", "bookmark"]);
  }
  delete meta.bookToken;
  delete meta.stateToken;
  delete meta.stateFields;
  delete meta.stateTokens;
  await store.put(meta, id);
  await tx.done;
  return true;
}
