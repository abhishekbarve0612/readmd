import type { SupabaseClient } from "@supabase/supabase-js";
import { openRepository, type BookRepository } from "./repository";
import { syncOnce } from "./sync-engine";
import { cloudError, supabaseProvider } from "./supabase-sync";
import { getSyncMeta } from "./sync-store";
import { readerOnly, requireLocalEditor } from "./app-mode";
import { sharedLibraryProvider } from "./shared-library";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const key =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  "";
export const syncConfigured = Boolean(url && key);
const workspaceKey = "readmd:cloud-workspace:" + url;
type Status = {
  mode: "local" | "signed-out" | "idle" | "syncing" | "error";
  email: string;
  message: string;
  notice: string;
  pending: number;
};
const initial: Status = {
  mode: syncConfigured ? "signed-out" : "local",
  email: "",
  message: "",
  notice: "",
  pending: 0,
};
let status = initial,
  clientPromise: Promise<SupabaseClient | null> | undefined,
  repositoryPromise: Promise<BookRepository> | undefined;
const listeners = new Set<() => void>();
export const subscribeSync = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const syncSnapshot = () => status;
export const serverSyncSnapshot = () => initial;
function publish(patch: Partial<Status>) {
  status = { ...status, ...patch };
  for (const listener of listeners) listener();
}
export async function cloudClient() {
  if (!syncConfigured) return null;
  if (!clientPromise)
    clientPromise = import("@supabase/supabase-js").then(({ createClient }) =>
      createClient(url, key, {
        auth: {
          persistSession: !readerOnly(),
          autoRefreshToken: !readerOnly(),
          detectSessionInUrl: false,
        },
      }),
    );
  return clientPromise;
}
export function openAppRepository(): Promise<BookRepository> {
  if (!repositoryPromise)
    repositoryPromise = (async () => {
      if (!syncConfigured) return openRepository();
      if (readerOnly())
        return openRepository(`readmd-shared:${url}`, { sync: true });
      // The selected cache must open even when an expired session cannot refresh offline.
      const cached = localStorage.getItem(workspaceKey);
      return cached && /^[a-f0-9-]{36}$/.test(cached)
        ? openRepository(`readmd-cloud:${url}:${cached}`, { sync: true })
        : openRepository();
    })();
  return repositoryPromise;
}
let running: Promise<void> | undefined;
export function syncNow(): Promise<void> {
  if (running) return running;
  running = (async () => {
    const repo = await openAppRepository(),
      client = await cloudClient();
    if (!client || !repo.syncEnabled) return;
    if (readerOnly()) {
      publish({ mode: "syncing", message: "", email: "" });
      await syncOnce(repo, await sharedLibraryProvider(client));
      const entries = await repo.db.getAll("sync");
      publish({
        mode: "idle",
        message: "",
        pending: entries.filter((e) => e.stateToken).length,
      });
      window.dispatchEvent(new Event("readmd:cloud-change"));
      return;
    }
    const { data, error } = await client.auth.getSession();
    const id = data.session?.user.id;
    if (error || !id || !repo.db.name.endsWith(":" + id))
      throw new Error(
        "Sign in again to sync this library. Your changes are saved on this device.",
      );
    publish({
      mode: "syncing",
      email: data.session?.user.email || "",
      message: "",
    });
    const session = data.session!;
    const { createClient } = await import("@supabase/supabase-js");
    // Pin every request in this run to its original account, including a token
    // fetched after another tab changes the main client's session.
    const scoped = createClient(url, key, {
      accessToken: async () => session.access_token,
    });
    const guard = async () => {
      const current = await client.auth.getSession();
      if (current.error || current.data.session?.user.id !== id)
        throw new Error(
          "The signed-in account changed. Reload your library before syncing.",
        );
    };
    const notices = await syncOnce(repo, supabaseProvider(scoped, id, guard));
    const entries = await repo.db.getAll("sync");
    publish({
      mode: "idle",
      message: "",
      notice: notices.join(" ") || status.notice,
      pending: entries.filter(
        (e) => (!readerOnly() && e.bookToken) || e.stateToken,
      ).length,
    });
    window.dispatchEvent(new Event("readmd:cloud-change"));
  })()
    .catch((error) => {
      publish({ mode: "error", message: error.message });
    })
    .finally(() => {
      running = undefined;
    });
  return running;
}
let users = 0,
  timer: ReturnType<typeof setTimeout> | undefined,
  interval: ReturnType<typeof setInterval> | undefined;
const schedule = () => {
  publish({ pending: Math.max(1, status.pending) });
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), 1500);
};
const workspaceChanged = (event: StorageEvent) => {
  if (event.key === workspaceKey && event.newValue !== event.oldValue)
    window.location.assign("/");
};
const wake = () => {
  if (!document.hidden) void syncNow();
};
export function startSync() {
  if (++users === 1) {
    window.addEventListener("readmd:local-change", schedule);
    window.addEventListener("storage", workspaceChanged);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    interval = setInterval(wake, 30000);
    void syncNow();
  }
  return () => {
    if (--users === 0) {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener("readmd:local-change", schedule);
      window.removeEventListener("storage", workspaceChanged);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    }
  };
}
export async function copyLocalBooks(target?: BookRepository) {
  requireLocalEditor();
  const destination = target || (await openAppRepository());
  if (!destination.syncEnabled)
    throw new Error("Sign in before copying books to your synced library.");
  const source = await openRepository();
  let copied = 0;
  try {
    for (const manifest of await source.list()) {
      if (
        (await destination.getBook(manifest.id)) ||
        (await getSyncMeta(destination.db, manifest.id)).deleted
      )
        continue;
      const book = await source.getBook(manifest.id);
      if (!book) continue;
      await destination.putBook(book);
      await destination.saveState(
        manifest.id,
        await source.getState(manifest.id),
      );
      copied++;
    }
  } finally {
    source.db.close();
  }
  return copied;
}
export async function signIn(email: string, password: string, copy: boolean) {
  const client = await cloudClient();
  if (!client) throw new Error("Cloud sync is not configured.");
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (error || !data.user) throw cloudError(error);
  localStorage.setItem(workspaceKey, data.user.id);
  repositoryPromise = Promise.resolve(
    await openRepository(`readmd-cloud:${url}:${data.user.id}`, { sync: true }),
  );
  publish({ mode: "idle", email: data.user.email || email, message: "" });
  // Pull the existing account library first so adopting a local cache cannot replace its revisions.
  await syncNow();
  if (copy && !readerOnly()) {
    await copyLocalBooks();
    await syncNow();
  }
  window.location.assign("/");
}
export async function signOut() {
  const client = await cloudClient();
  if (client) {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) throw cloudError(error);
  }
  localStorage.removeItem(workspaceKey);
  repositoryPromise = undefined;
  window.location.assign("/");
}
