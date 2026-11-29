-- Subscriptions and entitlements: the foundation billing will control later.
--
-- organization_subscriptions: one row per organization naming its plan and where the
-- subscription stands. No row means the default plan (Starter). What a plan includes is
-- decided in code (apps/api/src/entitlements/plans.ts), never stored here, so plans can be
-- changed without a migration. A scheduled change (an upgrade or downgrade from a date) is
-- applied by the API when its date arrives.
--
-- entitlement_overrides: an admin's exceptions for one organization: grant or revoke a
-- capability, or set a limit, optionally only between two dates. Admin-only: signed-in
-- customers cannot read them (the reason may be an internal note); the API reports the
-- result to the organization.
--
-- Both are written only through the API with the service role (admins today).

create table public.organization_subscriptions (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  plan_id text not null check (plan_id in ('starter', 'growth', 'pro', 'agency')),
  status text not null
    check (status in ('trialing', 'active', 'past_due', 'canceled', 'suspended')),
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  scheduled_plan_id text check (scheduled_plan_id in ('starter', 'growth', 'pro', 'agency')),
  scheduled_change_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (current_period_end is null or current_period_end > current_period_start),
  check ((scheduled_plan_id is null) = (scheduled_change_at is null))
);

revoke all on public.organization_subscriptions from anon, authenticated;
grant select on public.organization_subscriptions to authenticated;
grant select, insert, update, delete on public.organization_subscriptions to service_role;

alter table public.organization_subscriptions enable row level security;

create policy "organization_subscriptions: members read their own, admins read all"
  on public.organization_subscriptions
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

create table public.entitlement_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('grant_capability', 'revoke_capability', 'set_limit')),
  capability text check (capability ~ '^[A-Z][A-Z_]{1,63}$'),
  limit_key text check (limit_key ~ '^max[A-Za-z]{1,60}$'),
  limit_value bigint check (limit_value >= 0 and limit_value <= 1000000000000000),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  reason text not null check (char_length(reason) between 1 and 500),
  created_by uuid,
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at),
  check (
    (kind in ('grant_capability', 'revoke_capability')
      and capability is not null and limit_key is null and limit_value is null)
    or (kind = 'set_limit' and capability is null and limit_key is not null)
  )
);

create index entitlement_overrides_organization_id_idx
  on public.entitlement_overrides (organization_id, created_at);

revoke all on public.entitlement_overrides from anon, authenticated;
grant select, insert, delete on public.entitlement_overrides to service_role;

alter table public.entitlement_overrides enable row level security;
-- No policy for signed-in users: only the API (service role, which bypasses RLS) reads them.

-- Organizations that exist before billing keep what they use today (ad drafts, landing
-- pages, changes applied in Google Ads): they are given Pro. New organizations get no row
-- and so the default plan (Starter). An admin can change either through the API.
insert into public.organization_subscriptions (organization_id, plan_id, status)
select id, 'pro', 'active' from public.organizations
on conflict (organization_id) do nothing;
