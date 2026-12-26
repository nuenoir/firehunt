-- FireHunt migration 004: remember what happened to each WhatsApp summary.
-- Idempotent: safe to re-run.
--
-- Why: the daily digest runs with nobody watching. When the WhatsApp relay refused a
-- message, its reply was thrown away, so "no message arrived" had no explanation.
-- Each attempt now leaves one row: when, which trigger, whether the relay accepted it,
-- and what it said (the phone number and API key are removed before saving).
--
-- RLS is enabled with NO policies, so browsers cannot read or write this table at all;
-- only the server's service key can.
create table if not exists public.digest_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  source text not null check (source in ('daily', 'button')),
  ok boolean not null,
  detail text not null default '' check (char_length(detail) <= 500)
);

alter table public.digest_log enable row level security;
revoke all on table public.digest_log from anon, authenticated;
grant select, insert, delete on table public.digest_log to service_role;
