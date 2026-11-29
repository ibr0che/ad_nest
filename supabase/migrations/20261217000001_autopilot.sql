-- Autopilot: an owner's limits for changes AdNest may apply by itself, and how each
-- request was decided.
--
-- autopilot_settings: one row per organization. Off by default. Only budget changes that
-- AdNest's rules or the AI propose can be applied automatically, within these limits and
-- AdNest's change policy (20% per change). The plan must include Autopilot each time
-- (apps/api/src/autopilot/); turning it off always works.
--
-- approval_requests gains decided_mode (an owner, or Autopilot) and autopilot (what
-- Autopilot checked: the limit, the change, the spend ceiling).

create table public.autopilot_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  enabled boolean not null default false,
  allow_budget_decrease boolean not null default true,
  allow_budget_increase boolean not null default false,
  max_increase_pct integer not null default 10 check (max_increase_pct between 1 and 20),
  max_decrease_pct integer not null default 15 check (max_decrease_pct between 1 and 20),
  max_daily_spend_micros bigint
    check (max_daily_spend_micros is null or max_daily_spend_micros between 1 and 100000000000),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (not allow_budget_increase or max_daily_spend_micros is not null)
);

revoke all on public.autopilot_settings from anon, authenticated;
grant select on public.autopilot_settings to authenticated;
grant select, insert, update on public.autopilot_settings to service_role;

alter table public.autopilot_settings enable row level security;

create policy "autopilot_settings: members read their own, admins read all"
  on public.autopilot_settings
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

alter table public.approval_requests
  add column if not exists decided_mode text
    check (decided_mode is null or decided_mode in ('person', 'autopilot')),
  add column if not exists autopilot jsonb
    check (autopilot is null or jsonb_typeof(autopilot) = 'object');

-- Requests decided before this migration were decided by a person.
update public.approval_requests
  set decided_mode = 'person'
  where status <> 'pending' and decided_mode is null;
