import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { openRepository } from "./repository";
import { example } from "./test-fixtures";
import { applyRemoteDelete } from "./sync-store";
const { sessionProbe } = vi.hoisted(() => ({
  sessionProbe: vi.fn(async () => ({ data: { session: null }, error: null })),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getSession: sessionProbe } }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});
it("adopting local books never recreates a synced tombstone", async () => {
  const source = await openRepository();
  await source.putBook(example());
  const target = await openRepository("cloud-target-" + crypto.randomUUID(), {
    sync: true,
  });
  await applyRemoteDelete(target.db, "book1", 2);
  const { copyLocalBooks } = await import("./cloud");
  expect(await copyLocalBooks(target)).toBe(0);
  expect(await target.list()).toEqual([]);
  await source.remove("book1");
  source.db.close();
});
it("opens the selected cached account without waiting for network authentication", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://offline-test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  const uid = "11111111-1111-4111-8111-111111111111";
  vi.stubGlobal("localStorage", { getItem: () => uid, setItem: () => {} });
  const { openAppRepository } = await import("./cloud");
  const repo = await openAppRepository();
  expect(repo.db.name).toBe(
    "readmd-cloud:https://offline-test.supabase.co:" + uid,
  );
  expect(repo.syncEnabled).toBe(true);
  expect(sessionProbe).not.toHaveBeenCalled();
  repo.db.close();
});
it("another tab switching accounts reloads the library instead of retaining the old cache", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://switch-test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubGlobal("localStorage", { getItem: () => null });
  const handlers = new Map<string, (event: any) => void>(),
    reload = vi.fn();
  vi.stubGlobal("window", {
    addEventListener: (name: string, fn: any) => handlers.set(name, fn),
    removeEventListener: (name: string) => handlers.delete(name),
    location: { assign: reload },
  });
  vi.stubGlobal("document", {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  const { startSync } = await import("./cloud");
  const stop = startSync();
  handlers.get("storage")?.({
    key: "readmd:cloud-workspace:https://switch-test.supabase.co",
    oldValue: "account-a",
    newValue: "account-b",
  });
  expect(reload).toHaveBeenCalledWith("/");
  stop();
});
it("hosted reader opens the shared library without selecting or authenticating an account", async () => {
  vi.stubEnv("NEXT_PUBLIC_READMD_MODE", "reader");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://shared-test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("Must not inspect an account");
    },
  });
  const { openAppRepository } = await import("./cloud");
  const repo = await openAppRepository();
  expect(repo.db.name).toBe("readmd-shared:https://shared-test.supabase.co");
  expect(repo.syncEnabled).toBe(true);
  repo.db.close();
});
