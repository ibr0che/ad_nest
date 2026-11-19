-- Open sign-up: a person who registers themselves gets a brand-new organization.
--
-- Replaces private.handle_new_user() from the previous migration. The trigger
-- itself (on_auth_user_created) is unchanged and keeps pointing at this function.
--
-- How the organization is chosen for a new auth user:
--   1. raw_app_meta_data.organization_id is set (service role only, e.g. the seed
--      script or a future admin invite): the user joins that existing organization.
--   2. Otherwise, raw_user_meta_data.organization_name is set (the sign-up form):
--      a NEW organization with that name is created and the user is placed in it.
--   3. Otherwise: no organization. This is how platform admins are created.
--
-- Security notes:
--   * raw_user_meta_data is chosen by the person signing up, so it is only ever
--     used to NAME a new organization and for the display name. It can never
--     select an existing organization, so nobody can sign themselves into
--     someone else's tenant.
--   * The role is always 'customer'. Admins are promoted afterwards by the seed
--     script or by another admin through the API.

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := nullif(new.raw_app_meta_data ->> 'organization_id', '')::uuid;
  org_name text := nullif(left(trim(new.raw_user_meta_data ->> 'organization_name'), 120), '');
begin
  if org_id is null and org_name is not null then
    insert into public.organizations (name) values (org_name) returning id into org_id;
  end if;

  insert into public.profiles (id, email, full_name, organization_id, role)
  values (
    new.id,
    coalesce(new.email, ''),
    nullif(left(trim(new.raw_user_meta_data ->> 'full_name'), 120), ''),
    org_id,
    'customer'
  );
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;
