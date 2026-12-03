-- Zapier: API keys an organization gives to Zapier, and the business events other tools send
-- in through it (leads, sales, bookings…). A supplementary source: nothing here writes to
-- Google Ads or Shopify, and no event is ever tied to a campaign by guessing.
--
-- api_keys: only a SHA-256 hash of each key is stored, with its first characters to tell
-- keys apart; the key itself is shown once, when it is made. Revoked keys are kept (who,
-- when), never deleted. Admin-only: signed-in users cannot read it (no grant, row level
-- security on, no policy); people manage keys through the API.
--
-- external_events: one row per event, identified by the sending tool and its own id for the
-- record, so the same event sent twice is stored once. The customer reference arrives as
-- the sending tool's id and is kept only as a salted one-way hash. Members read their own
-- organization's events, without the hash or the click id.

create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  -- How the key starts ("adn_Ab12Cd34"), for lists.
  key_prefix text not null check (key_prefix ~ '^adn_[A-Za-z0-9_-]{1,20}$'),
  -- SHA-256 of the whole key, hex.
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null default '{}',
  created_by uuid,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid
);

create index api_keys_organization_idx
  on public.api_keys (organization_id, created_at desc);

revoke all on public.api_keys from anon, authenticated;
grant select, insert, update on public.api_keys to service_role;
alter table public.api_keys enable row level security;

create table public.external_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- The key it arrived with (keys are revoked, not deleted, so this normally stays).
  api_key_id uuid references public.api_keys (id) on delete set null,
  type text not null check (
    type in ('lead', 'sale', 'conversion', 'revenue', 'expense', 'booking', 'customer', 'inventory')
  ),
  source_app text not null check (char_length(source_app) between 1 and 80),
  external_id text not null check (char_length(external_id) between 1 and 200),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  -- Money in micros (1,000,000 = one unit), never negative; needs a currency.
  amount_micros bigint check (amount_micros >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  quantity integer check (quantity >= 0),
  sku text check (char_length(sku) between 1 and 120),
  title text check (char_length(title) between 1 and 200),
  -- SHA-256 (hex) of the sending tool's customer id, salted with the organization. Never
  -- the reference itself.
  customer_hash text check (customer_hash ~ '^[0-9a-f]{64}$'),
  has_customer boolean generated always as (customer_hash is not null) stored,
  -- How firmly the event is tied to advertising, from what was sent and nothing else.
  attribution text not null default 'none' check (
    attribution in ('campaign', 'click_id', 'utm', 'none')
  ),
  -- AdNest's campaign, only when the Google campaign id sent is one of this organization's.
  campaign_id uuid references public.campaigns (id) on delete set null,
  google_campaign_id text check (google_campaign_id ~ '^[0-9]{1,20}$'),
  gclid text check (char_length(gclid) between 1 and 200),
  utm_source text check (char_length(utm_source) between 1 and 200),
  utm_medium text check (char_length(utm_medium) between 1 and 200),
  utm_campaign text check (char_length(utm_campaign) between 1 and 200),
  constraint external_events_amount_needs_currency
    check (amount_micros is null or currency is not null),
  constraint external_events_campaign_needs_attribution
    check (campaign_id is null or attribution = 'campaign'),
  constraint external_events_once unique (organization_id, source_app, external_id)
);

create index external_events_organization_received_idx
  on public.external_events (organization_id, received_at desc);

revoke all on public.external_events from anon, authenticated;
-- Everything but the customer hash, the click id and the key it arrived with.
grant select (
  id, organization_id, type, source_app, external_id, occurred_at, received_at,
  amount_micros, currency, quantity, sku, title, has_customer, attribution, campaign_id,
  google_campaign_id, utm_source, utm_medium, utm_campaign
) on public.external_events to authenticated;
grant select, insert on public.external_events to service_role;

alter table public.external_events enable row level security;

create policy "external_events: members read their own, admins read all"
  on public.external_events
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
