-- Zapier connects with OAuth 2.0 (authorization code, with refresh tokens) instead of API
-- keys. AdNest is the authorization server for one client, Zapier, set by the API's
-- environment. API keys go away entirely (they were never deployed).
--
-- oauth_grants: one row per connection an owner allowed, made when Zapier exchanges the
-- code (a code that is never exchanged leaves no connection). Ended connections are kept
-- (who, when), never deleted.
-- oauth_authorization_codes: the one-time codes, stored only as SHA-256 hashes. A code is
-- taken exactly once by one statement:
--   update … set used_at = …, grant_id = … where code_hash = … and used_at is null
--   and expires_at > … returning …
-- grant_id is the connection the code made, so a second use of the code can end it. It has
-- no foreign key on purpose: it is written in that same statement, just before the
-- connection's own row.
-- oauth_tokens: access and refresh tokens, stored only as SHA-256 hashes. A refresh token
-- that was used gets superseded_at (set once, by `… where superseded_at is null`); it keeps
-- working for a short grace time after that, and using it later ends the connection.
--
-- All three are admin-only like api_keys was: signed-in users cannot read them (no grant,
-- row level security on, no policy); the API reads and writes them with the service role.

create table public.oauth_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  client_id text not null check (char_length(client_id) between 1 and 200),
  -- The owner who allowed it.
  authorized_by uuid,
  scopes text[] not null default '{}',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  -- Null when the connection was ended by Zapier or by AdNest itself (a token used twice).
  revoked_by uuid
);

create index oauth_grants_organization_idx
  on public.oauth_grants (organization_id, created_at desc);

revoke all on public.oauth_grants from anon, authenticated;
grant select, insert, update on public.oauth_grants to service_role;
alter table public.oauth_grants enable row level security;

create table public.oauth_authorization_codes (
  id uuid primary key default gen_random_uuid(),
  -- SHA-256 of the code, hex.
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- The owner who allowed it.
  user_id uuid not null,
  client_id text not null check (char_length(client_id) between 1 and 200),
  redirect_uri text not null check (char_length(redirect_uri) between 1 and 2000),
  scopes text[] not null default '{}',
  -- PKCE (S256), when the client sent one.
  code_challenge text check (char_length(code_challenge) between 43 and 128),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  -- The connection this code made (see the note at the top).
  grant_id uuid,
  constraint oauth_authorization_codes_used_with_grant
    check ((used_at is null) = (grant_id is null))
);

create index oauth_authorization_codes_expires_idx
  on public.oauth_authorization_codes (expires_at);

revoke all on public.oauth_authorization_codes from anon, authenticated;
grant select, insert, update, delete on public.oauth_authorization_codes to service_role;
alter table public.oauth_authorization_codes enable row level security;

create table public.oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null references public.oauth_grants (id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  -- SHA-256 of the whole token, hex.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  -- Access tokens always expire; refresh tokens do not.
  expires_at timestamptz,
  -- Refresh tokens: when it was used to get the next one.
  superseded_at timestamptz,
  constraint oauth_tokens_access_expires check (kind <> 'access' or expires_at is not null),
  constraint oauth_tokens_only_refresh_superseded
    check (kind = 'refresh' or superseded_at is null)
);

create index oauth_tokens_grant_idx on public.oauth_tokens (grant_id);

revoke all on public.oauth_tokens from anon, authenticated;
grant select, insert, update, delete on public.oauth_tokens to service_role;
alter table public.oauth_tokens enable row level security;

-- Events now name the connection they arrived with, not a key. Like the key before it, the
-- column is not in what signed-in users may read (their grant lists columns by name).
alter table public.external_events
  add column oauth_grant_id uuid references public.oauth_grants (id) on delete set null;
alter table public.external_events drop column if exists api_key_id;

drop table if exists public.api_keys;
