-- Ad drafts: responsive search ads written by the AI for an owner to review, each built
-- on one concept from AdNest's concept library (apps/api/src/ai/adConcepts.ts) and checked
-- in code against Google's limits and AdNest's own rules before it is stored.
--
-- Drafts are never sent to Google Ads from here: putting one live will be its own
-- approved change, later. An owner can discard a draft; nothing is ever deleted by a
-- person, so the history of what the AI wrote stays.

create table public.ad_drafts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  -- Google's ad group id (digits) and its name when the draft was written.
  ad_group_id text check (ad_group_id is null or ad_group_id ~ '^[0-9]{1,20}$'),
  ad_group_name text,
  product_id uuid references public.products (id) on delete set null,
  concept text not null check (concept ~ '^[a-z_]{1,40}$'),
  headlines text[] not null check (cardinality(headlines) between 3 and 15),
  descriptions text[] not null check (cardinality(descriptions) between 2 and 4),
  path1 text check (path1 is null or char_length(path1) <= 15),
  path2 text check (path2 is null or (path1 is not null and char_length(path2) <= 15)),
  final_url text not null check (final_url ~ '^https?://' and char_length(final_url) <= 2048),
  status text not null default 'draft' check (status in ('draft', 'discarded')),
  model text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  discarded_at timestamptz,
  constraint ad_drafts_discarded_when_discarded
    check ((status = 'discarded') = (discarded_at is not null))
);

create index ad_drafts_organization_id_created_at_idx
  on public.ad_drafts (organization_id, created_at desc);
create index ad_drafts_campaign_id_created_at_idx
  on public.ad_drafts (campaign_id, created_at desc);

revoke all on public.ad_drafts from anon, authenticated;
grant select on public.ad_drafts to authenticated;
grant select, insert, update on public.ad_drafts to service_role;

alter table public.ad_drafts enable row level security;

create policy "ad_drafts: members read their own, admins read all"
  on public.ad_drafts
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
