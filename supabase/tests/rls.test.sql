-- Database rule tests (pgTAP): the sign-up trigger, Row Level Security and the
-- append-only audit log. Everything runs in one transaction and is rolled back,
-- so no data is left behind.
--
--   pnpm test:db              against a local database (needs Docker)
--   pnpm test:db --remote     against the linked Supabase project

begin;

create extension if not exists pgtap with schema extensions;

select * from no_plan();

-- ---------------------------------------------------------------------------
-- Fixtures. Inserting into auth.users fires the sign-up trigger.
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name) values
  ('11111111-1111-4111-8111-111111111111', 'Org A'),
  ('22222222-2222-4222-8222-222222222222', 'Org B');

insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  -- Placed in an existing organization by the service role (seed or invite).
  ('aaaaaaaa-0000-4000-8000-000000000001', 'a1@example.com',
   '{"organization_id": "11111111-1111-4111-8111-111111111111"}', '{"full_name": "A One"}'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'a2@example.com',
   '{"organization_id": "11111111-1111-4111-8111-111111111111"}', '{}'),
  ('bbbbbbbb-0000-4000-8000-000000000001', 'b1@example.com',
   '{"organization_id": "22222222-2222-4222-8222-222222222222"}', '{}'),
  -- No organization at all: this is how an admin starts out.
  ('cccccccc-0000-4000-8000-000000000001', 'admin@example.com', '{}', '{}'),
  -- Self sign-up through the form.
  ('dddddddd-0000-4000-8000-000000000001', 'founder@example.com', '{}',
   '{"full_name": "Founder", "organization_name": "  New Co  "}'),
  -- Self sign-up that tries to grant itself a role and someone else's organization.
  ('eeeeeeee-0000-4000-8000-000000000001', 'attacker@example.com', '{}',
   '{"organization_name": "Evil Co", "role": "admin",
     "organization_id": "11111111-1111-4111-8111-111111111111"}');

update public.profiles set role = 'admin' where id = 'cccccccc-0000-4000-8000-000000000001';

insert into public.audit_log (organization_id, actor_id, action, target_type) values
  ('11111111-1111-4111-8111-111111111111', 'cccccccc-0000-4000-8000-000000000001',
   'user.invited', 'user'),
  ('22222222-2222-4222-8222-222222222222', 'cccccccc-0000-4000-8000-000000000001',
   'user.invited', 'user'),
  (null, 'cccccccc-0000-4000-8000-000000000001', 'user.role_changed', 'user');

insert into public.budget_settings (organization_id, monthly_budget_micros, alert_thresholds) values
  ('11111111-1111-4111-8111-111111111111', 1000000000, '{50,90}'),
  ('22222222-2222-4222-8222-222222222222', 2000000000, '{}');

