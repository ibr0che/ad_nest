-- Owner role inside an organization.
--
-- This is separate from profiles.role (customer / admin), which is the platform
-- role. org_role says what a customer may do inside their own organization:
--   owner  - can invite people and change who is an owner
--   member - can use the organization but not manage its people
-- It has no meaning for users with no organization (platform admins).

create type public.org_role as enum ('owner', 'member');

alter table public.profiles
  add column org_role public.org_role not null default 'member';

-- Existing organizations: the earliest user in each one becomes its owner.
update public.profiles p
   set org_role = 'owner'
  from (
    select distinct on (organization_id) id
      from public.profiles
     where organization_id is not null
     order by organization_id, created_at, id
  ) first_member
 where p.id = first_member.id;

create index profiles_organization_owner_idx
  on public.profiles (organization_id)
  where org_role = 'owner';

-- ---------------------------------------------------------------------------
-- Sign-up trigger: whoever creates an organization by signing up owns it.
-- Everyone else starts as a member; the API decides later promotions.
-- Like the platform role, org_role is never read from user-supplied metadata.
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  org_id uuid := nullif(new.raw_app_meta_data ->> 'organization_id', '')::uuid;
  org_name text := nullif(left(trim(new.raw_user_meta_data ->> 'organization_name'), 120), '');
  new_org_role public.org_role := 'member';
begin
  if org_id is null and org_name is not null then
    insert into public.organizations (name) values (org_name) returning id into org_id;
    new_org_role := 'owner';
  end if;

  insert into public.profiles (id, email, full_name, organization_id, role, org_role)
  values (
    new.id,
    coalesce(new.email, ''),
    nullif(left(trim(new.raw_user_meta_data ->> 'full_name'), 120), ''),
    org_id,
    'customer',
    new_org_role
  );
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;
