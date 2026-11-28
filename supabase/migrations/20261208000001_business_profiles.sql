-- Business profiles: what an owner tells AdNest about their business (type, goal, what they
-- sell, where they serve, monthly ad budget, order value and margin when no store shows them),
-- so the AI can advise on what matters to that business. One row per organization, written
-- only through the API by owners (audited); members read it.
--
-- Free text here was typed by people and is treated as untrusted data in AI prompts.

create table public.business_profiles (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  business_type text
    check (business_type in ('online_store', 'local_service', 'lead_generation', 'other')),
  industry text check (char_length(industry) between 1 and 80),
  website text check (website ~ '^https?://' and char_length(website) <= 2048),
  offering text check (char_length(offering) between 1 and 1000),
  target_customer text check (char_length(target_customer) between 1 and 1000),
  primary_goal text
    check (primary_goal in ('online_sales', 'leads', 'phone_calls', 'store_visits', 'brand_awareness')),
  conversion_definition text check (char_length(conversion_definition) between 1 and 1000),
  locations_served text[] not null default '{}'
    check (cardinality(locations_served) <= 20),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  monthly_ad_budget_micros bigint
    check (monthly_ad_budget_micros > 0 and monthly_ad_budget_micros <= 100000000000000),
  average_order_value_micros bigint
    check (average_order_value_micros > 0 and average_order_value_micros <= 100000000000000),
  gross_margin_pct integer check (gross_margin_pct between 0 and 100),
  customer_lifetime_value_micros bigint
    check (customer_lifetime_value_micros > 0 and customer_lifetime_value_micros <= 100000000000000),
  seasonality text check (char_length(seasonality) between 1 and 1000),
  competitors text[] not null default '{}' check (cardinality(competitors) <= 10),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

revoke all on public.business_profiles from anon, authenticated;
grant select on public.business_profiles to authenticated;
grant select, insert, update on public.business_profiles to service_role;

alter table public.business_profiles enable row level security;

create policy "business_profiles: members read their own, admins read all"
  on public.business_profiles
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