insert into public.campaigns (id, organization_id, source, external_id, name) values
  ('aaaa1111-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'sample', 'a-1', 'Campaign A'),
  ('bbbb2222-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'sample', 'b-1', 'Campaign B');

insert into public.approval_requests
  (organization_id, campaign_id, campaign_name, kind, proposed, previous) values
  ('11111111-1111-4111-8111-111111111111', 'aaaa1111-0000-4000-8000-000000000001', 'Campaign A', 'campaign.set_status',
   '{"status": "paused"}',
   '{"status": "enabled", "currency": "USD", "daily_budget_micros": null}'),
  ('22222222-2222-4222-8222-222222222222', 'bbbb2222-0000-4000-8000-000000000001', 'Campaign B', 'campaign.set_status',
   '{"status": "paused"}',
   '{"status": "enabled", "currency": "USD", "daily_budget_micros": null}');

insert into public.connections (organization_id, provider, credentials_encrypted) values
  ('11111111-1111-4111-8111-111111111111', 'google_ads', 'v1.secret-a'),
  ('22222222-2222-4222-8222-222222222222', 'google_ads', 'v1.secret-b');

insert into public.products (organization_id, source, external_id, title, status) values
  ('11111111-1111-4111-8111-111111111111', 'shopify', 'gid://shopify/Product/1', 'Product A', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'shopify', 'gid://shopify/Product/1', 'Product B', 'active');

insert into public.ai_runs (organization_id, purpose, model, status) values
  ('11111111-1111-4111-8111-111111111111', 'suggest_changes', 'model-a', 'succeeded'),
  ('22222222-2222-4222-8222-222222222222', 'suggest_changes', 'model-b', 'succeeded');

select throws_ok(
  $$ insert into public.approval_requests
      (organization_id, campaign_name, kind, proposed, previous, source)
      values ('11111111-1111-4111-8111-111111111111', 'Campaign A', 'campaign.set_status',
              '{"status": "paused"}',
              '{"status": "enabled", "currency": "USD", "daily_budget_micros": null}', 'ai') $$,
  '23514',
  null,
  'an AI suggestion cannot be stored without its reason'
);

select throws_ok(
  $$ update public.approval_requests set kind = 'keyword.set_status' $$,
  '23514',
  null,
  'a keyword request must say which keyword it is about'
);

select throws_ok(
  $$ update public.approval_requests set proposed = proposed || '{"keyword": {"text": "x"}}' $$,
  '23514',
  null,
  'a campaign request cannot carry a keyword'
);

select throws_ok(
  $$ update public.approval_requests set kind = 'campaign.delete' $$,
  '23514',
  null,
  'a request must be one of the kinds the API knows'
);

select throws_ok(
  $$ update public.ai_runs set request = '' $$,
  '23514',
  null,
  'a typed request to the AI cannot be empty'
);

select throws_ok(
  $$ update public.ai_runs set skipped = '{}' $$,
  '23514',
  null,
  'the left-out list of an AI review must be a list'
);

select throws_ok(
  $$ insert into public.products (organization_id, source, external_id, title, status)
      values ('11111111-1111-4111-8111-111111111111', 'shopify', 'gid://shopify/Product/1', 'Duplicate', 'active') $$,
  '23505',
  null,
  'the same product cannot be stored twice for one organization'
);

-- ---------------------------------------------------------------------------
-- Campaigns, approvals and connections reject impossible values
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ insert into public.campaigns (organization_id, source, external_id, name)
      values ('11111111-1111-4111-8111-111111111111', 'sample', 'a-1', 'Duplicate') $$,
  '23505',
  null,
  'the same campaign cannot be stored twice for one organization'
);

select throws_ok(
  $$ update public.approval_requests set previous = '{}' $$,
  '23514',
  null,
  'an approval request must keep the values the API reads'
);

select throws_ok(
  $$ update public.approval_requests set status = 'approved' $$,
  '23514',
  null,
  'a decided request must have a decision time'
);

select throws_ok(
  $$ insert into public.connections (organization_id, provider) values ('11111111-1111-4111-8111-111111111111', 'google_ads') $$,
  '23505',
  null,
  'an organization has at most one connection per provider'
);

select throws_ok(
  $$ insert into public.connections (organization_id, provider) values ('11111111-1111-4111-8111-111111111111', 'myspace') $$,
  '23514',
  null,
  'unknown providers are rejected'
);

-- ---------------------------------------------------------------------------
-- Budget settings reject impossible values, whoever writes them
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ update public.budget_settings set daily_cap_micros = 5000000000
      where organization_id = '11111111-1111-4111-8111-111111111111' $$,
  '23514',
  null,
  'a daily cap cannot exceed the monthly budget'
);

select throws_ok(
  $$ update public.budget_settings set monthly_budget_micros = 0
      where organization_id = '22222222-2222-4222-8222-222222222222' $$,
  '23514',
  null,
  'a budget cannot be zero'
);

select throws_ok(
  $$ update public.budget_settings set alert_thresholds = '{101}'
      where organization_id = '11111111-1111-4111-8111-111111111111' $$,
  '23514',
  null,
  'an alert level cannot be above 100 percent'
);

