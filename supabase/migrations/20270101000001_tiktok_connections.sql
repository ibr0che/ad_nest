-- TikTok ad accounts can be linked to an organization (provider 'tiktok_ads'), like Google
-- Ads and Shopify: one connection per organization, its access token encrypted by the API in
-- credentials_encrypted. Nothing is read from TikTok yet, so no other table changes: no sync
-- jobs or sync runs exist for this provider.
--
-- The check was written inline on the column, so Postgres named it connections_provider_check.

alter table public.connections drop constraint if exists connections_provider_check;
alter table public.connections
  add constraint connections_provider_check
  check (provider in ('google_ads', 'shopify', 'tiktok_ads'));
