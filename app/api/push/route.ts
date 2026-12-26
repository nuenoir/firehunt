// app/api/push/route.ts
// Turns notifications on and off for one device. Owner only, like the summary itself.
//
//   GET    -> { publicKey }   what the browser needs before it can subscribe
//   POST   -> remember this device; with { hello: true } also send it a first message
//   DELETE -> forget this device

import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/server/admin";
import { authenticate } from "@/lib/server/auth";
import { readJsonLimited } from "@/lib/server/body";
import { resolveOwnerId } from "@/lib/server/owner";
import {
  MAX_DEVICES,
  getPushKeys,
  isPushEndpoint,
  parseDevice,
  sendPush,
} from "@/lib/server/push";

async function ownerOnly(
  request: Request,
): Promise<{ admin: SupabaseClient; userId: string } | Response> {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const admin = getAdminClient();
  const ownerId = admin && (await resolveOwnerId(admin));
  if (!admin || !ownerId || ownerId !== auth.user.id) {
    return Response.json(
      { error: "Notifications are only available to the account owner." },
      { status: 403 },
    );
  }
  return { admin, userId: ownerId };
}

const failed = () =>
  Response.json({ error: "Could not save that. Please try again." }, { status: 500 });

export async function GET(request: Request) {
  const who = await ownerOnly(request);
  if (who instanceof Response) return who;
  try {
    return Response.json({ publicKey: (await getPushKeys(who.admin)).publicKey });
  } catch {
    return failed();
  }
}

export async function POST(request: Request) {
  const who = await ownerOnly(request);
  if (who instanceof Response) return who;
  const body = await readJsonLimited(request, 4096);
  if (!body.ok) return Response.json({ error: body.error }, { status: body.status });
  const device = parseDevice(body.data);
  if (!device) {
    return Response.json({ error: "This browser's notifications aren't supported." }, { status: 400 });
  }

  const { data, error } = await who.admin
    .from("push_devices")
    .select("endpoint")
    .eq("user_id", who.userId);
  if (error) return failed();
  const others = (data as { endpoint: string }[]).filter((d) => d.endpoint !== device.endpoint);
  if (others.length >= MAX_DEVICES) {
    return Response.json(
      { error: "Too many devices. Turn notifications off on one first." },
      { status: 409 },
    );
  }
  const saved = await who.admin
    .from("push_devices")
    .upsert({ ...device, user_id: who.userId }, { onConflict: "endpoint" });
  if (saved.error) return failed();

  if ((body.data as { hello?: unknown }).hello !== true) return Response.json({ saved: true });
  const hello = await sendPush(
    who.admin,
    who.userId,
    { title: "FireHunt", body: "Notifications are on. Your daily summary will arrive here." },
    device,
  );
  return Response.json({ saved: true, sent: hello.ok, detail: hello.detail });
}

export async function DELETE(request: Request) {
  const who = await ownerOnly(request);
  if (who instanceof Response) return who;
  const body = await readJsonLimited(request, 4096);
  if (!body.ok) return Response.json({ error: body.error }, { status: body.status });
  const endpoint = (body.data as { endpoint?: unknown } | null)?.endpoint;
  if (!isPushEndpoint(endpoint)) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const { error } = await who.admin
    .from("push_devices")
    .delete()
    .eq("endpoint", endpoint)
    .eq("user_id", who.userId);
  return error ? failed() : Response.json({ saved: true });
}
