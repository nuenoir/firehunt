// BROWSER-ONLY. Turns notifications on and off for this device (server side:
// app/api/push/route.ts, background part: public/sw.js).

import { getAccessToken } from "./supabase";

export type PushSupport = "yes" | "needs-home-screen" | "no";

export const isApplePhone = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent);

/** Opened from the home screen rather than in a browser tab? */
export const isInstalled = (): boolean =>
  window.matchMedia("(display-mode: standalone)").matches;

/** iPhones only allow notifications once the app is on the home screen. */
export function pushSupport(): PushSupport {
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
    return "yes";
  }
  return isApplePhone() && !isInstalled() ? "needs-home-screen" : "no";
}

async function call(method: string, body?: unknown): Promise<Record<string, unknown>> {
  const token = await getAccessToken();
  if (!token) throw new Error("Please sign in again.");
  const res = await fetch("/api/push", {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "Please try again.");
  return data;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== "yes") return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Is this device on? If so, re-send its address in case the server forgot it. */
export async function checkPush(): Promise<boolean> {
  const subscription = await currentSubscription();
  if (!subscription) return false;
  await call("POST", subscription.toJSON());
  return true;
}

/** Ask permission, subscribe and send a first message. Returns what to tell the user. */
export async function enablePush(): Promise<{ on: boolean; message: string }> {
  // Ask first: iPhones only show the question straight after a tap.
  if ((await Notification.requestPermission()) !== "granted") {
    return {
      on: false,
      message: "Notifications are blocked. Allow them for FireHunt in your phone's settings.",
    };
  }
  const { publicKey } = await call("GET");
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: String(publicKey),
  });
  const result = await call("POST", { ...subscription.toJSON(), hello: true });
  return result.sent === true
    ? { on: true, message: "Notifications are on ✓ A first one is on its way." }
    : { on: true, message: `Turned on, but the first one failed: ${String(result.detail)}` };
}

/** Turn this device off, here and on the server. */
export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const { endpoint } = subscription;
  await subscription.unsubscribe(); // enough on its own: the address stops working
  await call("DELETE", { endpoint }).catch(() => undefined);
}
