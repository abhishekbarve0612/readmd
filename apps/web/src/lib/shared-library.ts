import type { SupabaseClient } from "@supabase/supabase-js";
import { cloudError, supabaseProvider } from "./supabase-sync";
import type { SyncProvider } from "./sync-engine";

export async function sharedLibraryProvider(
  client: SupabaseClient,
): Promise<SyncProvider> {
  const { data, error } = await client
    .from("readmd_public_reader")
    .select("owner_id")
    .eq("singleton", true)
    .maybeSingle();
  if (error || !data?.owner_id || !/^[a-f0-9-]{36}$/.test(data.owner_id))
    throw new Error(
      "Shared library setup is incomplete. Run supabase/003_readmd_public_reader.sql in your project's SQL Editor.",
    );
  const provider = supabaseProvider(client, data.owner_id, async () => {});
  const readOnly = async (): Promise<never> => {
    throw new Error("Manage books in the local app on your computer.");
  };
  return {
    ...provider,
    upload: readOnly,
    saveBook: readOnly,
    async saveState(id, state, expected) {
      const { data, error } = await client.rpc("readmd_save_shared_state", {
        p_book_id: id,
        p_expected: expected,
        p_state: state,
      });
      if (error) throw cloudError(error);
      return data?.[0] || null;
    },
  };
}
