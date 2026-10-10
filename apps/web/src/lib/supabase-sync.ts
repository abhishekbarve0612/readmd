import type { SupabaseClient } from "@supabase/supabase-js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Book, ReadingState } from "./book-schema";
import { validateManifest } from "./book-schema";
import { readBundle } from "./repository";
import { exportBook } from "./export";
import type { CloudBook, CloudState, SyncProvider } from "./sync-engine";
export function cloudError(
  error: { message?: string; code?: string } | null,
): Error {
  if (error?.code === "PGRST205" || error?.code === "PGRST202")
    return new Error(
      "Sync setup is incomplete. Run the reader’s database setup file in your Supabase project, then try again.",
    );
  return new Error(
    error?.message ||
      "Cloud sync is unavailable. Your changes are saved on this device.",
  );
}
function stateValue(input: unknown): ReadingState {
  if (!input || typeof input !== "object")
    throw new Error("Invalid synced reading state");
  const value = input as ReadingState;
  for (const anchor of [value.position, value.bookmark]) {
    if (anchor === null) continue;
    if (
      !anchor ||
      typeof anchor.chapterId !== "string" ||
      typeof anchor.blockId !== "string" ||
      !Number.isFinite(anchor.offset) ||
      anchor.offset < 0
    )
      throw new Error("Invalid synced reading anchor");
  }
  if (!Number.isFinite(value.updated))
    throw new Error("Invalid synced reading date");
  return value;
}
export function supabaseProvider(
  client: SupabaseClient,
  userId: string,
  sessionGuard?: () => Promise<void>,
): SyncProvider {
  const ensureUser = async () => {
    if (sessionGuard) return sessionGuard();
    const { data, error } = await client.auth.getSession();
    if (error || data.session?.user.id !== userId)
      throw new Error(
        "Sign in to this library again to sync. Your local changes are saved.",
      );
  };
  const list = async (table: string) => {
    await ensureUser();
    const result: unknown[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client
        .from(table)
        .select("*")
        .eq("user_id", userId)
        .order("book_id")
        .range(offset, offset + 499);
      if (error) throw cloudError(error);
      result.push(...(data || []));
      if ((data?.length || 0) < 500) return result;
    }
  };
  return {
    async listBooks() {
      return (await list("readmd_books")).map((raw) => {
        const row = raw as CloudBook;
        validateManifest(row.manifest);
        if (
          row.book_id !== row.manifest.id ||
          !Number.isInteger(row.revision) ||
          row.revision < 1 ||
          !/^[a-f0-9]{64}$/.test(row.content_hash) ||
          row.object_path !==
            `${userId}/${row.book_id}/${row.content_hash}.readmd.zip`
        )
          throw new Error("Invalid synced book metadata");
        return row;
      });
    },
    async listStates() {
      return (await list("readmd_reading_state")).map((raw) => {
        const row = raw as CloudState;
        if (
          typeof row.book_id !== "string" ||
          !Number.isInteger(row.revision) ||
          row.revision < 1
        )
          throw new Error("Invalid synced reading metadata");
        return { ...row, state: stateValue(row.state) };
      });
    },
    async download(row) {
      await ensureUser();
      const { data, error } = await client.storage
        .from("readmd-books")
        .download(row.object_path);
      if (error || !data) throw cloudError(error);
      const bytes = await data.arrayBuffer();
      if (bytesToHex(sha256(new Uint8Array(bytes))) !== row.content_hash)
        throw new Error(
          "The synced book download is incomplete. Try syncing again.",
        );
      return readBundle(new Blob([bytes]));
    },
    async upload(book: Book) {
      await ensureUser();
      const blob = await exportBook(book);
      if (blob.size > 50 * 1024 * 1024)
        throw new Error(
          "This reading bundle exceeds the 50 MB sync limit. It is still available locally.",
        );
      const content_hash = bytesToHex(
        sha256(new Uint8Array(await blob.arrayBuffer())),
      );
      const object_path = `${userId}/${book.manifest.id}/${content_hash}.readmd.zip`;
      const { error } = await client.storage
        .from("readmd-books")
        .upload(object_path, blob, {
          contentType: "application/zip",
          upsert: false,
        });
      if (
        error &&
        !["409", "Duplicate"].includes(String(error.statusCode)) &&
        !/already exists/i.test(error.message)
      )
        throw cloudError(error);
      return { object_path, content_hash };
    },
    async saveBook(row, expected) {
      await ensureUser();
      const { data, error } = await client.rpc("readmd_save_book", {
        p_book_id: row.book_id,
        p_expected: expected,
        p_manifest: row.manifest,
        p_object_path: row.object_path,
        p_content_hash: row.content_hash,
        p_deleted: Boolean(row.deleted_at),
      });
      if (error) throw cloudError(error);
      return (data?.[0] as CloudBook) || null;
    },
    async saveState(id, state, expected) {
      await ensureUser();
      const { data, error } = await client.rpc("readmd_save_state", {
        p_book_id: id,
        p_expected: expected,
        p_state: state,
      });
      if (error) throw cloudError(error);
      return (data?.[0] as CloudState) || null;
    },
  };
}
