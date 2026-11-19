-- Create a profiles row whenever a new auth user is created.
--
-- Security notes:
--   * The role is always 'customer'. Admins are promoted afterwards by the seed
--     script or by another admin through the API.
--   * The organization comes ONLY from raw_app_meta_data, which can only be set
--     with the service role. raw_user_meta_data is user-editable and is used for
--     nothing but the display name.
--   * A user created with no organization gets a profile with no organization,
--     and therefore no access to any organization's data.

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, organization_id, role)
  values (
    new.id,
    coalesce(new.email, ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(new.raw_app_meta_data ->> 'organization_id', '')::uuid,
    'customer'
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Keep profiles.email in step when a user changes their email address.
create or replace function private.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = coalesce(new.email, '') where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_updated
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function private.handle_user_email_change();

revoke all on function private.handle_new_user() from public, anon, authenticated;
revoke all on function private.handle_user_email_change() from public, anon, authenticated;
