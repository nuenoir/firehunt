// lib/dates.ts
// Calendar dates as "YYYY-MM-DD", in the reader's own time zone.
//
// Why not toISOString()? That gives the date in UTC. At 9am in Sydney it is still
// yesterday in UTC, so "due today" would be a day late every morning.

function format(date: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    calendar: "gregory",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The calendar date at this moment, in `timeZone` (default: this device's own).
 *  An unknown time zone name falls back to UTC rather than failing. */
export function localIsoDate(date: Date, timeZone?: string): string {
  try {
    return format(date, timeZone);
  } catch {
    return format(date, "UTC");
  }
}

/** Move a "YYYY-MM-DD" date by whole days. Pure calendar maths: no clock changes. */
export function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
