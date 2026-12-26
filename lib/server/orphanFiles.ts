// lib/server/orphanFiles.ts
// SERVER-ONLY. Nightly clean-up of stored CV files that belong to no CV record: nobody
// can see or open them, but they use up the free storage. Which files qualify is decided
// by the database (supabase/migrations/005_orphan_files.sql).

import type { SupabaseClient } from "@supabase/supabase-js";

/** Delete up to 100 abandoned files. Returns how many went. Never throws. */
export async function removeOrphanFiles(admin: SupabaseClient): Promise<number> {
  try {
    const { data, error } = await admin.rpc("orphan_cv_files", { p_limit: 100 });
    if (error) throw new Error(error.message);
    const paths = ((data ?? []) as { path: string }[]).map((r) => r.path);
    if (paths.length === 0) return 0;
    const removed = await admin.storage.from("cvs").remove(paths);
    if (removed.error) throw new Error(removed.error.message);
    return removed.data?.length ?? 0;
  } catch (e) {
    console.error(`Could not clean up stored CV files: ${String(e)}`);
    return 0;
  }
}
