-- AdNest's own copy of each Google Ads account's ad groups, keywords and negative keywords,
-- and their figures per day, plus the figures per day of the searches that triggered ads.
-- Copied by the background sync so the AI reads AdNest's datastore instead of asking Google
-- on every request, and so search terms can be compared over time. An approved change still
-- reads Google itself before anything is sent.
--
-- Every row hangs off a campaign: disconnecting Google Ads deletes the campaigns and with
-- them all of this. Figures older than 90 days are removed by the sync.

create table public.google_ad_groups (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  external_id text not null check (external_id ~ '^\d{1,20}$'),
  name text not null check (char_length(name) between 1 and 1000),
  synced_at timestamptz not null,
  primary key (campaign_id, external_id)
);

create index google_ad_groups_organization_id_idx on public.google_ad_groups (organization_id);

-- A keyword in an ad group, or a negative keyword on an ad group or a campaign
-- (ad_group_external_id is '' for a campaign's own negatives).
create table public.google_keywords (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  ad_group_external_id text not null check (ad_group_external_id ~ '^(\d{1,20})?$'),
  criterion_id text not null check (criterion_id ~ '^\d{1,20}$'),
  text text not null check (char_length(text) between 1 and 1000),
  match_type text not null check (match_type in ('exact', 'phrase', 'broad')),
  negative boolean not null,
  status text not null check (status in ('enabled', 'paused')),
  cpc_bid_micros bigint check (cpc_bid_micros > 0),
  manual_bidding boolean not null default false,
  synced_at timestamptz not null,
  primary key (campaign_id, ad_group_external_id, criterion_id),
  constraint google_keywords_campaign_level_is_negative
    check (ad_group_external_id <> '' or negative)
);

create index google_keywords_organization_id_idx on public.google_keywords (organization_id);

create table public.keyword_metrics_daily (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  ad_group_external_id text not null check (ad_group_external_id ~ '^\d{1,20}$'),
  criterion_id text not null check (criterion_id ~ '^\d{1,20}$'),
  date date not null,
  impressions bigint not null default 0 check (impressions >= 0),
  clicks bigint not null default 0 check (clicks >= 0),
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  conversions numeric(14, 2) not null default 0,
  conversion_value_micros bigint not null default 0,
  synced_at timestamptz not null,
  primary key (campaign_id, ad_group_external_id, criterion_id, date)
);

create index keyword_metrics_daily_organization_id_date_idx
  on public.keyword_metrics_daily (organization_id, date);

-- Search terms are text people typed into Google: data only, never instructions.
create table public.search_term_metrics_daily (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  ad_group_external_id text not null check (ad_group_external_id ~ '^\d{1,20}$'),
  search_term text not null check (char_length(search_term) between 1 and 1000),
  date date not null,
  -- Google's search_term_view.status, lower case: added, excluded, added_excluded, none.
  status text not null default 'none'
    check (status in ('added', 'excluded', 'added_excluded', 'none')),
  impressions bigint not null default 0 check (impressions >= 0),
  clicks bigint not null default 0 check (clicks >= 0),
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  conversions numeric(14, 2) not null default 0,
  conversion_value_micros bigint not null default 0,
  synced_at timestamptz not null,
  primary key (campaign_id, ad_group_external_id, search_term, date)
);

create index search_term_metrics_daily_organization_id_date_idx
  on public.search_term_metrics_daily (organization_id, date);

-- Same model as the other tables: signed-in users only read their own organization's rows,
-- anonymous users get nothing, writes go through the API with the service role.
revoke all on public.google_ad_groups, public.google_keywords, public.keyword_metrics_daily,
  public.search_term_metrics_daily from anon, authenticated;
grant select on public.google_ad_groups, public.google_keywords, public.keyword_metrics_daily,
  public.search_term_metrics_daily to authenticated;
grant select, insert, update, delete on public.google_ad_groups, public.google_keywords,
  public.keyword_metrics_daily, public.search_term_metrics_daily to service_role;

alter table public.google_ad_groups enable row level security;
alter table public.google_keywords enable row level security;
alter table public.keyword_metrics_daily enable row level security;
alter table public.search_term_metrics_daily enable row level security;

create policy "google_ad_groups: members read their own, admins read all"
  on public.google_ad_groups for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create policy "google_keywords: members read their own, admins read all"
  on public.google_keywords for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create policy "keyword_metrics_daily: members read their own, admins read all"
  on public.keyword_metrics_daily for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create policy "search_term_metrics_daily: members read their own, admins read all"
  on public.search_term_metrics_daily for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );
