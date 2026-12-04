-- What AdNest keeps about a linked TikTok grant, beside the `connections` row (provider
-- 'tiktok_ads'), which already holds the organization, the connection's status, who linked
-- it and the tokens. The access token, and a refresh token if TikTok ever sends one, stay
-- where every connection's credentials are: encrypted by the API in
-- connections.credentials_encrypted, which signed-in users cannot select. Nothing in these
-- two tables is a secret.
--
-- tiktok_grants: one row per TikTok connection. What the owner approved (TikTok's permission
-- scope ids), when the tokens run out (null: they do not, which is what TikTok documents for
-- its long-term token), and the last thing TikTok's API refused for the grant as a whole.
--
-- tiktok_ad_accounts: one row per TikTok advertiser id the grant reaches, with the AdNest
-- user who linked it, its own status, its last successful sync and its last API error.
--
-- Both go with the connection (and so with the organization).

create table public.tiktok_grants (
  connection_id uuid primary key references public.connections (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- The AdNest user who approved at TikTok.
  granted_by uuid,
  -- TikTok's scope ids. Text: some are larger than a JavaScript number holds exactly.
  scopes text[] not null default '{}',
  access_token_expires_at timestamptz,
  has_refresh_token boolean not null default false,
  refresh_token_expires_at timestamptz,
  -- Written for the customer by the API; TikTok's own return code beside it.
  last_error text check (char_length(last_error) <= 500),
  last_error_code integer,
  last_error_at timestamptz,
  granted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index tiktok_grants_organization_id_idx on public.tiktok_grants (organization_id);

create table public.tiktok_ad_accounts (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.connections (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  advertiser_id text not null check (advertiser_id ~ '^[0-9]{1,30}$'),
  -- The AdNest user who linked it.
  connected_by uuid,
  status text not null default 'connected' check (status in ('connected', 'error')),
  -- The last sync that finished without an error; null if never.
  last_synced_at timestamptz,
  last_error text check (char_length(last_error) <= 500),
  last_error_code integer,
  last_error_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (connection_id, advertiser_id)
);

create index tiktok_ad_accounts_organization_id_idx
  on public.tiktok_ad_accounts (organization_id);

revoke all on public.tiktok_grants from anon, authenticated;
grant select on public.tiktok_grants to authenticated;
grant select, insert, update, delete on public.tiktok_grants to service_role;

revoke all on public.tiktok_ad_accounts from anon, authenticated;
grant select on public.tiktok_ad_accounts to authenticated;
grant select, insert, update, delete on public.tiktok_ad_accounts to service_role;

alter table public.tiktok_grants enable row level security;
alter table public.tiktok_ad_accounts enable row level security;

create policy "tiktok_grants: members read their own, admins read all"
  on public.tiktok_grants for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create policy "tiktok_ad_accounts: members read their own, admins read all"
  on public.tiktok_ad_accounts for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );
