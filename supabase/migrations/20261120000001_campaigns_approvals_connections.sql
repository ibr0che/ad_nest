-- Campaigns, approval requests and connections.
--
-- All three follow the same model as the earlier tables: signed-in users may only
-- read rows of their own organization (admins read all), anonymous users get
-- nothing, and every write goes through the API (service role).

-- ---------------------------------------------------------------------------
-- campaigns: AdNest's own copy of an organization's advertising campaigns.
-- (source, external_id) identifies the campaign where it came from, so loading
-- it again updates the row instead of duplicating it.
-- ---------------------------------------------------------------------------
create type public.campaign_status as enum ('enabled', 'paused', 'removed');

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source text not null check (source ~ '^[a-z_]{1,40}$'),
  external_id text not null check (length(external_id) > 0),
  name text not null check (length(trim(name)) > 0),
  status public.campaign_status not null default 'enabled',
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  -- Micros (1,000,000 = one unit of currency). Null means no daily budget.
  daily_budget_micros bigint check (daily_budget_micros is null or daily_budget_micros > 0),
  spend_month_micros bigint not null default 0 check (spend_month_micros >= 0),
  clicks_month integer not null default 0 check (clicks_month >= 0),
  conversions_month integer not null default 0 check (conversions_month >= 0),
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (organization_id, source, external_id)
);

create index campaigns_organization_id_created_at_idx
  on public.campaigns (organization_id, created_at desc);

-- ---------------------------------------------------------------------------
-- approval_requests: a proposed change to a campaign and the owner's decision.
-- campaign_name is a snapshot so history stays readable if the campaign goes.
-- requested_by / decided_by have no foreign key, like audit_log.actor_id.
-- ---------------------------------------------------------------------------
create type public.approval_status as enum ('pending', 'approved', 'rejected');

create table public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  campaign_id uuid references public.campaigns (id) on delete set null,
  campaign_name text not null,
  kind text not null check (kind in ('campaign.set_daily_budget', 'campaign.set_status')),
  proposed jsonb not null,
  previous jsonb not null,
  note text,
  status public.approval_status not null default 'pending',
  requested_by uuid,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  -- A request has a decision time exactly when it is no longer pending.
  constraint approval_requests_decided_consistent
    check ((status = 'pending') = (decided_at is null)),
  -- The API reads these keys from every row, so a row without them must not exist.
  constraint approval_requests_json_shape
    check (
      jsonb_typeof(proposed) = 'object'
      and (proposed ? 'daily_budget_micros' or proposed ? 'status')
      and jsonb_typeof(previous) = 'object'
      and previous ?& array['daily_budget_micros', 'status', 'currency']
    )
);

create index approval_requests_organization_id_created_at_idx
  on public.approval_requests (organization_id, created_at desc);

-- ---------------------------------------------------------------------------
-- connections: an external account linked to an organization, one per provider.
-- credentials_encrypted holds access tokens encrypted by the API (AES-256-GCM,
-- key in the API's environment). The database never sees them in plain text.
-- ---------------------------------------------------------------------------
create table public.connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null check (provider in ('google_ads', 'shopify')),
  status text not null default 'connected' check (status in ('connected', 'error')),
  external_account_id text,
  account_name text,
  credentials_encrypted text,
  connected_by uuid,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider)
);

-- ---------------------------------------------------------------------------
-- Privileges and Row Level Security
-- ---------------------------------------------------------------------------
revoke all on public.campaigns, public.approval_requests, public.connections
  from anon, authenticated;
grant select on public.campaigns, public.approval_requests to authenticated;
-- Signed-in users can read everything about a connection except its credentials.
grant select (id, organization_id, provider, status, external_account_id, account_name,
              connected_by, connected_at, updated_at)
  on public.connections to authenticated;
grant select, insert, update, delete
  on public.campaigns, public.approval_requests, public.connections to service_role;

alter table public.campaigns enable row level security;
alter table public.approval_requests enable row level security;
alter table public.connections enable row level security;

create policy "campaigns: members read their own, admins read all"
  on public.campaigns
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

create policy "approval_requests: members read their own, admins read all"
  on public.approval_requests
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

create policy "connections: members read their own, admins read all"
  on public.connections
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
