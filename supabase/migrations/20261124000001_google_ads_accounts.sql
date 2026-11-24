-- Google Ads accounts are often reached through a manager account. The connection
-- now remembers, for each account the owner can choose, its name and the manager it
-- is reached through, and which manager the chosen account uses.

alter table public.connections
  -- [{ "id": "1234567890", "name": "My shop", "login_id": "9876543210" | null }, ...]
  add column account_options jsonb not null default '[]'::jsonb,
  -- The manager account used to reach external_account_id; null when it is reached directly.
  add column login_account_id text;

-- Connections are readable column by column (never the credentials).
grant select (account_options, login_account_id) on public.connections to authenticated;
