-- Row Level Security: the second layer of protection.
--
-- The API uses the service role (which bypasses RLS) and scopes every query itself.
-- These policies protect the data if anyone talks to the database directly with the
-- anon key or a user's access token, for example straight from a browser.

-- Helper functions live in a schema that is NOT exposed through the Data API.
create schema if not exists private;

-- SECURITY DEFINER so the policies on profiles can look at profiles without recursing.
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
      and disabled_at is null
  );
$$;

create or replace function private.current_organization_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select organization_id
  from public.profiles
  where id = (select auth.uid())
    and disabled_at is null;
$$;

revoke all on schema private from public, anon;
revoke all on all functions in schema private from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.current_organization_id() to authenticated;

-- ---------------------------------------------------------------------------
-- Table privileges. Signed-in users may only read; anonymous users get nothing.
-- All writes go through the API (service role).
-- ---------------------------------------------------------------------------
revoke all on public.organizations, public.profiles, public.audit_log from anon, authenticated;
grant select on public.organizations, public.profiles, public.audit_log to authenticated;
grant select, insert, update, delete on public.organizations, public.profiles to service_role;
grant select, insert on public.audit_log to service_role;

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.audit_log enable row level security;

-- ---------------------------------------------------------------------------
-- Policies. No INSERT/UPDATE/DELETE policies exist, so those are denied for
-- every non-service role.
-- ---------------------------------------------------------------------------
create policy "organizations: members read their own, admins read all"
  on public.organizations
  for select
  to authenticated
  using (
    id = (select private.current_organization_id())
    or (select private.is_admin())
  );

create policy "profiles: users read their own, admins read all"
  on public.profiles
  for select
  to authenticated
  using (
    id = (select auth.uid())
    or (select private.is_admin())
  );

create policy "audit_log: admins read all"
  on public.audit_log
  for select
  to authenticated
  using ((select private.is_admin()));

-- ---------------------------------------------------------------------------
-- audit_log is append-only for everyone, including the service role and the
-- table owner: updates, deletes and truncates raise an error.
-- ---------------------------------------------------------------------------
create or replace function private.reject_audit_log_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only: % is not allowed', tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger audit_log_no_update_or_delete
  before update or delete on public.audit_log
  for each row execute function private.reject_audit_log_change();

create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function private.reject_audit_log_change();