select throws_ok(
  $$ update public.budget_settings set monthly_budget_micros = null
      where organization_id = '11111111-1111-4111-8111-111111111111' $$,
  '23514',
  null,
  'alert levels need a monthly budget'
);

-- ---------------------------------------------------------------------------
-- Sign-up trigger
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.profiles where id::text like '%-0000-4000-8000-%'),
  6,
  'every new auth user gets a profile'
);

select is(
  (select organization_id from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  '11111111-1111-4111-8111-111111111111'::uuid,
  'app_metadata places a user in an existing organization'
);

select is(
  (select organization_id from public.profiles where id = 'cccccccc-0000-4000-8000-000000000001'),
  null::uuid,
  'a user created with no organization details gets no organization'
);

select is(
  (select o.name
     from public.profiles p join public.organizations o on o.id = p.organization_id
    where p.id = 'dddddddd-0000-4000-8000-000000000001'),
  'New Co',
  'self sign-up creates a new organization with the trimmed name'
);

select is(
  (select role::text from public.profiles where id = 'eeeeeeee-0000-4000-8000-000000000001'),
  'customer',
  'self sign-up cannot grant itself the admin role'
);

select isnt(
  (select organization_id from public.profiles where id = 'eeeeeeee-0000-4000-8000-000000000001'),
  '11111111-1111-4111-8111-111111111111'::uuid,
  'self sign-up cannot join an existing organization through user metadata'
);

select is(
  (select org_role::text from public.profiles where id = 'dddddddd-0000-4000-8000-000000000001'),
  'owner',
  'whoever creates an organization by signing up owns it'
);

select is(
  (select org_role::text from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'member',
  'a user placed in an existing organization starts as a member'
);

insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
  ('ffffffff-0000-4000-8000-000000000001', 'climber@example.com',
   '{"organization_id": "11111111-1111-4111-8111-111111111111"}', '{"org_role": "owner"}');

select is(
  (select org_role::text from public.profiles where id = 'ffffffff-0000-4000-8000-000000000001'),
  'member',
  'user metadata cannot grant the owner role'
);

delete from auth.users where id = 'ffffffff-0000-4000-8000-000000000001';

-- ---------------------------------------------------------------------------
-- Audit log is append-only, even for the table owner
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ update public.audit_log set action = 'tampered' $$,
  '42501',
  null,
  'audit_log rows cannot be updated'
);

select throws_ok(
  $$ delete from public.audit_log $$,
  '42501',
  null,
  'audit_log rows cannot be deleted'
);

select throws_ok(
  $$ truncate public.audit_log $$,
  '42501',
  null,
  'audit_log cannot be truncated'
);

-- An organization with history can still be deleted once it has no users.
insert into public.organizations (id, name)
  values ('33333333-3333-4333-8333-333333333333', 'Empty Co');
insert into public.audit_log (organization_id, action, target_type)
  values ('33333333-3333-4333-8333-333333333333', 'organization.created', 'organization');

select lives_ok(
  $$ delete from public.organizations where id = '33333333-3333-4333-8333-333333333333' $$,
  'an empty organization with audit history can be deleted'
);

select is(
  (select count(*)::int from public.audit_log
    where organization_id = '33333333-3333-4333-8333-333333333333'),
  1,
  'audit history survives the deletion of its organization'
);

-- ---------------------------------------------------------------------------
-- Customer in Org A
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub": "aaaaaaaa-0000-4000-8000-000000000001", "role": "authenticated"}',
  true
);

select results_eq(
  $$ select name from public.organizations $$,
  $$ values ('Org A') $$,
  'customer A sees only their own organization'
);

select results_eq(
  $$ select email from public.profiles order by email $$,
  $$ values ('a1@example.com'), ('a2@example.com') $$,
  'customer A sees only profiles in their own organization'
);

select results_eq(
  $$ select organization_id from public.audit_log $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s audit entries'
);

select is_empty(
  $$ select 1 from public.organizations where id = '22222222-2222-4222-8222-222222222222' $$,
  'customer A cannot read organization B by id'
);

