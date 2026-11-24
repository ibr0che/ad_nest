-- Products copied from a connected store (Shopify), and when a connection last synced.

-- ---------------------------------------------------------------------------
-- products: AdNest's own copy of a store's catalogue. (source, external_id)
-- identifies a product in the store, so syncing again updates the row.
-- ---------------------------------------------------------------------------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source text not null check (source ~ '^[a-z_]{1,40}$'),
  external_id text not null check (length(external_id) > 0),
  title text not null,
  -- As the store reports it (active, draft, archived, unlisted, ...).
  status text not null,
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  -- Lowest variant price in micros (1,000,000 = one unit of currency).
  price_micros bigint check (price_micros is null or price_micros >= 0),
  total_inventory integer,
  source_updated_at timestamptz,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (organization_id, source, external_id)
);

create index products_organization_id_title_idx on public.products (organization_id, title);

-- Same model as the other tables: signed-in users only read their own
-- organization's rows, anonymous users get nothing, writes go through the API.
revoke all on public.products from anon, authenticated;
grant select on public.products to authenticated;
grant select, insert, update, delete on public.products to service_role;

alter table public.products enable row level security;

create policy "products: members read their own, admins read all"
  on public.products
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

-- ---------------------------------------------------------------------------
-- connections.last_synced_at: when data was last copied from the linked account.
-- Connections are readable column by column (never the credentials), so the
-- new column needs its own grant.
-- ---------------------------------------------------------------------------
alter table public.connections add column last_synced_at timestamptz;
grant select (last_synced_at) on public.connections to authenticated;
