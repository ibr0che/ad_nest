-- Product mapping: which Google Ads campaigns advertise which store products, worked out
-- by code from evidence (see apps/api/src/metrics/productMapping.ts), never by the AI.
--
-- - products.handle: the product's address in the store (/products/<handle>), to match
--   the pages Google Ads ads lead to.
-- - product_metrics_daily: Google's figures per product id (Shopping and Performance Max
--   product figures), per campaign per day.
-- - campaign_landing_pages: the pages each campaign's ads lead to.
-- - product_mappings: the links found, each with its evidence and a confidence. Only
--   `confirmed` links may feed money figures.
--
-- Adds one nullable column to products; changes nothing else that exists.

alter table public.products add column if not exists handle text;

-- ---------------------------------------------------------------------------
-- product_metrics_daily: one row per campaign, Google product id and day. Money in
-- micros. A day with no row had no activity. item_id is stored lower-cased.
-- ---------------------------------------------------------------------------
create table public.product_metrics_daily (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  item_id text not null check (char_length(item_id) between 1 and 200),
  date date not null,
  impressions bigint not null default 0 check (impressions >= 0),
  clicks bigint not null default 0 check (clicks >= 0),
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  conversions numeric(14, 2) not null default 0,
  conversion_value_micros bigint not null default 0,
  synced_at timestamptz not null,
  primary key (campaign_id, item_id, date)
);

create index product_metrics_daily_organization_id_date_idx
  on public.product_metrics_daily (organization_id, date);

revoke all on public.product_metrics_daily from anon, authenticated;
grant select on public.product_metrics_daily to authenticated;
grant select, insert, update, delete on public.product_metrics_daily to service_role;

alter table public.product_metrics_daily enable row level security;

create policy "product_metrics_daily: members read their own, admins read all"
  on public.product_metrics_daily
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

-- ---------------------------------------------------------------------------
-- campaign_landing_pages: the final URLs of a campaign's ads that are not removed.
-- Replaced on every Google Ads sync.
-- ---------------------------------------------------------------------------
create table public.campaign_landing_pages (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  url text not null check (char_length(url) between 1 and 2048),
  synced_at timestamptz not null,
  primary key (campaign_id, url)
);

create index campaign_landing_pages_organization_id_idx
  on public.campaign_landing_pages (organization_id);

revoke all on public.campaign_landing_pages from anon, authenticated;
grant select on public.campaign_landing_pages to authenticated;
grant select, insert, update, delete on public.campaign_landing_pages to service_role;

alter table public.campaign_landing_pages enable row level security;

create policy "campaign_landing_pages: members read their own, admins read all"
  on public.campaign_landing_pages
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

-- ---------------------------------------------------------------------------
-- product_mappings: one row per campaign and product that some evidence links.
-- evidence is a list of { kind, detail }; item_ids are the Google product ids that
-- confirm the link (only for `confirmed`). Recomputed after every sync.
-- ---------------------------------------------------------------------------
create table public.product_mappings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  confidence text not null check (confidence in ('confirmed', 'likely', 'uncertain')),
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array'),
  item_ids text[] not null default '{}',
  refreshed_at timestamptz not null,
  unique (campaign_id, product_id),
  check (confidence = 'confirmed' or cardinality(item_ids) = 0)
);

create index product_mappings_organization_id_idx on public.product_mappings (organization_id);
create index product_mappings_product_id_idx on public.product_mappings (product_id);

revoke all on public.product_mappings from anon, authenticated;
grant select on public.product_mappings to authenticated;
grant select, insert, update, delete on public.product_mappings to service_role;

alter table public.product_mappings enable row level security;

create policy "product_mappings: members read their own, admins read all"
  on public.product_mappings
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
