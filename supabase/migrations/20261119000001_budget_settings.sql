-- Budget settings: one row per organization, created the first time an owner saves.
--
-- Money is stored in micros (1,000,000 micros = one unit of the currency), so amounts
-- are exact integers and match the unit ad platforms report spend in.

create table public.budget_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  -- Null means "no limit set".
  monthly_budget_micros bigint,
  daily_cap_micros bigint,
  -- Percentages of the monthly budget at which the organization wants to be alerted.
  alert_thresholds smallint[] not null default '{}',
  -- No foreign key, like audit_log.actor_id: the row outlives the user who saved it.
  updated_by uuid,
  updated_at timestamptz not null default now(),

  constraint budget_settings_monthly_range
    check (monthly_budget_micros is null
           or (monthly_budget_micros > 0 and monthly_budget_micros <= 100000000000000)),
  constraint budget_settings_daily_range
    check (daily_cap_micros is null
           or (daily_cap_micros > 0 and daily_cap_micros <= 100000000000000)),
  constraint budget_settings_daily_within_monthly
    check (daily_cap_micros is null
           or monthly_budget_micros is null
           or daily_cap_micros <= monthly_budget_micros),
  constraint budget_settings_thresholds_valid
    check (cardinality(alert_thresholds) <= 5
           and 1 <= all (alert_thresholds)
           and 100 >= all (alert_thresholds)),
  constraint budget_settings_thresholds_need_monthly
    check (cardinality(alert_thresholds) = 0 or monthly_budget_micros is not null)
);

-- Same model as the other tables: signed-in users may only read, anonymous users
-- get nothing, and every write goes through the API (service role).
revoke all on public.budget_settings from anon, authenticated;
grant select on public.budget_settings to authenticated;
grant select, insert, update, delete on public.budget_settings to service_role;

alter table public.budget_settings enable row level security;

create policy "budget_settings: members read their own, admins read all"
  on public.budget_settings
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
