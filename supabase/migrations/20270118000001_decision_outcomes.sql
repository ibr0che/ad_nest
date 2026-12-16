-- Decision memory. A decided request keeps the campaign's figures as they stood when it
-- was decided (`decision_snapshot`, written by the API once, with the decision), and every
-- change applied in Google Ads gets its performance measured 7 and 30 days after
-- (`decision_outcomes`, written by the worker). Outcomes describe what happened after a
-- change, never what the change caused.

alter table public.approval_requests
  add column if not exists decision_snapshot jsonb;

alter table public.approval_requests
  drop constraint if exists approval_requests_decision_snapshot_check;

alter table public.approval_requests
  add constraint approval_requests_decision_snapshot_check
  check (decision_snapshot is null or jsonb_typeof(decision_snapshot) = 'object');

-- One row per applied change and window, written once when the window's figures are in.
-- No update or delete grant: a measurement is never rewritten.
create table public.decision_outcomes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  approval_request_id uuid not null references public.approval_requests (id) on delete cascade,
  change_action_id uuid not null,
  campaign_id uuid,
  window_days integer not null check (window_days in (7, 30)),
  -- The day the change was applied, left out of both periods.
  applied_on date not null,
  -- Each period's dates and totals (impressions, clicks, cost, conversions, value, ratios).
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  after jsonb not null check (jsonb_typeof(after) = 'object'),
  -- Other changes applied to the same campaign within the two periods.
  overlapping_changes integer not null default 0 check (overlapping_changes >= 0),
  -- How much data is behind the comparison, worked out by code.
  confidence text not null check (confidence in ('low', 'medium', 'high')),
  measured_at timestamptz not null default now(),
  unique (approval_request_id, window_days)
);

create index decision_outcomes_organization_id_applied_on_idx
  on public.decision_outcomes (organization_id, applied_on desc);

revoke all on public.decision_outcomes from anon, authenticated;
grant select on public.decision_outcomes to authenticated;
grant select, insert on public.decision_outcomes to service_role;

alter table public.decision_outcomes enable row level security;

create policy "decision_outcomes: members read their own, admins read all"
  on public.decision_outcomes
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