select throws_ok(
  $$ insert into public.organizations (name) values ('Sneaky') $$,
  '42501',
  null,
  'customers cannot create organizations directly'
);

select throws_ok(
  $$ update public.profiles set role = 'admin'
      where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$,
  '42501',
  null,
  'customers cannot change their own role'
);

select throws_ok(
  $$ update public.profiles set org_role = 'owner'
      where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$,
  '42501',
  null,
  'customers cannot make themselves an owner'
);

select throws_ok(
  $$ update public.profiles set organization_id = '22222222-2222-4222-8222-222222222222'
      where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$,
  '42501',
  null,
  'customers cannot move themselves into another organization'
);

select throws_ok(
  $$ insert into public.audit_log (action, target_type) values ('forged', 'user') $$,
  '42501',
  null,
  'customers cannot write audit entries'
);

select throws_ok(
  $$ delete from public.profiles $$,
  '42501',
  null,
  'customers cannot delete profiles'
);

select results_eq(
  $$ select organization_id from public.budget_settings $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s budget'
);

select throws_ok(
  $$ update public.budget_settings set monthly_budget_micros = 9000000000 $$,
  '42501',
  null,
  'customers cannot change a budget directly'
);

select throws_ok(
  $$ insert into public.budget_settings (organization_id)
      values ('22222222-2222-4222-8222-222222222222') $$,
  '42501',
  null,
  'customers cannot create budget settings directly'
);

select throws_ok(
  $$ delete from public.budget_settings $$,
  '42501',
  null,
  'customers cannot delete budget settings'
);

select results_eq(
  $$ select name from public.campaigns $$,
  $$ values ('Campaign A') $$,
  'customer A sees only their own organization''s campaigns'
);

select results_eq(
  $$ select campaign_name from public.approval_requests $$,
  $$ values ('Campaign A') $$,
  'customer A sees only their own organization''s approval requests'
);

select results_eq(
  $$ select organization_id from public.connections $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s connections'
);

select results_eq(
  $$ select title from public.products $$,
  $$ values ('Product A') $$,
  'customer A sees only their own organization''s products'
);

select results_eq(
  $$ select model from public.ai_runs $$,
  $$ values ('model-a') $$,
  'customer A sees only their own organization''s AI runs'
);

select throws_ok(
  $$ insert into public.ai_runs (organization_id, purpose, model, status)
      values ('11111111-1111-4111-8111-111111111111', 'suggest_changes', 'forged', 'succeeded') $$,
  '42501',
  null,
  'customers cannot record AI runs directly'
);

select lives_ok(
  $$ select last_synced_at, pending_account_ids from public.connections $$,
  'customers can read when their connection last synced'
);

select throws_ok(
  $$ update public.products set title = 'Hijacked' $$,
  '42501',
  null,
  'customers cannot change products directly'
);

select throws_ok(
  $$ delete from public.products $$,
  '42501',
  null,
  'customers cannot delete products directly'
);

select throws_ok(
  $$ select credentials_encrypted from public.connections $$,
  '42501',
  null,
  'customers cannot read stored credentials, even their own organization''s'
);

select throws_ok(
  $$ update public.campaigns set daily_budget_micros = 1000000 $$,
  '42501',
  null,
  'customers cannot change campaigns directly'
);

select throws_ok(
  $$ update public.approval_requests set status = 'approved', decided_at = now() $$,
  '42501',
  null,
  'customers cannot approve requests directly'
);

select throws_ok(
  $$ insert into public.approval_requests
       (organization_id, campaign_name, kind, proposed, previous)
     values ('11111111-1111-4111-8111-111111111111', 'Campaign A', 'campaign.set_status',
             '{"status": "paused"}',
             '{"status": "enabled", "currency": "USD", "daily_budget_micros": null}') $$,
  '42501',
  null,
  'customers cannot create approval requests directly'
);

select throws_ok(
  $$ insert into public.connections (organization_id, provider) values ('11111111-1111-4111-8111-111111111111', 'shopify') $$,
  '42501',
  null,
  'customers cannot create connections directly'
);

