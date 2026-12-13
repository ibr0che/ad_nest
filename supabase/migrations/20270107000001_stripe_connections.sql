-- An organization's own Stripe account can be connected (provider 'stripe'), read only, for
-- its revenue figures. This is the customer's Stripe account; it has nothing to do with
-- AdNest's own billing (removed in 20270103000001).
--
-- The `connections` row holds the connection: external_account_id is the Stripe account
-- (acct_...), credentials_encrypted the tokens, encrypted by the API. No token is stored
-- anywhere else.
--
-- stripe_transactions: one row per Stripe balance transaction, Stripe's own ledger of every
-- payment, refund, dispute and fee. Stripe never changes a transaction's amounts, so copying
-- one again changes nothing.
-- stripe_subscriptions: the account's current subscriptions: status and start only.
--
-- No names, emails, addresses, phone numbers, card details or Stripe descriptions are stored.
-- A payment keeps Stripe's customer id, only to count customers.
--
-- Amounts are integers in the smallest unit of their own currency (cents for USD, yen for
-- JPY), as Stripe gives them, NOT micros like the rest of AdNest: hence `_minor`. Amounts in
-- different currencies are never added together.
--
-- Only the API reads these tables (like `jobs`): signed-in users get no grant. Everything
-- goes with the connection, and so with the organization.

-- The checks were written inline on their columns, so Postgres named them
-- <table>_<column>_check.
alter table public.connections drop constraint if exists connections_provider_check;
alter table public.connections
  add constraint connections_provider_check
  check (provider in ('google_ads', 'shopify', 'tiktok_ads', 'meta_ads', 'stripe'));

alter table public.sync_runs drop constraint if exists sync_runs_provider_check;
alter table public.sync_runs
  add constraint sync_runs_provider_check
  check (provider in ('google_ads', 'shopify', 'stripe'));

alter table public.jobs drop constraint if exists jobs_kind_check;
alter table public.jobs
  add constraint jobs_kind_check
  check (kind in ('google_ads.sync', 'shopify.sync', 'stripe.sync'));

create table public.stripe_transactions (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  connection_id uuid not null references public.connections (id) on delete cascade,
  transaction_id text not null check (transaction_id ~ '^txn_[A-Za-z0-9_]{1,250}$'),
  -- Stripe's reporting_category as it is (charge, refund, dispute, fee, payout...). A list
  -- here would make a sync fail the day Stripe adds one; stripe_revenue decides which count.
  category text not null check (category ~ '^[a-z_]{1,60}$'),
  -- The currency the account is paid in, not always the one the customer paid in.
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- Signed: money in is positive; refunds and fees taken on their own are negative.
  amount_minor bigint not null,
  -- What was kept from this transaction. Net is amount_minor - fee_minor.
  fee_minor bigint not null default 0,
  -- Set when the payment paid a subscription's invoice.
  subscription_id text check (subscription_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  -- Never an email: some old accounts chose their own customer ids.
  customer_id text check (customer_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  occurred_at timestamptz not null,
  synced_at timestamptz not null,
  primary key (organization_id, transaction_id)
);

create index stripe_transactions_organization_id_occurred_at_idx
  on public.stripe_transactions (organization_id, occurred_at);
-- Disconnecting deletes by connection.
create index stripe_transactions_connection_id_idx
  on public.stripe_transactions (connection_id);

revoke all on public.stripe_transactions from anon, authenticated;
grant select, insert, update, delete on public.stripe_transactions to service_role;
alter table public.stripe_transactions enable row level security;

create table public.stripe_subscriptions (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  connection_id uuid not null references public.connections (id) on delete cascade,
  subscription_id text not null check (subscription_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  -- Stripe's own word: active, trialing, past_due...
  status text not null check (status ~ '^[a-z_]{1,40}$'),
  started_at timestamptz not null,
  synced_at timestamptz not null,
  primary key (organization_id, subscription_id)
);

revoke all on public.stripe_subscriptions from anon, authenticated;
grant select, insert, update, delete on public.stripe_subscriptions to service_role;
alter table public.stripe_subscriptions enable row level security;

-- One organization's Stripe figures from p_from up to (not including) p_to: one row per UTC
-- day and currency, and one row per currency for the whole period (day is null). A day with
-- no row had no activity. refunds, disputes and fees are positive amounts taken away:
-- net = gross - refunds - disputes - fees. Payouts, transfers and other movements that are
-- neither sales nor costs are left out. fees are the fee on each transaction plus what Stripe
-- charged on its own. subscription is the part of gross that paid for subscriptions, before
-- refunds.
create function public.stripe_revenue(
  p_organization_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  day date,
  currency text,
  payments bigint,
  customers bigint,
  gross_minor bigint,
  refunds_minor bigint,
  disputes_minor bigint,
  fees_minor bigint,
  net_minor bigint,
  subscription_minor bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select f.day, f.currency, f.payments, f.customers, f.gross, f.refunds, f.disputes, f.fees,
         f.gross - f.refunds - f.disputes - f.fees, f.subscription
    from (
      select t.day,
             t.currency,
             count(*) filter (where t.category = 'charge') as payments,
             count(distinct t.customer_id) filter (where t.category = 'charge') as customers,
             coalesce(sum(t.amount_minor) filter (
               where t.category in ('charge', 'partial_capture_reversal')), 0)::bigint as gross,
             coalesce(-sum(t.amount_minor) filter (
               where t.category in ('refund', 'refund_failure', 'charge_failure')), 0)::bigint
               as refunds,
             coalesce(-sum(t.amount_minor) filter (
               where t.category in ('dispute', 'dispute_reversal')), 0)::bigint as disputes,
             (sum(t.fee_minor) - coalesce(sum(t.amount_minor) filter (
               where t.category in ('fee', 'network_cost', 'tax')), 0))::bigint as fees,
             coalesce(sum(t.amount_minor) filter (
               where t.category = 'charge' and t.subscription_id is not null), 0)::bigint
               as subscription
        from (
          select (s.occurred_at at time zone 'UTC')::date as day, s.currency, s.category,
                 s.amount_minor, s.fee_minor, s.subscription_id, s.customer_id
            from public.stripe_transactions as s
           where s.organization_id = p_organization_id
             and s.occurred_at >= p_from
             and s.occurred_at < p_to
             and s.category in ('charge', 'partial_capture_reversal', 'refund', 'refund_failure',
                                'charge_failure', 'dispute', 'dispute_reversal', 'fee',
                                'network_cost', 'tax')
        ) as t
       group by grouping sets ((t.day, t.currency), (t.currency))
    ) as f
   order by f.day nulls first, f.currency;
$$;

revoke all on function public.stripe_revenue(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.stripe_revenue(uuid, timestamptz, timestamptz) to service_role;
