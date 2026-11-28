-- Campaign plans: a proposed Google Ads campaign that AdNest builds for an owner to review.
-- Code decides the money, bidding, targeting and checks; the AI writes the words, which code
-- also checks. Stored as structured JSON checked in code. Nothing here is sent to Google Ads:
-- creating a campaign from a plan is a later step, behind approval, and creates it paused.

create table public.campaign_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- What the owner asked for; typed by a person, so data only in prompts.
  brief text not null check (char_length(brief) between 1 and 1000),
  product_id uuid references public.products (id) on delete set null,
  plan jsonb not null check (jsonb_typeof(plan) = 'object'),
  checks jsonb not null check (jsonb_typeof(checks) = 'object'),
  status text not null default 'draft' check (status in ('draft', 'discarded')),
  model text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  discarded_at timestamptz,
  constraint campaign_plans_discarded_when_discarded
    check ((status = 'discarded') = (discarded_at is not null))
);

create index campaign_plans_organization_id_created_at_idx
  on public.campaign_plans (organization_id, created_at desc);

revoke all on public.campaign_plans from anon, authenticated;
grant select on public.campaign_plans to authenticated;
grant select, insert, update on public.campaign_plans to service_role;

alter table public.campaign_plans enable row level security;

create policy "campaign_plans: members read their own, admins read all"
  on public.campaign_plans
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
