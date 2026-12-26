// SERVER-ONLY. Sends notifications straight to the owner's phone or browser. It is
// free and has no middleman account: each browser gives us an address at its maker's
// push service (Apple, Google, Mozilla or Microsoft) and we send there, encrypted.
// Tables: supabase/migrations/006_push.sql.

import type { SupabaseClient } from "@supabase/supabase-js";
import { generateVAPIDKeys, sendNotification } from "web-push";

export const MAX_DEVICES = 10;
const SITE = "https://firehunt.vercel.app";

export interface PushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Only real push services: the server must not be talked into calling other addresses. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.port === "" &&
      url.username === "" &&
      PUSH_HOSTS.some((host) => host.test(url.hostname))
    );
  } catch {
    return false;
  }
}

/** Read what the browser's PushSubscription looks like as JSON, or null if it isn't one. */
export function parseDevice(data: unknown): PushDevice | null {
  const d = data as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const p256dh = d?.keys?.p256dh;
  const auth = d?.keys?.auth;
  if (!isPushEndpoint(d?.endpoint)) return null;
  if (typeof p256dh !== "string" || !/^[\w-]{80,100}=*$/.test(p256dh)) return null;
  if (typeof auth !== "string" || !/^[\w-]{16,40}=*$/.test(auth)) return null;
  return { endpoint: d.endpoint, p256dh, auth };
}

/** The app's key pair, created on first use. Two first uses at once settle on one pair. */
export async function getPushKeys(
  admin: SupabaseClient,
): Promise<{ publicKey: string; privateKey: string }> {
  const read = async () => {
    const { data, error } = await admin
      .from("push_keys")
      .select("public_key, private_key")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data as { public_key: string; private_key: string } | null;
  };
  let row = await read();
  if (!row) {
    const made = generateVAPIDKeys();
    await admin
      .from("push_keys")
      .insert({ id: 1, public_key: made.publicKey, private_key: made.privateKey });
    row = await read(); // whichever insert won
  }
  if (!row) throw new Error("Could not create the notification keys.");
  return { publicKey: row.public_key, privateKey: row.private_key };
}

/** Notify every device this user has turned on. Never throws. */
export async function sendPush(
  admin: SupabaseClient,
  userId: string,
  message: { title: string; body: string },
  only?: PushDevice,
): Promise<{ ok: boolean; detail: string }> {
  try {
    let devices: PushDevice[];
    if (only) {
      devices = [only];
    } else {
      const { data, error } = await admin
        .from("push_devices")
        .select("endpoint, p256dh, auth")
        .eq("user_id", userId);
      if (error) throw new Error(error.message);
      devices = (data ?? []) as PushDevice[];
    }
    if (devices.length === 0) return { ok: false, detail: "No device has notifications on" };

    const keys = await getPushKeys(admin);
    const payload = JSON.stringify({ title: message.title, body: message.body.slice(0, 900) });
    const problems: string[] = [];
    await Promise.all(
      devices.map(async (d) => {
        try {
          await sendNotification(
            { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
            payload,
            { vapidDetails: { subject: SITE, ...keys }, TTL: 12 * 3600, timeout: 10_000 },
          );
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          // 404 and 410 mean the browser threw this address away: forget it.
          if (status === 404 || status === 410) {
            await admin.from("push_devices").delete().eq("endpoint", d.endpoint);
            problems.push("a device had turned notifications off");
          } else {
            problems.push(`${new URL(d.endpoint).hostname}: ${status ?? String(e)}`);
          }
        }
      }),
    );
    const sent = devices.length - problems.length;
    const detail = [`Notified ${sent} of ${devices.length} device(s)`, ...problems].join("; ");
    return { ok: sent > 0, detail: detail.slice(0, 450) };
  } catch (e) {
    return { ok: false, detail: `Notifications failed: ${String(e)}`.slice(0, 450) };
  }
}
