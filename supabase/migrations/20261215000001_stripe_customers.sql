-- Stripe billing: which Stripe customer pays for which organization.
--
-- Stripe's subscription webhooks (apps/api/src/billing/stripeWebhooks.ts) find the
-- organization through this table, then write organization_subscriptions the same way an
-- admin does. A link is made by a completed Checkout Session whose client_reference_id is
-- the organization's id, or by a subscription whose metadata names the organization.
--
-- Written only by the API with the service role. Signed-in users cannot read it: Stripe ids
-- are not needed by the web app.

create table public.stripe_customers (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  stripe_customer_id text not null unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]{1,250}$'),
  -- The subscription that controls the plan; another one for the same organization is
  -- ignored unless it is live and this one is not.
  stripe_subscription_id text unique check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]{1,250}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

revoke all on public.stripe_customers from anon, authenticated;
grant select, insert, update, delete on public.stripe_customers to service_role;

alter table public.stripe_customers enable row level security;
-- No policy for signed-in users: only the API (service role, which bypasses RLS) reads it.
