-- A Google sign-in can reach several Google Ads accounts. The connection keeps the
-- ids it can reach, and external_account_id holds the one the organization chose.

alter table public.connections
  add column pending_account_ids text[] not null default '{}';

-- Signed-in users read connections column by column (never the credentials),
-- so the new column needs its own grant.
grant select (pending_account_ids) on public.connections to authenticated;
