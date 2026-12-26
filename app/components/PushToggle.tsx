"use client";

import { useEffect, useState } from "react";
import { checkPush, disablePush, enablePush, pushSupport, type PushSupport } from "@/lib/pushClient";

/** The "notify this device" button in the account bar (owner only). */
export default function PushToggle() {
  const [support, setSupport] = useState<PushSupport>("no");
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const found = pushSupport();
      const isOn = await checkPush().catch(() => false);
      if (cancelled) return;
      setSupport(found);
      setOn(isOn);
      setBusy(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle() {
    setBusy(true);
    setMessage("");
    try {
      if (on) {
        await disablePush();
        setOn(false);
        setMessage("Notifications are off on this device.");
      } else {
        const result = await enablePush();
        setOn(result.on);
        setMessage(result.message);
      }
    } catch (e) {
      setMessage(`Couldn't change notifications: ${e instanceof Error ? e.message : "please try again."}`);
    } finally {
      setBusy(false);
    }
  }

  if (support === "no") return null;
  if (support === "needs-home-screen") {
    return (
      <span className="text-xs text-zinc-400">
        For notifications: tap Share, then Add to Home Screen, and open FireHunt from there.
      </span>
    );
  }
  return (
    <>
      <span role="status" className="text-xs text-zinc-400">{message}</span>
      <button
        onClick={toggle}
        disabled={busy}
        title="Get the daily summary as a notification on this device"
        className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/5 disabled:opacity-50"
      >
        {on ? "🔕 Turn off notifications" : "🔔 Notify this device"}
      </button>
    </>
  );
}
