-- meta_grants.meta_user_id is the app-scoped Meta user id of whoever signed in to Meta. It
-- is kept only so a data deletion request from Meta (which names the person by that id)
-- finds the connections they made; only the API reads it, with the service role. The table
-- was granted to signed-in users whole, so any member of an organization could read the
-- owner's Meta user id straight from the database. Signed-in users now get every column
-- except that one, the way connections.credentials_encrypted is kept from them.
--
-- A new meta_grants column needs its own column grant from now on.

revoke select on public.meta_grants from authenticated;

grant select (connection_id, organization_id, granted_by, granted_scopes, declined_scopes,
              access_token_expires_at, last_error, last_error_code, last_error_at,
              granted_at, updated_at)
  on public.meta_grants to authenticated;
