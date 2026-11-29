-- Billing and usage metering.
--
-- usage_events: one row per metered operation (an AI question, an ad idea batch...). A row
-- is first `reserved` (by reserve_usage, under a lock, so simultaneous requests cannot pass
-- a limit together), then `counted` when the operation delivered its result or `released`
-- when it did not. A reservation left behind (a crashed request) stops counting when it
-- expires. `units` lets a costly operation use more than one (credits later).
--
-- billing_events: every Stripe webhook event AdNest received, by Stripe's event id, so a
-- repeated delivery is recognised and a failure is visible to admins.
--
-- subscription_changes: every change of an organization's plan or status, from Stripe or
-- an admin, with whether it was an upgrade or a downgrade.
--
-- limit_events: refused attempts over a plan limit, and ad spend crossing the plan's
-- threshold (once per usage period), for admins.
--
-- ai_runs gains the provider, the product feature, the kind of failure and an estimated
-- cost. The cost is internal: signed-in customers keep reading only the other columns.
--
-- All four new tables are written only by the API with the service role; signed-in users
-- cannot read them (the API reports usage to the organization).

-- ---------------------------------------------------------------------------
create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  feature text not null check (feature ~ '^[a-z_]{1,40}$'),
  units integer not null default 1 check (units between 1 and 1000),
  status text not null check (status in ('reserved', 'counted', 'released')),
  requested_by uuid,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  check (status <> 'reserved' or expires_at is not null)
);

create index usage_events_organization_id_created_at_idx
  on public.usage_events (organization_id, created_at);

revoke all on public.usage_events from anon, authenticated;
grant select, insert, update on public.usage_events to service_role;
alter table public.usage_events enable row level security;

/**
 * Reserves `units` of `feature` for the organization when every check allows it. Each
 * check is { key, limit, features } (features null: every feature counts). Usage is what
 * was counted or is still reserved since the period start. Returns { id } or
 * { refused: key, used, limit }. One organization's reservations wait for each other.
 */
create or replace function public.reserve_usage(
  p_organization_id uuid,
  p_feature text,
  p_units integer,
  p_period_start timestamptz,
  p_checks jsonb,
  p_requested_by uuid,
  p_expires_at timestamptz
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_check jsonb;
  v_used bigint;
  v_limit bigint;
  v_features text[];
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('usage:' || p_organization_id::text, 0));
  for v_check in select * from jsonb_array_elements(coalesce(p_checks, '[]'::jsonb)) loop
    v_limit := (v_check ->> 'limit')::bigint;
    v_features := case
      when jsonb_typeof(v_check -> 'features') = 'array'
        then array(select jsonb_array_elements_text(v_check -> 'features'))
      else null
    end;
    select coalesce(sum(units), 0) into v_used
      from public.usage_events
      where organization_id = p_organization_id
        and created_at >= p_period_start
        and (status = 'counted' or (status = 'reserved' and expires_at > now()))
        and (v_features is null or feature = any (v_features));
    if v_used + p_units > v_limit then
      return jsonb_build_object('refused', v_check ->> 'key', 'used', v_used, 'limit', v_limit);
    end if;
  end loop;
  insert into public.usage_events (organization_id, feature, units, status, requested_by, expires_at)
    values (p_organization_id, p_feature, p_units, 'reserved', p_requested_by, p_expires_at)
    returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.reserve_usage(uuid, text, integer, timestamptz, jsonb, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.reserve_usage(uuid, text, integer, timestamptz, jsonb, uuid, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
create table public.billing_events (
  id text primary key check (id ~ '^evt_[A-Za-z0-9]{1,250}$'),
  provider text not null default 'stripe' check (provider = 'stripe'),
  type text not null check (char_length(type) between 1 and 100),
  status text not null check (status in ('processing', 'processed', 'ignored', 'failed')),
  organization_id uuid references public.organizations (id) on delete set null,
  outcome text check (outcome is null or char_length(outcome) <= 300),
  error text check (error is null or char_length(error) <= 500),
  attempts integer not null default 1 check (attempts >= 1),
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index billing_events_received_at_idx on public.billing_events (received_at desc);

revoke all on public.billing_events from anon, authenticated;
grant select, insert, update on public.billing_events to service_role;
alter table public.billing_events enable row level security;

-- ---------------------------------------------------------------------------
create table public.subscription_changes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source text not null check (source in ('stripe', 'admin')),
  from_plan text check (from_plan in ('starter', 'growth', 'pro', 'agency')),
  to_plan text not null check (to_plan in ('starter', 'growth', 'pro', 'agency')),
  from_status text,
  to_status text not null,
  direction text not null check (direction in ('new', 'upgrade', 'downgrade', 'status')),
  billing_event_id text,
  changed_by uuid,
  created_at timestamptz not null default now()
);

create index subscription_changes_created_at_idx on public.subscription_changes (created_at desc);
create index subscription_changes_organization_id_idx
  on public.subscription_changes (organization_id, created_at desc);

revoke all on public.subscription_changes from anon, authenticated;
grant select, insert on public.subscription_changes to service_role;
alter table public.subscription_changes enable row level security;

-- ---------------------------------------------------------------------------
create table public.limit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('limit_refused', 'ad_spend_over_plan')),
  limit_key text not null check (limit_key ~ '^max[A-Za-z]{1,60}$'),
  used bigint not null check (used >= 0),
  limit_value bigint check (limit_value is null or limit_value >= 0),
  period_start timestamptz not null,
  created_at timestamptz not null default now()
);

create index limit_events_created_at_idx on public.limit_events (created_at desc);
-- Ad spend crossing the threshold is recorded once per organization and period.
create unique index limit_events_ad_spend_once
  on public.limit_events (organization_id, limit_key, period_start)
  where kind = 'ad_spend_over_plan';

revoke all on public.limit_events from anon, authenticated;
grant select, insert on public.limit_events to service_role;
alter table public.limit_events enable row level security;

-- ---------------------------------------------------------------------------
alter table public.ai_runs
  add column if not exists provider text check (provider is null or provider ~ '^[a-z_]{1,40}$'),
  add column if not exists feature text check (feature is null or feature ~ '^[a-z_]{1,40}$'),
  add column if not exists failure text check (failure is null or failure ~ '^[a-z_]{1,40}$'),
  -- US dollars in micros, from AI_PRICES. Internal only.
  add column if not exists estimated_cost_micros bigint
    check (estimated_cost_micros is null or estimated_cost_micros >= 0);

update public.ai_runs set feature = case purpose
    when 'suggest_changes' then 'ai_analysis'
    when 'owner_request' then 'ai_question'
    when 'ad_drafts' then 'creative_generation'
    when 'landing_pages' then 'landing_page_generation'
    when 'campaign_plan' then 'campaign_plan_generation'
  end
  where feature is null;

-- Customers keep reading their runs, without the estimated cost.
revoke select on public.ai_runs from authenticated;
grant select (
  id, organization_id, requested_by, purpose, model, status, input_tokens, output_tokens,
  proposals_created, proposals_skipped, error, created_at, summary, skipped, request,
  duration_ms, provider, feature, failure
) on public.ai_runs to authenticated;
grant update on public.ai_runs to service_role;

-- This month's successful AI operations become counted usage, so limits carry on.
insert into public.usage_events (organization_id, feature, units, status, created_at, settled_at)
select organization_id, feature, 1, 'counted', created_at, created_at
  from public.ai_runs
  where status = 'succeeded'
    and feature is not null
    and created_at >= (date_trunc('month', now() at time zone 'utc') at time zone 'utc');
