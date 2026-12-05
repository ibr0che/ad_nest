-- Meta (Facebook / Instagram) ad accounts can be connected to an organization (provider
-- 'meta_ads'), read only. One connection per organization, like the other providers; the
-- `connections` row already holds most of what is kept:
--   organization_id                    the organization (owners connect)
--   connected_by                       the AdNest user who signed in to Meta
--   external_account_id, account_name  the chosen ad account (digits; requests use act_<id>)
--   account_options, pending_account_ids  every ad account the sign-in reached
--   credentials_encrypted              the long-lived Meta access token, encrypted by the API
--                                      (signed-in users cannot select this column)
--   status                             connected, or error once Meta refused the token
--   last_synced_at                     the last time campaigns or figures were read from Meta
--
-- meta_grants keeps the rest, one row per Meta connection: which permissions were granted
-- or declined, when the token runs out (about 60 days after connecting), and the last thing
-- Meta's API refused, and the app-scoped Meta user id of whoever signed in (so a data
-- deletion request from Meta, which names only that id, finds the connections it made).
-- Nothing in it is a secret. It goes with the connection.
--
-- meta_data_deletion_requests records each data deletion request Meta sends (when a person
-- removes AdNest in Facebook and asks for their data to be deleted): a random confirmation
-- code, when it arrived and was done, and how many connections were deleted. It holds no
-- Meta user id or organization, so nothing about the person is kept. Admin-only (no grant);
-- the public status page reads it through the API by its code.
--
-- Written after 20270101000001_tiktok_connections.sql, which must be applied first (it
-- adds 'tiktok_ads' to the same check).

alter table public.connections drop constraint if exists connections_provider_check;
alter table public.connections
  add constraint connections_provider_check
  check (provider in ('google_ads', 'shopify', 'tiktok_ads', 'meta_ads'));

create table public.meta_grants (
  connection_id uuid primary key references public.connections (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- The AdNest user who signed in to Meta.
  granted_by uuid,
  -- The app-scoped Meta user id of the person who signed in (GET /me).
  meta_user_id text check (meta_user_id ~ '^[0-9]{1,32}$'),
  granted_scopes text[] not null default '{}',
  declined_scopes text[] not null default '{}',
  -- Null: Meta gave no expiry.
  access_token_expires_at timestamptz,
  -- Written for the customer by the API; Meta's own error code beside it.
  last_error text check (char_length(last_error) <= 500),
  last_error_code integer,
  last_error_at timestamptz,
  granted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index meta_grants_organization_id_idx on public.meta_grants (organization_id);
create index meta_grants_meta_user_id_idx on public.meta_grants (meta_user_id);

revoke all on public.meta_grants from anon, authenticated;
grant select on public.meta_grants to authenticated;
grant select, insert, update, delete on public.meta_grants to service_role;

alter table public.meta_grants enable row level security;

create policy "meta_grants: members read their own, admins read all"
  on public.meta_grants for select to authenticated
  using (
    organization_id = (select private.current_organization_id()) or (select private.is_admin())
  );

create table public.meta_data_deletion_requests (
  confirmation_code text primary key check (confirmation_code ~ '^[A-Z0-9]{8,64}$'),
  status text not null check (status in ('completed')),
  connections_deleted integer not null default 0 check (connections_deleted >= 0),
  requested_at timestamptz not null default now(),
  completed_at timestamptz
);

revoke all on public.meta_data_deletion_requests from anon, authenticated;
grant select, insert, update, delete on public.meta_data_deletion_requests to service_role;

alter table public.meta_data_deletion_requests enable row level security;
