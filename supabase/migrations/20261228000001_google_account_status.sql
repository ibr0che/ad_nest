-- What Google Ads says about the account itself, copied by the sync: whether the account may
-- show ads at all (ENABLED, SUSPENDED, CANCELED, CLOSED) and, for accounts that have one, the
-- running account budget's limit and what has been served against it. AdNest warns the
-- organization when the account is stopped or the budget is running out. Google reports no
-- prepaid balance, so none is stored.
--
-- One row per Google Ads connection; it goes with the connection.

create table public.google_account_status (
  connection_id uuid primary key references public.connections (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Google's enum name as sent; null when it could not be read.
  account_status text check (account_status ~ '^[A-Z_]{1,60}$'),
  -- Null: no account budget, or one without a limit.
  budget_limit_micros bigint check (budget_limit_micros >= 0),
  budget_served_micros bigint check (budget_served_micros >= 0),
  synced_at timestamptz not null
);

create index google_account_status_organization_id_idx
  on public.google_account_status (organization_id);

revoke all on public.google_account_status from anon, authenticated;
grant select on public.google_account_status to authenticated;
grant select, insert, update, delete on public.google_account_status to service_role;

alter table public.google_account_status enable row level security;

create policy "google_account_status: members read their own, admins read all"
  on public.google_account_status for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );
