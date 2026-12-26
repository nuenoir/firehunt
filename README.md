# FireHunt

A job-application tracker for a multi-region job hunt (the Gulf, Australia, Singapore and Europe), with cross-device cloud sync, AI-assisted capture and CV matching, and a daily reminder on your phone.

**Live app:** https://firehunt.vercel.app &nbsp;·&nbsp; **Try it without signing in:** https://firehunt.vercel.app/?demo=1

The demo uses fictional sample data, saves nothing, and shows a canned AI analysis, so it costs nothing to run.

> **AI status:** live AI is switched **off** on the hosted site for now. It needs a paid Anthropic API key, which I haven't funded, so the AI buttons are hidden for signed-in users and the demo shows a sample analysis instead. Everything else is live. The AI code is complete and tested (see [Testing](#testing)); setting `ANTHROPIC_API_KEY` switches it on.

## Screenshots

Taken from [demo mode](https://firehunt.vercel.app/?demo=1), so everything shown is fictional sample data.

![A short walkthrough: the board and dashboard, then opening a fit analysis, reading the evidence, gaps and reworded bullets, and switching the outreach draft from email to WhatsApp](docs/screenshots/demo.gif)

*A short tour: the board, then "Analyze fit" on a job, with the sample analysis and the email and WhatsApp outreach drafts.*

![The FireHunt pipeline board with a stage dashboard, deadline alerts, and job cards showing named recruiter contacts](docs/screenshots/board.jpg)

*The pipeline board: stage dashboard with response rate, deadline and follow-up alerts, and job cards with click-to-copy recruiter contacts.*

![A sample fit analysis with a score, evidence quoted from the CV, honest gaps, and reworded CV bullets](docs/screenshots/analyze-fit.jpg)

*A sample "Analyze fit" result: every strength is shown next to the quote from the CV that supports it, gaps are listed honestly, and a confidence badge shows how much survived verification. (This is the canned demo output; live AI is off on the hosted site.)*

## Why it exists

Applying across several countries means tracking dozens of roles from different sites, remembering which CV went where, and noticing when a follow-up is overdue. Easy-Apply buttons also bury you in a pile of applicants; the better move is to message the recruiter directly. FireHunt is built around that: it captures a job from any page, pulls out the recruiter's contact details, and helps you write a personal message to them.

## What it does

- **Kanban pipeline** (Interested → Applied → Interview → Offer → Rejected) with filters, notes, deadlines and follow-up dates, colour-coded by urgency.
- **Job search** across two commercial APIs: Adzuna (Australia, Singapore, the Netherlands, Western Europe) and Jooble (the six Gulf states, with an "All Gulf" option that searches them in parallel and de-duplicates). 30 results per page, with an optional **Hide senior roles** filter (a title-keyword check that drops senior, lead, principal, director, VP and similar titles).
- **One-click capture** from any job page with a bookmarklet. It reads `JobPosting` structured data when a site provides it, and has special handling for LinkedIn, which exposes almost nothing to scripts.
- **Recruiter contacts** pulled out of the posting, shown as click-to-copy chips with the person's name when the text makes it clear.
- **CV manager**: upload PDF or Word CVs, tag them by role, attach one to each job.
- **Cross-device sync**: passwordless sign-in; jobs and CV files follow you between devices.
- **Dashboard**: stage counts, funnel bar, response rate.
- **Daily digest** every morning (and on demand), as a phone or desktop notification, with WhatsApp as the fallback: saved jobs, the follow-ups due (by name), and deadlines bucketed by week. Each send is logged, so a message that never arrives leaves a reason.
- **Duplicate warnings** when a posting is already on your board, matched by link or by title, company and country.
- **Installs like an app** on a phone ("Add to Home Screen").
- **Backup**: export and import everything as JSON.

### AI features

| Feature | What it does |
|---|---|
| **Analyze fit** | Compares an attached CV with a posting: a score, where you match (each with a quote from your CV), honest gaps, CV bullets reworded for the role, and an outreach draft for email or WhatsApp. |
| **Capture cleanup** | When a captured job comes in, the model extracts title, company, country, salary, closing date and named contacts. |

**The model is never trusted on its own.** Both features run through the same guardrails:

- **Evidence or it doesn't count.** The model must quote your CV for every strength and every reworded bullet. Each quote is checked against the real CV text (`lib/ai/grounding.ts`); anything that can't be found is removed and the result shows how many claims were dropped, plus a confidence badge.
- **No invented numbers.** Any number in a reworded bullet must already appear in the CV.
- **No invented contacts.** An extracted email or phone number must literally appear in the captured text. Names and roles must too, otherwise they are blanked. Countries must be from FireHunt's list, deadlines must be real dates in a sensible window, and salaries must be backed by numbers in the posting.
- **Untrusted input.** Job postings and CVs are written by third parties, so they are fenced in tagged blocks, look-alike tags are stripped, and the system prompt tells the model to treat the contents as data, never as instructions. Output is constrained to a JSON schema and validated again with zod. Results are rendered as plain text.
- **Spend control.** Each model call must first win a slot in a per-user daily allowance and a site-wide daily allowance (stored in Postgres, shared across serverless instances). If the counter store is unreachable the call is refused rather than allowed.
- **Honest limits.** Over-long input is rejected with a clear message rather than silently truncated. Scanned (image-only) PDFs and legacy `.doc` files can't be read, and the app says so.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js app (React 19)"]
    LS[("localStorage + IndexedDB")]
    BM["Bookmarklet on job pages"]
  end
  subgraph Vercel
    API["Route handlers: search, AI, notify, cron"]
    CRON["Vercel Cron (daily)"]
  end
  subgraph Supabase
    AUTH["Auth: magic link"]
    DB[("Postgres with row-level security")]
    STORE[("Private storage: CV files")]
  end
  ADZ["Adzuna API"]
  JOO["Jooble API"]
  CLAUDE["Claude API"]
  PUSH["Web Push: the owner's devices"]
  WA["CallMeBot, then WhatsApp"]

  BM -->|"opens with the captured job"| UI
  UI <--> LS
  UI -->|"sign in"| AUTH
  UI <-->|"RLS-scoped sync"| DB
  UI <--> STORE
  UI -->|"search"| API
  API --> ADZ
  API --> JOO
  UI -->|"Bearer token"| API
  API -->|"verified claims only"| CLAUDE
  API -->|"service key, owner only"| DB
  CRON --> API
  API -->|"digest"| PUSH
  API -->|"fallback"| WA
```

**Offline-first sync.** The browser's own storage stays the source of truth while offline. On sign-in the app pulls the cloud copy and reconciles it with this device. Each device remembers which items it has already synced, so something the cloud lacks is uploaded only if this device has never synced it; otherwise it was deleted on another device and is dropped. (Without that rule, a stale copy on a second device would resurrect deleted jobs; a two-device simulation test covers exactly this.) Local data also belongs to the account that last signed in: signing out clears this browser's copy (after checking it has synced; it stays safe in your account), and signing in as a *different* account clears the previous one's data before anything can sync, so on a shared computer one person's jobs and CVs are never uploaded into another's account. After that, each add, edit and delete is pushed by diffing against what was last pushed. Conflicts are last-write-wins, which is fine for a single person on a few devices.

## Security model

- **Row-level security** on every table: a signed-in user can only ever read or write their own rows, even though the browser holds a public key. This is tested by querying with no session and getting nothing back.
- **CV files** live in a private bucket under `{user-id}/{cv-id}`; storage policies restrict each user to their own folder. The AI route reads a CV through the caller's own session, so it can't be pointed at someone else's file.
- **Secrets stay on the server.** Third-party API keys and the Supabase service key are plain (non-`NEXT_PUBLIC_`) environment variables used only in route handlers.
- **Owner-only summaries.** Anyone can sign in, but the daily digest, the "Send me a summary" button and notifications only work for the owner's account, because they reach the owner's devices. The server only sends to the real browser push services, never to an address a caller makes up. The digest filters to the owner explicitly, since the service key bypasses row-level security.
- **Storage limits, enforced by the database.** Anyone can sign in and the browser talks to Supabase directly, so row-level security alone would let a stranger fill the free tier and take the app down for everyone. Migration `003_limits.sql` makes the database itself refuse that: per-account caps (300 jobs, 10 CVs, 20 stored files), length limits on every text field, and a CV bucket limited to 5 MB and PDF/Word files. A CV's file can only be stored for a CV record that already exists, so the record cap also caps the files. They hold even for someone who skips the app and calls Supabase directly. The app mirrors the same numbers (`lib/limits.ts`) so an honest user is stopped with a clear message rather than a failed sync.
- **Strict inputs on the public endpoints.** The job-search routes validate country, page, sort and keyword length before anything is sent to Adzuna or Jooble, and the CV analyser checks a file's real size before parsing it.
- **Rate limiting.** Search routes are limited per visitor (12 a minute) and site-wide per provider, because the job APIs rate-limit the shared key and one visitor could otherwise lock everyone out; AI calls are limited per user and globally. The limiter is a small Postgres function callable only with the service key.
- **The cron endpoint** requires a bearer secret.

## Tech stack

Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4 · Supabase (Postgres, Auth, Storage) · Vercel (hosting, CI/CD, Cron) · Claude API via the official SDK · zod · unpdf and mammoth for reading CVs · Vitest.

## Testing

```bash
npm run lint
npm run typecheck
npm test          # unit tests, no network or API key needed
npm run build && npm run e2e   # browser tests (first time: npx playwright install chromium)
npm run eval      # dry run: shows what it would do and a rough cost
npm run eval -- --yes   # runs the AI eval cases against the real Claude API (costs money)
```

- **Unit tests** cover the parsing and safety logic: contact extraction, the bookmarklet run against mock LinkedIn and structured-data pages, date and stats maths, the sync mapping, rate limiting, the AI spend cap, owner resolution, the grounding checks, prompt fencing, CV extraction from real generated PDF and Word files, and the API routes. The Anthropic SDK itself is exercised against a fake network, so the exact request sent to Claude and every failure mode are checked without a key.
- **Evals** (`evals/`) run the real prompts against fixed, fully synthetic cases: a strong, a partial and a weak fit (which must score in that order with real margins), a posting that tries to inject instructions, and extraction cases including "nothing to invent" traps. The scorers are themselves unit-tested. The harness refuses to spend money without `--yes`. I haven't published eval results yet because they need a funded API key.
- **The database limits are tested on a real Postgres.** The migrations are applied, unchanged, to an in-memory Postgres (PGlite) with stand-ins for Supabase's auth and storage, and the tests try to break each limit: the exact boundary of every field, the account caps (including editing existing rows while at the cap), the file-count policy, rows that were already oversize before the migration, and one account trying to reach another's rows. A second test feeds adversarial jobs through the app's client-side clamps and checks the database accepts every one, so the two layers can't drift apart.
- **Browser tests** (Playwright) run the built app at desktop and phone size: demo mode, saving, deleting, duplicates and search. They also check every tab against the automated WCAG 2.1 A and AA rules (axe), which catch contrast and labelling mistakes but not everything a person would.
- **CI** runs lint, typecheck, unit tests, a production build and the browser tests on every push.

## Running locally

```bash
npm install
cp .env.example .env.local   # then fill in the keys you have
npm run dev
```

Everything works without keys except the features that need them: search needs the Adzuna and Jooble keys, sync needs Supabase, AI needs an Anthropic key. With no Supabase keys the app runs entirely on local browser storage.

### Environment variables

| Variable | Purpose |
|---|---|
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Adzuna job search |
| `JOOBLE_API_KEY` | Jooble job search (Gulf) |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase (public by design; protected by row-level security) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only: digest, rate limiting, owner lookup |
| `OWNER_USER_ID` | The Supabase user id of the account owner (WhatsApp features) |
| `CALLMEBOT_PHONE`, `CALLMEBOT_APIKEY` | WhatsApp delivery |
| `DIGEST_TIMEZONE` | Optional: whose "today" the digest uses (default `Australia/Sydney`) |
| `CRON_SECRET` | Protects the daily digest endpoint |
| `ANTHROPIC_API_KEY` | Enables the AI features |
| `AI_MODEL_ANALYZE`, `AI_MODEL_EXTRACT` | Optional: override the model per task (default `claude-opus-5-5`) |
| `AI_DAILY_LIMIT_PER_USER`, `AI_DAILY_LIMIT_GLOBAL` | Optional: daily AI call caps (default 15 and 150) |

### Database

The schema is in `supabase/migrations/` and is idempotent. Run `001_init.sql`, `002_ai_and_rate_limits.sql`, `003_limits.sql`, `004_digest_log.sql`, `005_orphan_files.sql` and `006_push.sql` in order in the Supabase SQL editor (Primary Database).

Two notes on `003_limits.sql`:

- It sets the CV bucket's size and file-type limits with an `update storage.buckets` statement. If the SQL editor refuses that one statement, set the same limits in Dashboard → Storage → `cvs` → Edit bucket (5 MB; `application/pdf`, `application/msword`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`), delete that statement from the script and run it again. To check the result: `select id, file_size_limit, allowed_mime_types from storage.buckets where id = 'cvs';`
- Don't re-run `001_init.sql` on its own afterwards: it puts back the old storage upload policy and drops the file cap. Re-running all of them, in order, is fine.
- If an account is already over a cap when the script runs, it keeps what it has (nothing is deleted) and the script prints a notice naming it. That account can edit and delete but not add until it is under the cap.
- Deploy the app before running the script: the new app saves a CV's record before its file, which the new storage rule requires, and it works with the old rule too.