-- ---------------------------------------------------------------------------
-- Customer in Org B sees the mirror image
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub": "bbbbbbbb-0000-4000-8000-000000000001", "role": "authenticated"}',
  true
);

select results_eq(
  $$ select name from public.organizations $$,
  $$ values ('Org B') $$,
  'customer B sees only their own organization'
);

select results_eq(
  $$ select email from public.profiles $$,
  $$ values ('b1@example.com') $$,
  'customer B cannot see profiles from organization A'
);

-- ---------------------------------------------------------------------------
-- Admin sees everything, but still cannot write directly
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub": "cccccccc-0000-4000-8000-000000000001", "role": "authenticated"}',
  true
);

select ok(
  (select count(*) from public.organizations
    where id in ('11111111-1111-4111-8111-111111111111',
                 '22222222-2222-4222-8222-222222222222')) = 2,
  'an admin sees every organization'
);

select ok(
  (select count(*) from public.profiles where id::text like '%-0000-4000-8000-%') = 6,
  'an admin sees every profile'
);

select ok(
  (select count(*) from public.budget_settings
    where organization_id in ('11111111-1111-4111-8111-111111111111',
                              '22222222-2222-4222-8222-222222222222')) = 2,
  'an admin sees every organization''s budget'
);

select ok(
  (select count(*) from public.audit_log where organization_id is null) >= 1,
  'an admin sees audit entries that belong to no organization'
);

select throws_ok(
  $$ update public.profiles set role = 'admin'
      where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$,
  '42501',
  null,
  'even an admin cannot write without going through the API'
);

-- ---------------------------------------------------------------------------
-- A disabled user loses access to organization data
-- ---------------------------------------------------------------------------
reset role;
update public.profiles
   set disabled_at = now()
 where id in ('aaaaaaaa-0000-4000-8000-000000000002', 'cccccccc-0000-4000-8000-000000000001');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub": "aaaaaaaa-0000-4000-8000-000000000002", "role": "authenticated"}',
  true
);

select is_empty(
  $$ select 1 from public.organizations $$,
  'a disabled customer cannot read any organization'
);

select is_empty(
  $$ select 1 from public.audit_log $$,
  'a disabled customer cannot read any audit entries'
);

select is_empty(
  $$ select 1 from public.budget_settings $$,
  'a disabled customer cannot read any budget'
);

select set_config(
  'request.jwt.claims',
  '{"sub": "cccccccc-0000-4000-8000-000000000001", "role": "authenticated"}',
  true
);

select is_empty(
  $$ select 1 from public.organizations $$,
  'a disabled admin loses admin visibility'
);

-- ---------------------------------------------------------------------------
-- Anonymous visitors (the publishable key with no sign-in) get nothing
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select throws_ok(
  $$ select 1 from public.organizations $$,
  '42501',
  null,
  'anonymous visitors cannot read organizations'
);

select throws_ok(
  $$ select 1 from public.profiles $$,
  '42501',
  null,
  'anonymous visitors cannot read profiles'
);

select throws_ok(
  $$ select 1 from public.audit_log $$,
  '42501',
  null,
  'anonymous visitors cannot read the audit log'
);

select throws_ok(
  $$ select 1 from public.budget_settings $$,
  '42501',
  null,
  'anonymous visitors cannot read budgets'
);

select throws_ok(
  $$ select 1 from public.campaigns $$,
  '42501',
  null,
  'anonymous visitors cannot read campaigns'
);

select throws_ok(
  $$ select 1 from public.approval_requests $$,
  '42501',
  null,
  'anonymous visitors cannot read approval requests'
);

select throws_ok(
  $$ select id from public.connections $$,
  '42501',
  null,
  'anonymous visitors cannot read connections'
);

select throws_ok(
  $$ select 1 from public.products $$,
  '42501',
  null,
  'anonymous visitors cannot read products'
);

select throws_ok(
  $$ select 1 from public.ai_runs $$,
  '42501',
  null,
  'anonymous visitors cannot read AI runs'
);

reset role;

select * from finish();

rollback;
