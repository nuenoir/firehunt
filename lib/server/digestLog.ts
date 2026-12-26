// lib/server/digestLog.ts
// SERVER-ONLY. Remembers how each WhatsApp summary went, so a message that never
// arrives leaves a reason behind (table: supabase/migrations/004_digest_log.sql).

import type { SupabaseClient } from "@supabase/supabase-js";

const KEEP_DAYS = 90;

/** Save one attempt and drop old ones. Never throws: logging must not break sending. */
export async function recordDigest(
  admin: SupabaseClient,
  source: "daily" | "button",
  result: { ok: boolean; detail: string },
): Promise<void> {
  if (!result.ok) console.error(`WhatsApp summary (${source}) failed: ${result.detail}`);
  try {
    const { error } = await admin
      .from("digest_log")
      .insert({ source, ok: result.ok, detail: result.detail.slice(0, 500) });
    if (error) console.error(`Could not save the summary result: ${error.message}`);
    await admin
      .from("digest_log")
      .delete()
      .lt("created_at", new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString());
  } catch (e) {
    console.error(`Could not save the summary result: ${String(e)}`);
  }
}
