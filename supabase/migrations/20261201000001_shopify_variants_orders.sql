-- The business side from Shopify: each product's variants (SKU, price, stock, unit cost)
-- and the store's recent orders with their lines. Read-only copies, refreshed by sync.
--
-- No customer data is stored: no names, emails, addresses or phone numbers are asked for
-- or kept, only what was sold, when, and for how much. Shopify still counts orders as
-- protected customer data (level 1), which the app must declare in Shopify's Dev
-- Dashboard; see docs/DEPLOYMENT.md.
--
-- Nothing here changes an existing table.

-- ---------------------------------------------------------------------------
-- product_variants: one row per variant. unit_cost_micros is the store's own "cost per
-- item", null when the merchant has not entered one (contribution is then unknown, never
-- guessed). inventory_quantity is null when the store does not track stock for it.
-- ---------------------------------------------------------------------------
create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  external_id text not null check (length(external_id) > 0),
  title text not null,
  sku text,
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  price_micros bigint check (price_micros is null or price_micros >= 0),
  unit_cost_micros bigint check (unit_cost_micros is null or unit_cost_micros >= 0),
  inventory_tracked boolean,
  inventory_quantity integer,
  source_updated_at timestamptz,
  synced_at timestamptz not null,
  unique (organization_id, external_id)
);

create index product_variants_product_id_idx on public.product_variants (product_id);
create index product_variants_organization_id_sku_idx on public.product_variants (organization_id, sku);

revoke all on public.product_variants from anon, authenticated;
grant select on public.product_variants to authenticated;
grant select, insert, update, delete on public.product_variants to service_role;

alter table public.product_variants enable row level security;

create policy "product_variants: members read their own, admins read all"
  on public.product_variants
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

-- ---------------------------------------------------------------------------
-- orders: one row per store order. Amounts in micros of the shop's currency.
-- total_micros is before returns; refunded_micros is what was refunded since.
-- ---------------------------------------------------------------------------
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source text not null check (source ~ '^[a-z_]{1,40}$'),
  external_id text not null check (length(external_id) > 0),
  -- The order's number as the store shows it, e.g. #1001.
  name text not null,
  placed_at timestamptz not null,
  source_updated_at timestamptz not null,
  cancelled_at timestamptz,
  -- Test orders (Shopify's Bogus Gateway, or a payment provider in test mode).
  test boolean not null default false,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  financial_status text,
  subtotal_micros bigint,
  total_micros bigint not null,
  refunded_micros bigint not null default 0,
  -- false when the order had more lines than one read returns; its lines are partial.
  lines_complete boolean not null default true,
  synced_at timestamptz not null,
  unique (organization_id, source, external_id)
);

create index orders_organization_id_placed_at_idx on public.orders (organization_id, placed_at desc);

revoke all on public.orders from anon, authenticated;
grant select on public.orders to authenticated;
grant select, insert, update, delete on public.orders to service_role;

alter table public.orders enable row level security;

create policy "orders: members read their own, admins read all"
  on public.orders
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

-- ---------------------------------------------------------------------------
-- order_lines: what each order sold. variant_external_id has no foreign key: the variant
-- may have been deleted from the store since. quantity includes refunded and removed
-- units; current_quantity excludes them.
-- ---------------------------------------------------------------------------
create table public.order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  external_id text not null,
  variant_external_id text,
  sku text,
  quantity integer not null check (quantity >= 0),
  current_quantity integer not null check (current_quantity >= 0),
  unit_price_micros bigint,
  discounted_total_micros bigint,
  unique (order_id, external_id)
);

create index order_lines_organization_id_variant_idx
  on public.order_lines (organization_id, variant_external_id);

revoke all on public.order_lines from anon, authenticated;
grant select on public.order_lines to authenticated;
grant select, insert, update, delete on public.order_lines to service_role;

alter table public.order_lines enable row level security;

create policy "order_lines: members read their own, admins read all"
  on public.order_lines
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
