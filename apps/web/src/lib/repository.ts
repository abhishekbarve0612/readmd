import { openDB } from "idb";
import { requireLocalEditor } from "./app-mode";
import {
  type Book,
  type Manifest,
  type Chapter,
  type ReadingState,
  validateBook,
} from "./book-schema";
import {
  changed,
  emptyState,
  eraseBook,
  recordChange,
  syncStores,
  writeBook,
  type StateField,
} from "./sync-store";
async function atomic(
  tx: { abort: () => void; done: Promise<void> },
  write: () => Promise<void>,
) {
  const done = tx.done;
  try {
    await write();
    await done;
  } catch (error) {
    try {
      tx.abort();
    } catch {}
    await done.catch(() => {});
    throw error;
  }
}
export type BookRepository = Awaited<ReturnType<typeof openRepository>>;
export async function openRepository(
  name = "readmd-books-v1",
  options = { sync: false },
) {
  const db = await openDB(name, 2, {
    upgrade(db) {
      for (const store of syncStores)
        if (!db.objectStoreNames.contains(store))
          db.createObjectStore(
            store,
            store === "manifests" ? { keyPath: "id" } : undefined,
          );
    },
  });
  const getBook = async (id: string): Promise<Book | undefined> => {
    const manifest = (await db.get("manifests", id)) as Manifest | undefined;
    if (!manifest) return;
    const chapters = await Promise.all(
      manifest.chapters.map(
        (c) => db.get("chapters", [id, c.id]) as Promise<Chapter>,
      ),
    );
    return validateBook(manifest, chapters);
  };
  const mutate = async (write: (tx: any) => Promise<void>) => {
    const tx = db.transaction(syncStores, "readwrite");
    await atomic(tx, () => write(tx));
    if (options.sync) changed();
  };
  const trackState = async (
    tx: any,
    id: string,
    state: ReadingState,
    only?: StateField[],
  ) => {
    if (!(await tx.objectStore("manifests").get(id)))
      throw new Error(
        "This book was removed. Return to your library before saving progress.",
      );
    const old: ReadingState =
      (await tx.objectStore("state").get(id)) || emptyState();
    const fields = (only || (["position", "bookmark"] as StateField[])).filter(
      (key) => JSON.stringify(old[key]) !== JSON.stringify(state[key]),
    );
    const merged = only ? { ...old, updated: state.updated } : { ...state };
    for (const field of fields) merged[field] = state[field];
    await tx.objectStore("state").put(merged, id);
    if (options.sync) await recordChange(tx, id, "state", fields);
  };
  return {
    db,
    syncEnabled: options.sync,
    list: () => db.getAll("manifests") as Promise<Manifest[]>,
    getBook,
    putBook: async (book: Book) => {
      requireLocalEditor();
      validateBook(book.manifest, book.chapters);
      await mutate(async (tx) => {
        await writeBook(tx, book);
        if (options.sync) await recordChange(tx, book.manifest.id, "book");
      });
    },
    getChapter: (id: string, cid: string) =>
      db.get("chapters", [id, cid]) as Promise<Chapter | undefined>,
    getState: async (id: string): Promise<ReadingState> =>
      (await db.get("state", id)) || emptyState(),
    saveState: (id: string, state: ReadingState, only?: StateField[]) =>
      mutate((tx) => trackState(tx, id, state, only)),
    hasRevision: async (id: string) => Boolean(await db.get("revisions", id)),
    saveRevision: async (book: Book, state: ReadingState, expected?: Book) => {
      requireLocalEditor();
      validateBook(book.manifest, book.chapters);
      await mutate(async (tx) => {
        if (expected) {
          const manifest = await tx
            .objectStore("manifests")
            .get(book.manifest.id);
          if (!manifest)
            throw new Error(
              "This book was removed on another device. Return to your library before editing.",
            );
          const chapters = await Promise.all(
            manifest.chapters.map((c: { id: string }) =>
              tx.objectStore("chapters").get([book.manifest.id, c.id]),
            ),
          );
          if (
            JSON.stringify({ manifest, chapters }) !== JSON.stringify(expected)
          )
            throw new Error(
              "This book changed on another device. Reopen it before editing its chapters.",
            );
        }
        await writeBook(tx, book);
        await trackState(tx, book.manifest.id, state);
        await tx.objectStore("revisions").put(true, book.manifest.id);
        if (options.sync) await recordChange(tx, book.manifest.id, "book");
      });
    },
    remove: async (id: string) => {
      requireLocalEditor();
      await mutate(async (tx) => {
        await eraseBook(tx, id);
        if (options.sync) await recordChange(tx, id, "delete");
      });
    },
  };
}
function checkArchive(bytes: ArrayBuffer) {
  const data = new DataView(bytes);
  let end = -1;
  for (
    let i = data.byteLength - 22;
    i >= Math.max(0, data.byteLength - 65557);
    i--
  )
    if (data.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new Error("Not a supported ZIP book");
  const entries = data.getUint16(end + 10, true);
  let offset = data.getUint32(end + 16, true),
    total = 0;
  if (entries > 10000) throw new Error("Book contains too many files");
  const seen = new Set<string>();
  for (let i = 0; i < entries; i++) {
    if (
      offset + 46 > data.byteLength ||
      data.getUint32(offset, true) !== 0x02014b50
    )
      throw new Error("Invalid ZIP directory");
    const size = data.getUint32(offset + 24, true),
      len = data.getUint16(offset + 28, true),
      extra = data.getUint16(offset + 30, true),
      comment = data.getUint16(offset + 32, true);
    const name = new TextDecoder().decode(
      bytes.slice(offset + 46, offset + 46 + len),
    );
    if (
      name.startsWith("/") ||
      name.includes("\\") ||
      name.split("/").includes("..") ||
      seen.has(name)
    )
      throw new Error("Unsafe or duplicate ZIP path");
    seen.add(name);
    total += size;
    if (total > 200 * 1024 * 1024 || size > 30 * 1024 * 1024)
      throw new Error("Expanded book is too large");
    offset += 46 + len + extra + comment;
  }
}
export async function readBundle(file: Blob): Promise<Book> {
  if (file.size > 200 * 1024 * 1024)
    throw new Error("Book exceeds the 200 MB import limit");
  const bytes = await file.arrayBuffer();
  checkArchive(bytes);
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(bytes);
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) throw new Error("This ZIP does not contain a readmd book");
  const { validateManifest } = await import("./book-schema");
  const manifest = validateManifest(
    JSON.parse(await manifestFile.async("string")),
  );
  const chapters = await Promise.all(
    manifest.chapters.map(async (c) => {
      const f = zip.file(c.path);
      if (!f) throw new Error("Chapter content is missing");
      return JSON.parse(await f.async("string"));
    }),
  );
  return validateBook(manifest, chapters);
}

export async function importBundle(file: Blob, repo: BookRepository) {
  const book = await readBundle(file);
  if (!(await repo.getBook(book.manifest.id))) await repo.putBook(book);
  return (await repo.getBook(book.manifest.id))!;
}
