-- Online billing is removed: AdNest no longer takes payment through an outside payment
-- provider. An organization's plan is set by an admin (organization_subscriptions), and
-- every change is still recorded in subscription_changes.
--
-- Dropped: the payment customer links, the payment webhook events, and the column that
-- pointed a plan change at such an event. None of them was ever filled on the live project
-- (online billing was never switched on).
--
-- Apply this after the API without online billing is deployed: the older API still reads
-- these tables on the plan page and the admin billing page.

drop table if exists public.stripe_customers;

drop table if exists public.billing_events;

alter table public.subscription_changes drop column if exists billing_event_id;

-- Plan changes now come from an admin only. Rows are kept as they are; only new rows are
-- held to it.
alter table public.subscription_changes
  drop constraint if exists subscription_changes_source_check;
alter table public.subscription_changes
  add constraint subscription_changes_source_check check (source = 'admin') not valid;