## Decisions and trade-offs

- **Quoted evidence over trusting the model.** A fluent but invented claim on a CV is worse than no claim, so the app verifies the model's evidence mechanically instead of asking the model to be careful.
- **Postgres for counters.** Rate limits have to be shared across serverless instances, and the database was already there, so a tiny SQL function beat adding a new service.
- **Notifications without a middleman.** The digest uses Web Push, which is free and has no account to run out: CallMeBot's free WhatsApp allowance did. The server makes its own signing keys on first use. iPhones need the app on the home screen, and since emailed links open in Safari, the installed app also accepts the link pasted in.
- **Provider-swappable messaging.** WhatsApp goes through one function (`lib/notify.ts`). It uses CallMeBot's free relay today; moving to Twilio would be a contained change. The free relay only accepts plain ASCII, so digests are written without emoji.
- **Top-tier model by default, configurable.** Quality matters most for CV analysis. Extraction could use a cheaper model, and both are environment variables.

### Known limitations

- Company notes in the Insights tab are device-only and not tied to an account, so signing out leaves them in the browser.
- Sync is last-write-wins with no live updates between open devices. An edit made while offline can be overwritten by the cloud copy at the next sign-in, and a job deleted while offline can reappear.
- Live AI is off on the hosted site, and the AI features have so far only been tested with unit tests against a faked network. I haven't run the evals against the real API, so I'm not publishing any accuracy numbers.
- The limits trim what is *sent to the cloud*, and the cloud copy wins at the next sign-in: a job's notes longer than 20,000 characters end up cut off on every device, including the one that wrote them. (Real job postings are far shorter.) A CV can be at most 5 MB.
- **The caps are per account, not per project.** Each account is bounded, but nothing limits how many accounts exist, so enough sign-ups could still fill the free tier. Supabase's own email limits slow that down, and turning off public sign-ups in the dashboard (Authentication) would stop it.
- **The 20-file cap can be got around by someone determined.** Supabase checks the upload rule when an upload link is requested, not again when the file arrives, so scripting "create a record, request a link, delete the record, repeat" can park more files than the cap. Each file is still limited to 5 MB. The nightly job deletes up to 100 files a day that have no CV record, so strays are temporary.
- The limits bound the data that is *kept*, not the space the database sets aside while rewriting it; it reclaims that space on its own schedule.
- Scanned PDFs and legacy `.doc` CVs can't be analysed.
- The free Supabase plan pauses projects after about a week without activity.

## How it was built

I built FireHunt with AI-assisted development (Claude Code), acting as the product owner: I set the requirements and priorities, made the product decisions, set up GitHub, Vercel, Supabase and the messaging provider myself, ran the database migrations, tested against real job sites, and reported the bugs that shaped later versions (the LinkedIn parsing gap, the senior-roles skew in search results, the bookmarklet drag button).

## Roadmap

- In-app mock interviews with feedback
- Realtime sync between open devices
- Twilio for WhatsApp, with per-user numbers
- Published eval results and a regression gate in CI

## License

[MIT](LICENSE). You're free to use, copy and modify this code; please keep the copyright notice. The sample data in demo mode is fictional.
