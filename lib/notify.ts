// lib/notify.ts
// SERVER-ONLY. Sends a WhatsApp message via CallMeBot's free API. Kept behind
// this one function so switching providers later (e.g. Twilio) is a contained
// change — callers just call sendWhatsApp(text).

import { addDays, localIsoDate } from "./dates";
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
    // The reply repeats our whole message before giving its verdict. Take the message
    // out first: it hides the reason, and a job called "Presentation Designer" would
    // otherwise count as "sent".
    const said = tidyReply(body).replaceAll(tidyReply(safe), "[message]");
    // "Message NOT sent" also contains "sent", so rule refusals out explicitly.
    const ok =
      res.ok && /queued|sent/i.test(said) && !/not sent|invalid|paused/i.test(said);
    const detail = ok ? said : `HTTP ${res.status}: ${said || "(empty reply)"}`;
    return { ok, detail: keepEnds(redact(detail, phone, apikey)) };
  } catch (e) {
    return { ok: false, detail: redact(String(e), phone, apikey).slice(0, 300) };
  }
}

/** Plain words on one line: no tags, line breaks or HTML codes. */
function tidyReply(text: string): string {
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/%0D|%0A/gi, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Shorten from the middle: the status is at the start, the reason is at the end. */
function keepEnds(text: string): string {
  return text.length <= 450 ? text : `${text.slice(0, 100)} ... ${text.slice(-340)}`;
}

/** The relay's reply can repeat the phone number and key; it gets logged, so hide them. */
function redact(text: string, phone: string, apikey: string): string {
  const digits = phone.replace(/\D/g, "");
  let out = text.replaceAll(apikey, "[key]").replaceAll(phone, "[phone]");
  if (digits) out = out.replaceAll(digits, "[phone]");
  return out;
}

// The digest names the jobs that need action. Long lists are cut so the message stays
// readable on a phone (and the relay takes the whole text in a web address).
const MAX_NAMED = 5;
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** One line per job, soonest first: "- Product Manager, Acme (due 3 Jan)". */
function namedLines(
  rows: { row: JobSummaryRow; date: string }[],
  suffix: (date: string) => string,
): string[] {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  // Plain ASCII only (see sendWhatsApp), so a title in Arabic, say, may come out empty.
  const plain = (s: string | null | undefined) => {
    const t = (s ?? "")
      .replace(/[\u2010-\u2015]/g, "-")
      .replace(/[\u2018\u2019]/g, "'")
      .normalize("NFKD")
      .replace(/[^\x20-\x7E]+/g, (run) => (/\s/.test(run) ? " " : ""))
      .replace(/\s+/g, " ")
      .trim();
    return t.length > 45 ? `${t.slice(0, 42).trim()}...` : t;
  };
  const lines = sorted.slice(0, MAX_NAMED).map(({ row, date }) => {
    const name = [plain(row.title), plain(row.company)].filter(Boolean).join(", ");
    return `- ${name || "Unnamed job"} (${suffix(date)})`;
  });
  if (sorted.length > MAX_NAMED) lines.push(`- and ${sorted.length - MAX_NAMED} more`);
  return lines;
}

function shortDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

/** Build the plain-text daily digest from job counts. */
export function buildDigest(input: {
  total: number;
  byStage: { label: string; n: number }[];
  followUps: number;
  deadlines: { w1: number; w2: number; w3: number; w4: number };
  followUpLines?: string[];
  deadlineLines?: string[];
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
    ...(input.followUpLines ?? []),
    "",
    "Deadlines coming up:",
    `- Within 1 week: ${input.deadlines.w1}`,
    `- In 2 weeks: ${input.deadlines.w2}`,
    `- In 3 weeks: ${input.deadlines.w3}`,
    `- In 4 weeks: ${input.deadlines.w4}`,
    ...(input.deadlineLines?.length ? ["", "Closing this week:", ...input.deadlineLines] : []),
    "",
    "Open your board: https://firehunt.vercel.app",
  ].join("\n");
}

export interface JobSummaryRow {
  status: string;
  deadline: string | null;
  follow_up_date: string | null;
  title?: string | null;
  company?: string | null;
}

/** The columns a digest needs from the jobs table. */
export const DIGEST_COLUMNS = "title,company,status,deadline,follow_up_date";

/** Whose morning it is: the server runs in UTC, the owner doesn't. */
const digestTimeZone = () => process.env.DIGEST_TIMEZONE?.trim() || "Australia/Sydney";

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
  const today = localIsoDate(new Date(now), digestTimeZone());
  const w1 = addDays(today, 7);
  const w2 = addDays(today, 14);
  const w3 = addDays(today, 21);
  const w4 = addDays(today, 28);
  const active = rows.filter((r) => r.status !== "rejected");
  const due = active.flatMap((row) =>
    row.follow_up_date && row.follow_up_date <= today
      ? [{ row, date: row.follow_up_date }]
      : [],
  );
  const followUps = due.length;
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
    text: buildDigest({
      total,
      byStage,
      followUps,
      deadlines,
      followUpLines: namedLines(due, (d) =>
        d === today ? "today" : `overdue since ${shortDate(d)}`,
      ),
      deadlineLines: namedLines(
        upcoming.filter((r) => r.deadline <= w1).map((row) => ({ row, date: row.deadline })),
        (d) => (d === today ? "today" : shortDate(d)),
      ),
    }),
    summary: {
      total,
      followUps,
      deadlines: deadlines.w1 + deadlines.w2 + deadlines.w3 + deadlines.w4,
    },
  };
}
