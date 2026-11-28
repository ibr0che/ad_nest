-- What Google Ads says about an account beyond its figures, copied by the background sync:
-- each campaign's type, bidding strategy and serving status (including whether its budget is
-- holding it back), the account's conversion actions (is conversion tracking set up, and when
-- did it last record something), and Google's own open recommendations. AdNest's code turns
-- these into plain checks for the AI; the AI never reads Google directly.
--
-- Campaign rows go with their campaign; the others go with the Google Ads connection, so
-- disconnecting Google Ads deletes all of it.

create table public.google_campaign_states (
  campaign_id uuid primary key references public.campaigns (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Google's enum names as sent (SEARCH, PERFORMANCE_MAX, MANUAL_CPC, ELIGIBLE...).
  channel_type text check (channel_type ~ '^[A-Z_]{1,60}$'),
  bidding_strategy_type text check (bidding_strategy_type ~ '^[A-Z_]{1,60}$'),
  primary_status text check (primary_status ~ '^[A-Z_]{1,60}$'),
  primary_status_reasons text[] not null default '{}'
    check (cardinality(primary_status_reasons) <= 50),
  synced_at timestamptz not null
);

create index google_campaign_states_organization_id_idx
  on public.google_campaign_states (organization_id);

create table public.google_conversion_actions (
  connection_id uuid not null references public.connections (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  external_id text not null check (external_id ~ '^\d{1,20}$'),
  name text not null check (char_length(name) between 1 and 1000),
  status text not null check (status ~ '^[A-Z_]{1,60}$'),
  type text check (type ~ '^[A-Z_0-9]{1,80}$'),
  category text check (category ~ '^[A-Z_0-9]{1,80}$'),
  primary_for_goal boolean not null default true,
  include_in_conversions boolean not null default true,
  -- In the Google Ads account's time zone, as Google reports them.
  last_conversion_date date,
  last_tag_seen_date date,
  synced_at timestamptz not null,
  primary key (connection_id, external_id)
);

create index google_conversion_actions_organization_id_idx
  on public.google_conversion_actions (organization_id);

create table public.google_recommendations (
  connection_id uuid not null references public.connections (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  resource_name text not null
    check (resource_name ~ '^customers/\d{1,20}/recommendations/[^/\s]{1,300}$'),
  type text not null check (type ~ '^[A-Z_0-9]{1,80}$'),
  -- AdNest's campaign the recommendation is about, when it names exactly one AdNest has.
  campaign_id uuid references public.campaigns (id) on delete cascade,
  current_budget_micros bigint check (current_budget_micros >= 0),
  recommended_budget_micros bigint check (recommended_budget_micros >= 0),
  synced_at timestamptz not null,
  primary key (connection_id, resource_name)
);

create index google_recommendations_organization_id_idx
  on public.google_recommendations (organization_id);

revoke all on public.google_campaign_states, public.google_conversion_actions,
  public.google_recommendations from anon, authenticated;
grant select on public.google_campaign_states, public.google_conversion_actions,
  public.google_recommendations to authenticated;
grant select, insert, update, delete on public.google_campaign_states,
  public.google_conversion_actions, public.google_recommendations to service_role;

alter table public.google_campaign_states enable row level security;
alter table public.google_conversion_actions enable row level security;
alter table public.google_recommendations enable row level security;

create policy "google_campaign_states: members read their own, admins read all"
  on public.google_campaign_states for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create policy "google_conversion_actions: members read their own, admins read all"
  on public.google_conversion_actions for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create policy "google_recommendations: members read their own, admins read all"
  on public.google_recommendations for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );
