-- The background worker, a record of every sync, and daily campaign figures.
--
-- jobs:          the worker's queue. Service role only: signed-in users read nothing.
-- sync_runs:     one row per sync of a connection (button or automatic), with its outcome.
-- metrics_daily: one row per campaign per day, copied from Google Ads.
--
-- Nothing here changes an existing table, so the API keeps working the same until it is
-- given code that uses these tables.

-- ---------------------------------------------------------------------------
-- jobs: recurring work, one row per kind of work per organization. After a run the
-- worker moves `run_at` forward instead of deleting the row. A worker claims rows
-- with `claim_jobs`, which locks them until `locked_until`; a worker that crashes
-- leaves a lock that simply expires, and the job becomes claimable again.
-- ---------------------------------------------------------------------------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('google_ads.sync', 'shopify.sync')),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  run_at timestamptz not null default now(),
  locked_until timestamptz,
  locked_by text,
  -- Failed attempts in a row (counted when claimed, reset after a success).
  attempts integer not null default 0 check (attempts >= 0),
  last_error text check (last_error is null or char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, organization_id)
);

create index jobs_run_at_idx on public.jobs (run_at);

revoke all on public.jobs from anon, authenticated;
grant select, insert, update, delete on public.jobs to service_role;
-- RLS on with no policy: nobody but the service role (which bypasses RLS) sees a row.
alter table public.jobs enable row level security;

-- Hands up to `p_limit` due jobs to one worker. `for update skip locked` means two
-- workers calling at the same moment never get the same row.
create function public.claim_jobs(p_worker text, p_limit integer, p_lock_seconds integer)
returns setof public.jobs
language sql
security invoker
set search_path = ''
as $$
  update public.jobs as j
     set locked_until = now() + make_interval(secs => p_lock_seconds),
         locked_by = p_worker,
         attempts = j.attempts + 1,
         updated_at = now()
   where j.id in (
     select candidate.id
       from public.jobs as candidate
      where candidate.run_at <= now()
        and (candidate.locked_until is null or candidate.locked_until < now())
      order by candidate.run_at
      limit p_limit
      for update skip locked
   )
  returning j.*;
$$;

revoke all on function public.claim_jobs(text, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_jobs(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- sync_runs: what each sync did. `error` is a sentence safe to show the customer;
-- the full detail goes to the server log only.
-- ---------------------------------------------------------------------------
create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  connection_id uuid not null references public.connections (id) on delete cascade,
  provider text not null check (provider in ('google_ads', 'shopify')),
  -- false: an owner pressed Sync; true: the worker ran it.
  automatic boolean not null,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  records integer check (records is null or records >= 0),
  error text check (error is null or char_length(error) <= 500),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint sync_runs_finished_when_done check ((status = 'running') = (finished_at is null))
);

create index sync_runs_connection_id_started_at_idx
  on public.sync_runs (connection_id, started_at desc);

revoke all on public.sync_runs from anon, authenticated;
grant select on public.sync_runs to authenticated;
grant select, insert, update, delete on public.sync_runs to service_role;

alter table public.sync_runs enable row level security;

create policy "sync_runs: members read their own, admins read all"
  on public.sync_runs
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

-- ---------------------------------------------------------------------------
-- metrics_daily: per campaign per day. Money in micros. A day with no row had no
-- activity. Re-reading a day replaces its row, so a sync never counts a day twice.
-- Conversions can be fractional, and Google can lower them later, so they carry no
-- lower bound.
-- ---------------------------------------------------------------------------
create table public.metrics_daily (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  date date not null,
  impressions bigint not null default 0 check (impressions >= 0),
  clicks bigint not null default 0 check (clicks >= 0),
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  conversions numeric(14, 2) not null default 0,
  conversion_value_micros bigint not null default 0,
  synced_at timestamptz not null,
  primary key (campaign_id, date)
);

create index metrics_daily_organization_id_date_idx on public.metrics_daily (organization_id, date);

revoke all on public.metrics_daily from anon, authenticated;
grant select on public.metrics_daily to authenticated;
grant select, insert, update, delete on public.metrics_daily to service_role;

alter table public.metrics_daily enable row level security;

create policy "metrics_daily: members read their own, admins read all"
  on public.metrics_daily
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
