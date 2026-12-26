// lib/duplicates.ts
// Spots a job that is already on the board before it is added twice. Two strengths:
//   "same"    - the link points at the same posting
//   "similar" - same title, company and country, but a different (or no) link. It may
//               be a repost or a genuinely separate opening, so we warn, never block.

import type { Job } from "./jobs";

/** What search results say when the source names no employer. */
export const UNKNOWN_COMPANY = "Unknown company";

export type JobIdentity = Pick<Job, "title" | "company" | "country" | "url">;
export interface DuplicateMatch {
  kind: "same" | "similar";
  job: Job;
}

// Parameters that only say where a click came from, never which job it is.
const TRACKING = /^(utm_.*|gclid|fbclid|msclkid|trk|gh_src)$/i;

/** Reduce a job link to something comparable, or "" if it isn't a web link. */
export function jobUrlKey(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname.replace(/\/+$/, "");

  // The big sites put a job number in the link; everything else in it varies.
  if (/(^|\.)linkedin\.com$/.test(host)) {
    const id =
      /\/jobs\/view\/(?:[^/]*-)?(\d+)$/.exec(path)?.[1] ??
      /^\d+$/.exec(url.searchParams.get("currentJobId") ?? "")?.[0];
    if (id) return `linkedin:${id}`;
  }
  if (/(^|\.)adzuna\./.test(host)) {
    const id = /\/(?:land\/ad|details)\/(\d+)$/.exec(path)?.[1];
    if (id) return `adzuna:${id}`;
  }
  if (/(^|\.)jooble\.org$/.test(host)) {
    const id = /\/(?:jdp|desc|away)\/(-?\d+)$/.exec(path)?.[1];
    if (id) return `jooble:${id}`;
  }

  // Elsewhere, keep every parameter we don't recognise: some sites carry the job
  // number there, and treating two different jobs as one is the worse mistake.
  const params = [...url.searchParams]
    .filter(([name]) => !TRACKING.test(name))
    .map(([name, value]) => `${name}=${value}`)
    .sort();
  // A "#/job/123" style address names the job in the hash; a plain "#apply" doesn't.
  const hash = /^#!?\//.test(url.hash) ? url.hash : "";
  return `${host}${path}${params.length ? `?${params.join("&")}` : ""}${hash}`;
}

const words = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, " ")
    .trim();

/** Build a lookup over the board once, then check many jobs against it cheaply. */
export function duplicateFinder(jobs: readonly Job[]) {
  const byUrl = new Map<string, Job>();
  const byText = new Map<string, Job>();
  const textKey = (j: JobIdentity) => {
    const title = words(j.title);
    const company = words(j.company);
    return title && company && j.company !== UNKNOWN_COMPANY ? `${title}|${company}|${j.country}` : "";
  };
  for (const job of jobs) {
    const u = jobUrlKey(job.url);
    if (u && !byUrl.has(u)) byUrl.set(u, job);
    const t = textKey(job);
    if (t && !byText.has(t)) byText.set(t, job);
  }
  return (candidate: JobIdentity): DuplicateMatch | null => {
    const u = jobUrlKey(candidate.url);
    const same = u ? byUrl.get(u) : undefined;
    if (same) return { kind: "same", job: same };
    const t = textKey(candidate);
    const similar = t ? byText.get(t) : undefined;
    return similar ? { kind: "similar", job: similar } : null;
  };
}
