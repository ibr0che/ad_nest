-- Core tables: organizations, profiles, audit_log.

create type public.user_role as enum ('customer', 'admin');

-- ---------------------------------------------------------------------------
-- organizations: the tenant. Every customer belongs to exactly one.
-- ---------------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- profiles: one row per auth user. id is the auth.users id.
-- organization_id is null for platform admins, who belong to no tenant.
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  organization_id uuid references public.organizations (id) on delete restrict,
  email text not null,
  full_name text,
  role public.user_role not null default 'customer',
  -- Set when an admin disables access. The API rejects every request from a disabled user.
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);

create index profiles_organization_id_idx on public.profiles (organization_id);

-- ---------------------------------------------------------------------------
-- audit_log: append-only record of every write action.
-- actor_id deliberately has no foreign key so history survives user deletion.
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations (id) on delete restrict,
  actor_id uuid,
  action text not null check (length(action) > 0),
  target_type text not null check (length(target_type) > 0),
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_created_at_idx on public.audit_log (created_at desc);
create index audit_log_organization_id_created_at_idx
  on public.audit_log (organization_id, created_at desc);
