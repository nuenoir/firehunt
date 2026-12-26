// SERVER-ONLY. Delivers the job summary: a notification to the owner's devices first,
// and WhatsApp only if none of them could be reached.

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendWhatsApp } from "@/lib/notify";
import { sendPush } from "./push";

export async function sendDigest(
  admin: SupabaseClient,
  ownerId: string,
  text: string,
): Promise<{ ok: boolean; detail: string }> {
  // The notification has its own title and opens the board when tapped, so the
  // message's first line and closing link would only repeat that.
  const body = text
    .replace(/^FireHunt daily update\s*/, "")
    .replace(/\s*Open your board: \S+\s*$/, "");
  const push = await sendPush(admin, ownerId, { title: "FireHunt daily update", body });
  if (push.ok) return push;

  const whatsApp = await sendWhatsApp(text);
  return {
    ok: whatsApp.ok,
    detail: whatsApp.ok ? whatsApp.detail : `${whatsApp.detail} | ${push.detail}`.slice(0, 500),
  };
}
