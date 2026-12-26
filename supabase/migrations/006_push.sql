-- FireHunt migration 006: free notifications sent straight to the owner's own devices.
-- Idempotent: safe to re-run.
--
-- push_keys holds the one key pair that identifies this app to Apple, Google and
-- Mozilla. The server creates it on first use, so there is nothing to copy by hand.
-- push_devices holds one row per phone or browser that turned notifications on.
--
-- RLS is enabled with NO policies, so browsers cannot read or write either table;
-- only the server's service key can.
create table if not exists public.push_keys (
  id integer primary key default 1,
  public_key text not null,
  private_key text not null,
  constraint push_keys_one_row check (id = 1)
);

create table if not exists public.push_devices (
  endpoint text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  constraint push_devices_sizes check (
    char_length(endpoint) <= 1000 and char_length(p256dh) <= 200 and char_length(auth) <= 100
  )
);
create index if not exists push_devices_user_idx on public.push_devices (user_id);

alter table public.push_keys enable row level security;
alter table public.push_devices enable row level security;
revoke all on table public.push_keys, public.push_devices from anon, authenticated;
grant select, insert on table public.push_keys to service_role;
grant select, insert, update, delete on table public.push_devices to service_role;
