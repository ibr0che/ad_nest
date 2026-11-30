-- Shopify store log: every store address an organization has connected, kept after the
-- store is disconnected, for admins.
--
-- One row per organization and store: when it was first and last connected, how many times,
-- by whom last, and when it was last disconnected (null while connected). Written only by
-- the API with the service role after Shopify has confirmed the store (a typed address that
-- never completed connecting is not recorded). Rows go with their organization, and a
-- store's rows are deleted by Shopify's shop/redact webhook unless the organization has
-- connected it again.
--
-- Admin-only: signed-in users cannot read it (admins see it through the API).

create table public.shopify_store_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  shop text not null
    check (char_length(shop) <= 255 and shop ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'),
  first_connected_at timestamptz not null default now(),
  last_connected_at timestamptz not null default now(),
  times_connected integer not null default 1 check (times_connected >= 1),
  last_connected_by uuid,
  disconnected_at timestamptz,
  unique (organization_id, shop)
);

create index shopify_store_log_last_connected_at_idx
  on public.shopify_store_log (last_connected_at desc);
create index shopify_store_log_shop_idx on public.shopify_store_log (shop);

revoke all on public.shopify_store_log from anon, authenticated;
grant select, insert, update, delete on public.shopify_store_log to service_role;
alter table public.shopify_store_log enable row level security;

-- The stores connected before this log existed.
insert into public.shopify_store_log
  (organization_id, shop, first_connected_at, last_connected_at, last_connected_by)
select organization_id, lower(external_account_id), connected_at, connected_at, connected_by
  from public.connections
  where provider = 'shopify'
    and external_account_id is not null
    and lower(external_account_id) ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'
on conflict (organization_id, shop) do nothing;
