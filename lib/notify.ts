// lib/notify.ts
// SERVER-ONLY. Sends a WhatsApp message via CallMeBot's free API. Kept behind
// this one function so switching providers later (e.g. Twilio) is a contained
// change — callers just call sendWhatsApp(text).

import { STATUSES } from "./jobs";

export async function sendWhatsApp(
  text: string,
): Promise<{ ok: boolean; detail: string }> {
  const phone = process.env.CALLMEBOT_PHONE;
  const apikey = process.env.CALLMEBOT_APIKEY;
  if (!phone || !apikey) {
    return { ok: false, detail: "CALLMEBOT_PHONE / CALLMEBOT_APIKEY not set" };
  }
  // CallMeBot's free tier rejects many non-ASCII characters (emojis, dashes),
  // so keep tab/newline/CR + printable ASCII only.
  const safe = text.replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "");
  const url =
    `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phone)}` +
    `&text=${encodeURIComponent(safe)}&apikey=${encodeURIComponent(apikey)}`;
  try {
    const res = await fetch(url, { cache: "no-store" });
    const body = await res.text();
    const said = body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    // "Message NOT sent" also contains "sent", so rule refusals out explicitly.
    const ok =
      res.ok && /queued|sent/i.test(said) && !/not sent|invalid|paused/i.test(said);
    const detail = ok ? said : `HTTP ${res.status}: ${said || "(empty reply)"}`;
    return { ok, detail: redact(detail, phone, apikey).slice(0, 300) };
  } catch (e) {
    return { ok: false, detail: redact(String(e), phone, apikey).slice(0, 300) };
  }
}

/** The relay's reply can repeat the phone number and key; it gets logged, so hide them. */
function redact(text: string, phone: string, apikey: string): string {
  const digits = phone.replace(/\D/g, "");
  let out = text.replaceAll(apikey, "[key]").replaceAll(phone, "[phone]");
  if (digits) out = out.replaceAll(digits, "[phone]");
  return out;
}

/** Build the plain-text daily digest from job counts. */
export function buildDigest(input: {
  total: number;
  byStage: { label: string; n: number }[];
  followUps: number;
  deadlines: { w1: number; w2: number; w3: number; w4: number };
}): string {
  const stageLine =
    input.byStage
      .filter((x) => x.n > 0)
      .map((x) => `${x.label} ${x.n}`)
      .join(", ") || "none yet";
  return [
    "FireHunt daily update",
    "",
    `Saved jobs: ${input.total}`,
    `By stage: ${stageLine}`,
    "",
    `Follow-ups due today or overdue: ${input.followUps}`,
    "",
    "Deadlines coming up:",
    `- Within 1 week: ${input.deadlines.w1}`,
    `- In 2 weeks: ${input.deadlines.w2}`,
    `- In 3 weeks: ${input.deadlines.w3}`,
    `- In 4 weeks: ${input.deadlines.w4}`,
    "",
    "Open your board: https://firehunt.vercel.app",
  ].join("\n");
}

export interface JobSummaryRow {
  status: string;
  deadline: string | null;
  follow_up_date: string | null;
}

/** Count the jobs and produce the digest text — shared by the cron job and the
 *  "send now" button so they always say the same thing. */
export function summarizeJobs(
  rows: JobSummaryRow[],
  now: number = Date.now(),
): {
  text: string;
  summary: { total: number; followUps: number; deadlines: number };
} {
  const total = rows.length;
  const offset = (days: number) =>
    new Date(now + days * 86_400_000).toISOString().slice(0, 10);
  const today = offset(0);
  const w1 = offset(7);
  const w2 = offset(14);
  const w3 = offset(21);
  const w4 = offset(28);
  const active = rows.filter((r) => r.status !== "rejected");
  const followUps = active.filter(
    (r) => r.follow_up_date && r.follow_up_date <= today,
  ).length;
  // Upcoming deadlines split into weekly windows.
  const upcoming = active.filter(
    (r): r is JobSummaryRow & { deadline: string } =>
      !!r.deadline && r.deadline >= today,
  );
  const deadlines = {
    w1: upcoming.filter((r) => r.deadline <= w1).length,
    w2: upcoming.filter((r) => r.deadline > w1 && r.deadline <= w2).length,
    w3: upcoming.filter((r) => r.deadline > w2 && r.deadline <= w3).length,
    w4: upcoming.filter((r) => r.deadline > w3 && r.deadline <= w4).length,
  };
  const byStage = STATUSES.map((s) => ({
    label: s.label,
    n: rows.filter((r) => r.status === s.id).length,
  }));
  return {
    text: buildDigest({ total, byStage, followUps, deadlines }),
    summary: {
      total,
      followUps,
      deadlines: deadlines.w1 + deadlines.w2 + deadlines.w3 + deadlines.w4,
    },
  };
}
