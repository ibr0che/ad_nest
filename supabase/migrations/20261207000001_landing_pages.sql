-- Landing-page variants: alternative product pages the AI writes as structured text and
-- AdNest renders itself, for an owner to preview inside AdNest. Nothing here is ever
-- published to a store: publishing would need new store permissions and the owner's
-- explicit permission, and is not built.
--
-- products gains the product's plain-text description and its address on the online store
-- (null when it is not published there), both from Shopify with the read_products scope.

alter table public.products
  add column if not exists description text,
  add column if not exists online_store_url text;

create table public.landing_page_drafts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  concept text not null check (concept ~ '^[a-z_]{1,40}$'),
  -- { headline, subheadline, bullets[], sections[{ title, body }], cta }: checked in code.
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  -- Where the page's button leads: the product's own page in the store.
  target_url text not null check (target_url ~ '^https?://' and char_length(target_url) <= 2048),
  status text not null default 'draft' check (status in ('draft', 'discarded')),
  model text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  discarded_at timestamptz,
  constraint landing_page_drafts_discarded_when_discarded
    check ((status = 'discarded') = (discarded_at is not null))
);

create index landing_page_drafts_organization_id_created_at_idx
  on public.landing_page_drafts (organization_id, created_at desc);

revoke all on public.landing_page_drafts from anon, authenticated;
grant select on public.landing_page_drafts to authenticated;
grant select, insert, update on public.landing_page_drafts to service_role;

alter table public.landing_page_drafts enable row level security;

create policy "landing_page_drafts: members read their own, admins read all"
  on public.landing_page_drafts
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
