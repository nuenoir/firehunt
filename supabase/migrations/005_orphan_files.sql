-- FireHunt migration 005: find stored CV files that no longer belong to any CV record.
-- Idempotent: safe to re-run.
--
-- The nightly job asks for this list and deletes those files through the Storage API
-- (deleting rows from storage.objects directly would leave the bytes behind). The check
-- runs inside the database, per file, so a half-loaded list of CVs can never make a
-- file that is in use look abandoned. Files under a day old are left alone, so an
-- upload in progress is never touched.
create or replace function public.orphan_cv_files(p_limit integer default 100)
returns table (path text)
language sql
stable
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'cvs'
     and o.created_at < now() - interval '1 day'
     and not exists (select 1 from public.cvs c where c.path = o.name)
   order by o.created_at
   limit least(greatest(p_limit, 0), 1000);
$$;

revoke all on function public.orphan_cv_files(integer) from public, anon, authenticated;
grant execute on function public.orphan_cv_files(integer) to service_role;
