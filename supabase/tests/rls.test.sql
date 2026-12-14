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

insert into public.product_variants (organization_id, product_id, external_id, title, sku, synced_at)
  select organization_id, id, external_id || '/v', 'Default', 'SKU-' || title, now()
    from public.products;

insert into public.orders
  (id, organization_id, source, external_id, name, placed_at, source_updated_at, currency,
   total_micros, synced_at) values
  ('aaaa7777-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'shopify',
   'gid://shopify/Order/1', '#1001', now(), now(), 'USD', 10000000, now()),
  ('bbbb7777-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'shopify',
   'gid://shopify/Order/1', '#2001', now(), now(), 'USD', 20000000, now());

insert into public.order_lines
  (order_id, organization_id, external_id, quantity, current_quantity) values
  ('aaaa7777-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'line-a', 1, 1),
  ('bbbb7777-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'line-b', 2, 2);

insert into public.landing_page_drafts
  (organization_id, product_id, concept, content, target_url, model)
  select organization_id, id, 'product_spotlight', jsonb_build_object('headline', title),
         'https://shop.example/products/x', 'test-model'
    from public.products;

insert into public.google_ad_groups (campaign_id, organization_id, external_id, name, synced_at)
  select id, organization_id, '501', 'Group ' || name, now() from public.campaigns;

insert into public.google_keywords
  (campaign_id, organization_id, ad_group_external_id, criterion_id, text, match_type, negative,
   status, synced_at)
  select id, organization_id, '501', '1', 'kw ' || name, 'phrase', false, 'enabled', now()
    from public.campaigns;

insert into public.keyword_metrics_daily
  (campaign_id, organization_id, ad_group_external_id, criterion_id, date, clicks, synced_at)
  select id, organization_id, '501', '1', current_date, 3, now() from public.campaigns;

insert into public.search_term_metrics_daily
  (campaign_id, organization_id, ad_group_external_id, search_term, date, clicks, synced_at)
  select id, organization_id, '501', 'term ' || name, current_date, 2, now()
    from public.campaigns;

insert into public.google_campaign_states (campaign_id, organization_id, primary_status, synced_at)
  select id, organization_id, 'ELIGIBLE', now() from public.campaigns;

insert into public.google_conversion_actions
  (connection_id, organization_id, external_id, name, status, synced_at)
  select id, organization_id, '7', 'Purchase ' || provider || ' ' || organization_id, 'ENABLED', now()
    from public.connections where provider = 'google_ads';

insert into public.google_account_status
  (connection_id, organization_id, account_status, budget_limit_micros, budget_served_micros,
   synced_at)
  select id, organization_id, 'ENABLED', 500000000, 100000000, now()
    from public.connections where provider = 'google_ads';

insert into public.google_recommendations
  (connection_id, organization_id, resource_name, type, synced_at)
  select id, organization_id, 'customers/1/recommendations/' || left(organization_id::text, 8),
         'CAMPAIGN_BUDGET', now()
    from public.connections where provider = 'google_ads';

insert into public.campaign_plans (organization_id, brief, plan, checks, model) values
  ('11111111-1111-4111-8111-111111111111', 'Plan A', '{}', '{}', 'test-model'),
  ('22222222-2222-4222-8222-222222222222', 'Plan B', '{}', '{}', 'test-model');

insert into public.business_profiles (organization_id, business_type, offering) values
  ('11111111-1111-4111-8111-111111111111', 'local_service', 'Roofs A'),
  ('22222222-2222-4222-8222-222222222222', 'online_store', 'Shoes B');

-- The migration gave every existing organization Pro; make B different to tell them apart.
insert into public.organization_subscriptions (organization_id, plan_id, status) values
  ('11111111-1111-4111-8111-111111111111', 'pro', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'growth', 'active')
  on conflict (organization_id) do update set plan_id = excluded.plan_id;

insert into public.entitlement_overrides (organization_id, kind, capability, reason) values
  ('11111111-1111-4111-8111-111111111111', 'grant_capability', 'API_ACCESS', 'internal note');

insert into public.ad_drafts
  (organization_id, campaign_id, concept, headlines, descriptions, final_url, model)
  select organization_id, id, 'benefit_first', array['a ' || name, 'b', 'c'], array['d', 'e'],
         'https://shop.example/', 'test-model'
    from public.campaigns;

select throws_ok(
  $$ insert into public.ad_drafts
      (organization_id, campaign_id, concept, headlines, descriptions, final_url, model)
      select organization_id, id, 'benefit_first', array['only', 'two'], array['d', 'e'],
             'https://shop.example/', 'test-model'
        from public.campaigns limit 1 $$,
  '23514',
  null,
  'an ad draft needs at least three headlines'
);

insert into public.product_metrics_daily (campaign_id, organization_id, item_id, date, cost_micros, synced_at)
  select id, organization_id, 'item-' || name, current_date, 1000000, now() from public.campaigns;

insert into public.campaign_landing_pages (campaign_id, organization_id, url, synced_at)
  select id, organization_id, 'https://shop.example/products/' || external_id, now()
    from public.campaigns;

insert into public.product_mappings (organization_id, campaign_id, product_id, confidence, evidence, refreshed_at)
  select c.organization_id, c.id, p.id, 'likely', '[]'::jsonb, now()
    from public.campaigns c join public.products p on p.organization_id = c.organization_id;

select throws_ok(
  $$ insert into public.product_mappings (organization_id, campaign_id, product_id, confidence, evidence, item_ids, refreshed_at)
      select c.organization_id, c.id, p.id, 'uncertain', '[]'::jsonb, '{x}', now()
        from public.campaigns c join public.products p on p.organization_id = c.organization_id
       limit 1 $$,
  '23514',
  null,
  'only a confirmed link may carry Google product ids'
);

select throws_ok(
  $$ insert into public.product_variants (organization_id, product_id, external_id, title, unit_cost_micros, synced_at)
      select organization_id, id, 'negative-cost', 'X', -1, now() from public.products limit 1 $$,
  '23514',
  null,
  'a unit cost cannot be negative'
);

insert into public.jobs (organization_id, kind) values
  ('11111111-1111-4111-8111-111111111111', 'google_ads.sync'),
  ('22222222-2222-4222-8222-222222222222', 'google_ads.sync');

insert into public.sync_runs (organization_id, connection_id, provider, automatic, status, finished_at)
  select organization_id, id, provider, true, 'succeeded', now() from public.connections;

insert into public.metrics_daily (organization_id, campaign_id, date, clicks, synced_at) values
  ('11111111-1111-4111-8111-111111111111', 'aaaa1111-0000-4000-8000-000000000001', '2026-11-20', 11, now()),
  ('22222222-2222-4222-8222-222222222222', 'bbbb2222-0000-4000-8000-000000000001', '2026-11-20', 22, now());

insert into public.change_actions
  (id, organization_id, approval_request_id, kind, provider, status, finished_at) values
  ('aaaa9999-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   'aaaa9999-0000-4000-8000-0000000000a1', 'campaign.set_status', 'google_ads', 'succeeded', now()),
  ('bbbb9999-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222',
   'bbbb9999-0000-4000-8000-0000000000b1', 'campaign.set_status', 'google_ads', 'succeeded', now());

insert into public.change_actions (organization_id, approval_request_id, kind, provider) values
  ('11111111-1111-4111-8111-111111111111', 'aaaa9999-0000-4000-8000-0000000000a2',
   'campaign.set_status', 'google_ads');

select throws_ok(
  $$ insert into public.change_actions (organization_id, approval_request_id, kind, provider)
      values ('11111111-1111-4111-8111-111111111111', 'aaaa9999-0000-4000-8000-0000000000a2',
              'campaign.set_status', 'google_ads') $$,
  '23505',
  null,
  'only one attempt per request can be running'
);

select lives_ok(
  $$ update public.change_actions set status = 'succeeded', verified = true, finished_at = now()
      where approval_request_id = 'aaaa9999-0000-4000-8000-0000000000a2' $$,
  'a running attempt can be finished'
);

select throws_ok(
  $$ update public.change_actions set error = 'rewritten'
      where id = 'aaaa9999-0000-4000-8000-000000000001' $$,
  '42501',
  null,
  'a finished attempt cannot change'
);

select throws_ok(
  $$ delete from public.change_actions where id = 'aaaa9999-0000-4000-8000-000000000001' $$,
  '42501',
  null,
  'attempts are never deleted'
);

select throws_ok(
  $$ insert into public.change_actions
      (organization_id, approval_request_id, kind, provider, status, verified, finished_at)
      values ('11111111-1111-4111-8111-111111111111', 'aaaa9999-0000-4000-8000-0000000000a3',
              'campaign.set_status', 'google_ads', 'failed', true, now()) $$,
  '23514',
  null,
  'only a successful attempt can be verified'
);

select is(
  (select count(*)::int from public.claim_jobs('worker-1', 10, 60)),
  2,
  'a worker claims every due job'
);

select is(
  (select count(*)::int from public.claim_jobs('worker-2', 10, 60)),
  0,
  'a second worker gets nothing while the jobs are locked'
);

select throws_ok(
  $$ insert into public.jobs (organization_id, kind)
      values ('11111111-1111-4111-8111-111111111111', 'google_ads.sync') $$,
  '23505',
  null,
  'an organization has one job of each kind'
);

select throws_ok(
  $$ insert into public.sync_runs (organization_id, connection_id, provider, automatic, status)
      select organization_id, id, provider, false, 'failed' from public.connections limit 1 $$,
  '23514',
  null,
  'a finished sync run has a finish time'
);

select throws_ok(
  $$ insert into public.metrics_daily (organization_id, campaign_id, date, synced_at)
      values ('11111111-1111-4111-8111-111111111111', 'aaaa1111-0000-4000-8000-000000000001',
              '2026-11-20', now()) $$,
  '23505',
  null,
  'a campaign has one row per day'
);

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
  $$ insert into public.approval_requests
      (organization_id, campaign_name, kind, proposed, previous, source)
      values ('11111111-1111-4111-8111-111111111111', 'Campaign A', 'campaign.set_status',
              '{"status": "paused"}',
              '{"status": "enabled", "currency": "USD", "daily_budget_micros": null}', 'rule') $$,
  '23514',
  null,
  'a rule''s proposal cannot be stored without its reason'
);

select throws_ok(
  $$ insert into public.approval_requests
      (organization_id, campaign_name, kind, proposed, previous, source, reason)
      values ('11111111-1111-4111-8111-111111111111', 'Campaign A', 'campaign.set_status',
              '{"status": "paused"}',
              '{"status": "enabled", "currency": "USD", "daily_budget_micros": null}', 'robot', 'x') $$,
  '23514',
  null,
  'only a person, the AI or AdNest''s rules can propose'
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

select results_eq(
  $$ select organization_id from public.sync_runs $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s sync runs'
);

select results_eq(
  $$ select organization_id from public.change_actions group by organization_id $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s change attempts'
);

select throws_ok(
  $$ insert into public.change_actions (organization_id, approval_request_id, kind, provider)
      values ('11111111-1111-4111-8111-111111111111', 'aaaa9999-0000-4000-8000-0000000000a9',
              'campaign.set_status', 'google_ads') $$,
  '42501',
  null,
  'customers cannot record change attempts directly'
);

select results_eq(
  $$ select sku from public.product_variants $$,
  $$ values ('SKU-Product A') $$,
  'customer A sees only their own organization''s variants'
);

select results_eq(
  $$ select item_id from public.product_metrics_daily $$,
  $$ values ('item-Campaign A') $$,
  'customer A sees only their own organization''s product figures'
);

select results_eq(
  $$ select url from public.campaign_landing_pages $$,
  $$ values ('https://shop.example/products/a-1') $$,
  'customer A sees only their own organization''s ad pages'
);

select results_eq(
  $$ select campaign_id from public.product_mappings $$,
  $$ values ('aaaa1111-0000-4000-8000-000000000001'::uuid) $$,
  'customer A sees only their own organization''s product links'
);

select throws_ok(
  $$ delete from public.product_mappings $$,
  '42501',
  null,
  'customers cannot change product links directly'
);

select results_eq(
  $$ select content ->> 'headline' from public.landing_page_drafts $$,
  $$ values ('Product A') $$,
  'customer A sees only their own organization''s landing pages'
);

select results_eq(
  $$ select text from public.google_keywords $$,
  $$ values ('kw Campaign A') $$,
  'customer A sees only their own organization''s keywords'
);

select results_eq(
  $$ select name from public.google_ad_groups $$,
  $$ values ('Group Campaign A') $$,
  'customer A sees only their own organization''s ad groups'
);

select results_eq(
  $$ select search_term from public.search_term_metrics_daily $$,
  $$ values ('term Campaign A') $$,
  'customer A sees only their own organization''s search terms'
);

select results_eq(
  $$ select count(*)::int from public.keyword_metrics_daily $$,
  $$ values (1) $$,
  'customer A sees only their own organization''s keyword figures'
);

select throws_ok(
  $$ delete from public.search_term_metrics_daily $$,
  '42501',
  null,
  'customers cannot change search terms directly'
);

select results_eq(
  $$ select count(*)::int from public.google_campaign_states $$,
  $$ values (1) $$,
  'customer A sees only their own organization''s campaign statuses'
);

select results_eq(
  $$ select organization_id from public.google_conversion_actions $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s conversion actions'
);

select results_eq(
  $$ select resource_name from public.google_recommendations $$,
  $$ values ('customers/1/recommendations/11111111') $$,
  'customer A sees only their own organization''s recommendations'
);

select results_eq(
  $$ select organization_id from public.google_account_status $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s Google Ads account status'
);

select throws_ok(
  $$ delete from public.google_account_status $$,
  '42501',
  null,
  'customers cannot change the account status directly'
);

select throws_ok(
  $$ delete from public.google_recommendations $$,
  '42501',
  null,
  'customers cannot change recommendations directly'
);

select results_eq(
  $$ select brief from public.campaign_plans $$,
  $$ values ('Plan A') $$,
  'customer A sees only their own organization''s campaign plans'
);

select throws_ok(
  $$ update public.campaign_plans set brief = 'forged' $$,
  '42501',
  null,
  'customers cannot change campaign plans directly'
);

select results_eq(
  $$ select offering from public.business_profiles $$,
  $$ values ('Roofs A') $$,
  'customer A sees only their own organization''s business profile'
);

select throws_ok(
  $$ update public.business_profiles set offering = 'forged' $$,
  '42501',
  null,
  'customers cannot change the business profile directly'
);

select results_eq(
  $$ select plan_id from public.organization_subscriptions $$,
  $$ values ('pro') $$,
  'customer A sees only their own organization''s subscription'
);

select throws_ok(
  $$ update public.organization_subscriptions set plan_id = 'agency' $$,
  '42501',
  null,
  'customers cannot change their plan directly'
);

select throws_ok(
  $$ insert into public.organization_subscriptions (organization_id, plan_id, status)
     values ('11111111-1111-4111-8111-111111111111', 'agency', 'active') $$,
  '42501',
  null,
  'customers cannot give themselves a plan'
);

select throws_ok(
  $$ select 1 from public.entitlement_overrides $$,
  '42501',
  null,
  'customers cannot read admin overrides'
);

select throws_ok(
  $$ insert into public.entitlement_overrides (organization_id, kind, capability, reason)
     values ('11111111-1111-4111-8111-111111111111', 'grant_capability', 'AUTOPILOT', 'x') $$,
  '42501',
  null,
  'customers cannot grant themselves capabilities'
);

select hasnt_table('public', 'stripe_customers', 'the payment customer links are gone');

select hasnt_table('public', 'billing_events', 'the payment webhook events are gone');

select hasnt_column(
  'public',
  'subscription_changes',
  'billing_event_id',
  'plan changes no longer point at a payment event'
);

select throws_ok(
  $$ select 1 from public.usage_events $$,
  '42501',
  null,
  'customers cannot read the usage ledger'
);

select throws_ok(
  $$ insert into public.usage_events (organization_id, feature, status) values ('11111111-1111-4111-8111-111111111111', 'ai_question', 'counted') $$,
  '42501',
  null,
  'customers cannot write usage'
);

select throws_ok(
  $$ select 1 from public.subscription_changes $$,
  '42501',
  null,
  'customers cannot read plan change history'
);

select throws_ok(
  $$ select 1 from public.limit_events $$,
  '42501',
  null,
  'customers cannot read limit events'
);

select throws_ok(
  $$ select 1 from public.shopify_store_log $$,
  '42501',
  null,
  'customers cannot read the Shopify store log'
);

select throws_ok(
  $$ select 1 from public.ai_contexts $$,
  '42501',
  null,
  'customers cannot read recorded AI prompts and answers'
);

select throws_ok(
  $$ select 1 from public.ai_context_opt_outs $$,
  '42501',
  null,
  'customers cannot read the AI context opt-outs'
);

select hasnt_table('public', 'api_keys', 'API keys are gone: Zapier connects with OAuth');

select hasnt_column('public', 'external_events', 'api_key_id', 'events no longer name an API key');

select throws_ok(
  $$ select 1 from public.oauth_grants $$,
  '42501',
  null,
  'customers cannot read OAuth connections'
);

select throws_ok(
  $$ select 1 from public.oauth_authorization_codes $$,
  '42501',
  null,
  'customers cannot read OAuth authorization codes'
);

select throws_ok(
  $$ select 1 from public.oauth_tokens $$,
  '42501',
  null,
  'customers cannot read OAuth tokens'
);

select throws_ok(
  $$ select oauth_grant_id from public.external_events $$,
  '42501',
  null,
  'customers cannot read which connection an event arrived with'
);

select throws_ok(
  $$ select customer_hash from public.external_events $$,
  '42501',
  null,
  'customers cannot read the customer hash of an event from another tool'
);

select throws_ok(
  $$ select gclid from public.external_events $$,
  '42501',
  null,
  'customers cannot read the click id of an event from another tool'
);

select lives_ok(
  $$ select id, type, has_customer, attribution from public.external_events $$,
  'customers can read their own organization''s events from other tools'
);

select throws_ok(
  $$ insert into public.external_events (organization_id, type, source_app, external_id, occurred_at)
     values ('11111111-1111-4111-8111-111111111111', 'lead', 'Test', 'x-1', now()) $$,
  '42501',
  null,
  'customers cannot add events directly'
);

select throws_ok(
  $$ select estimated_cost_micros from public.ai_runs $$,
  '42501',
  null,
  'customers cannot read the AI cost estimate'
);

select throws_ok(
  $$ select public.reserve_usage('11111111-1111-4111-8111-111111111111', 'ai_question', 1, now(), '[]', null, now()) $$,
  '42501',
  null,
  'customers cannot reserve usage themselves'
);

select throws_ok(
  $$ insert into public.autopilot_settings (organization_id, enabled) values ('11111111-1111-4111-8111-111111111111', true) $$,
  '42501',
  null,
  'customers cannot turn Autopilot on directly'
);

-- Uploaded ad reports were removed (20261227000001).
select hasnt_table('public', 'ad_report_days', 'uploaded ad report figures are gone');
select hasnt_table('public', 'ad_report_uploads', 'ad report upload records are gone');
select hasnt_column(
  'public', 'approval_requests', 'other_platforms',
  'approvals no longer carry the uploaded-figures mark'
);

select throws_ok(
  $$ update public.approval_requests set decided_mode = 'autopilot' $$,
  '42501',
  null,
  'customers cannot mark a request as decided by Autopilot'
);

select results_eq(
  $$ select headlines[1] from public.ad_drafts $$,
  $$ values ('a Campaign A') $$,
  'customer A sees only their own organization''s ad drafts'
);

select throws_ok(
  $$ update public.ad_drafts set status = 'discarded', discarded_at = now() $$,
  '42501',
  null,
  'customers cannot change ad drafts directly'
);

select results_eq(
  $$ select name from public.orders $$,
  $$ values ('#1001') $$,
  'customer A sees only their own organization''s orders'
);

select results_eq(
  $$ select external_id from public.order_lines $$,
  $$ values ('line-a') $$,
  'customer A sees only their own organization''s order lines'
);

select throws_ok(
  $$ insert into public.orders
      (organization_id, source, external_id, name, placed_at, source_updated_at, currency,
       total_micros, synced_at)
      values ('11111111-1111-4111-8111-111111111111', 'shopify', 'forged', '#9', now(), now(),
              'USD', 1, now()) $$,
  '42501',
  null,
  'customers cannot write orders directly'
);

select results_eq(
  $$ select clicks from public.metrics_daily $$,
  $$ values (11::bigint) $$,
  'customer A sees only their own organization''s daily figures'
);

select throws_ok(
  $$ insert into public.metrics_daily (organization_id, campaign_id, date, synced_at)
      values ('11111111-1111-4111-8111-111111111111', 'aaaa1111-0000-4000-8000-000000000001',
              '2026-11-21', now()) $$,
  '42501',
  null,
  'customers cannot write daily figures directly'
);

select throws_ok(
  $$ select 1 from public.jobs $$,
  '42501',
  null,
  'customers cannot read the job queue'
);

select throws_ok(
  $$ select * from public.claim_jobs('intruder', 10, 60) $$,
  '42501',
  null,
  'customers cannot claim jobs'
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

select throws_ok(
  $$ select 1 from public.sync_runs $$,
  '42501',
  null,
  'anonymous visitors cannot read sync runs'
);

select throws_ok(
  $$ select 1 from public.metrics_daily $$,
  '42501',
  null,
  'anonymous visitors cannot read daily figures'
);

select throws_ok(
  $$ select 1 from public.jobs $$,
  '42501',
  null,
  'anonymous visitors cannot read the job queue'
);

select throws_ok(
  $$ select 1 from public.change_actions $$,
  '42501',
  null,
  'anonymous visitors cannot read change attempts'
);

select throws_ok(
  $$ select 1 from public.orders $$,
  '42501',
  null,
  'anonymous visitors cannot read orders'
);

select throws_ok(
  $$ select 1 from public.order_lines $$,
  '42501',
  null,
  'anonymous visitors cannot read order lines'
);

select throws_ok(
  $$ select 1 from public.product_variants $$,
  '42501',
  null,
  'anonymous visitors cannot read variants'
);

select throws_ok(
  $$ select 1 from public.product_mappings $$,
  '42501',
  null,
  'anonymous visitors cannot read product links'
);

select throws_ok(
  $$ select 1 from public.business_profiles $$,
  '42501',
  null,
  'anonymous visitors cannot read business profiles'
);

select throws_ok(
  $$ select 1 from public.google_keywords $$,
  '42501',
  null,
  'anonymous visitors cannot read keywords'
);

select throws_ok(
  $$ select 1 from public.search_term_metrics_daily $$,
  '42501',
  null,
  'anonymous visitors cannot read search terms'
);

select throws_ok(
  $$ select 1 from public.google_conversion_actions $$,
  '42501',
  null,
  'anonymous visitors cannot read conversion actions'
);

select throws_ok(
  $$ select 1 from public.organization_subscriptions $$,
  '42501',
  null,
  'anonymous visitors cannot read subscriptions'
);

reset role;

-- Profile pictures: a profile keeps only a well-formed path; the bucket takes small images.
select throws_ok(
  $$ update public.profiles set avatar_path = '../secret.png'
     where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$,
  '23514',
  null,
  'a profile picture path must be <user id>/<file id>.<png|jpg|webp>'
);

select lives_ok(
  $$ update public.profiles
     set avatar_path = 'aaaaaaaa-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-000000000002.webp'
     where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$,
  'a well-formed profile picture path is accepted'
);

select results_eq(
  $$ select public, file_size_limit::bigint, allowed_mime_types
     from storage.buckets where id = 'avatars' $$,
  $$ values (true, 1000000::bigint, array['image/png', 'image/jpeg', 'image/webp']) $$,
  'the avatars bucket is public to read, at most 1 MB, PNG, JPEG or WebP only'
);

-- ---------------------------------------------------------------------------
-- TikTok and Meta connections: members read their own organization's grant details, never
-- the Meta user id, and nobody but the API writes. Seeded here, after the checks above that
-- count each organization's connections.
-- ---------------------------------------------------------------------------
insert into public.connections (organization_id, provider, credentials_encrypted) values
  ('11111111-1111-4111-8111-111111111111', 'tiktok_ads', 'v1.secret-a-tiktok'),
  ('22222222-2222-4222-8222-222222222222', 'tiktok_ads', 'v1.secret-b-tiktok'),
  ('11111111-1111-4111-8111-111111111111', 'meta_ads', 'v1.secret-a-meta'),
  ('22222222-2222-4222-8222-222222222222', 'meta_ads', 'v1.secret-b-meta');

insert into public.tiktok_grants (connection_id, organization_id, scopes)
  select id, organization_id, array['4'] from public.connections where provider = 'tiktok_ads';

insert into public.tiktok_ad_accounts (connection_id, organization_id, advertiser_id)
  select id, organization_id, '7000000000001' from public.connections
   where provider = 'tiktok_ads';

insert into public.meta_grants (connection_id, organization_id, meta_user_id, granted_scopes)
  select id, organization_id, '5550001', array['ads_read'] from public.connections
   where provider = 'meta_ads';

insert into public.meta_data_deletion_requests (confirmation_code, status, completed_at)
  values ('ABCDEF0123456789ABCD', 'completed', now());

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub": "aaaaaaaa-0000-4000-8000-000000000001", "role": "authenticated"}',
  true
);

select results_eq(
  $$ select organization_id from public.tiktok_grants $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s TikTok grant'
);

select results_eq(
  $$ select organization_id from public.tiktok_ad_accounts $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s TikTok ad accounts'
);

select results_eq(
  $$ select organization_id, granted_scopes from public.meta_grants $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid, array['ads_read']) $$,
  'customer A sees only their own organization''s Meta grant'
);

select throws_ok(
  $$ select meta_user_id from public.meta_grants $$,
  '42501',
  null,
  'customers cannot read the Meta user id of whoever connected'
);

select throws_ok(
  $$ select * from public.meta_grants $$,
  '42501',
  null,
  'customers cannot read a Meta grant whole, because that includes the Meta user id'
);

select throws_ok(
  $$ select 1 from public.meta_data_deletion_requests $$,
  '42501',
  null,
  'customers cannot read Meta data deletion requests'
);

select throws_ok(
  $$ update public.meta_grants set last_error = null $$,
  '42501',
  null,
  'customers cannot change a Meta grant directly'
);

select throws_ok(
  $$ delete from public.tiktok_grants $$,
  '42501',
  null,
  'customers cannot delete a TikTok grant directly'
);

select throws_ok(
  $$ update public.tiktok_ad_accounts set status = 'error' $$,
  '42501',
  null,
  'customers cannot change TikTok ad accounts directly'
);

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select throws_ok(
  $$ select 1 from public.tiktok_grants $$,
  '42501',
  null,
  'anonymous visitors cannot read TikTok grants'
);

select throws_ok(
  $$ select 1 from public.tiktok_ad_accounts $$,
  '42501',
  null,
  'anonymous visitors cannot read TikTok ad accounts'
);

select throws_ok(
  $$ select 1 from public.meta_grants $$,
  '42501',
  null,
  'anonymous visitors cannot read Meta grants'
);

select throws_ok(
  $$ select 1 from public.meta_data_deletion_requests $$,
  '42501',
  null,
  'anonymous visitors cannot read Meta data deletion requests'
);

reset role;

-- ---------------------------------------------------------------------------
-- Saved AI chats and when the chat was cleared: members read their own organization's, nobody
-- but the API writes, and a saved chat holds 1 to 50 exchanges.
-- ---------------------------------------------------------------------------
insert into public.ai_saved_chats (organization_id, saved_by, exchanges) values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000001',
   '[{"created_at": "2026-12-10T09:00:00Z", "request": "A question", "answer": "A answer"}]'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-0000-4000-8000-000000000001',
   '[{"created_at": "2026-12-10T09:00:00Z", "request": "B question", "answer": "B answer"}]');

insert into public.ai_chat_state (organization_id, cleared_at, cleared_by) values
  ('11111111-1111-4111-8111-111111111111', now(), 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('22222222-2222-4222-8222-222222222222', now(), 'bbbbbbbb-0000-4000-8000-000000000001');

select throws_ok(
  $$ insert into public.ai_saved_chats (organization_id, exchanges)
     values ('11111111-1111-4111-8111-111111111111', '[]') $$,
  '23514',
  null,
  'a saved chat holds at least one exchange'
);

select throws_ok(
  $$ insert into public.ai_saved_chats (organization_id, exchanges)
     values ('11111111-1111-4111-8111-111111111111', '{"request": "not a list"}') $$,
  '23514',
  null,
  'a saved chat''s exchanges are a list'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub": "aaaaaaaa-0000-4000-8000-000000000001", "role": "authenticated"}',
  true
);

select results_eq(
  $$ select organization_id from public.ai_saved_chats $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s saved AI chats'
);

select results_eq(
  $$ select organization_id from public.ai_chat_state $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'customer A sees only their own organization''s chat state'
);

select throws_ok(
  $$ insert into public.ai_saved_chats (organization_id, exchanges)
     values ('11111111-1111-4111-8111-111111111111',
             '[{"created_at": "2026-12-10T09:00:00Z", "request": "forged", "answer": null}]') $$,
  '42501',
  null,
  'customers cannot save AI chats directly'
);

select throws_ok(
  $$ delete from public.ai_saved_chats $$,
  '42501',
  null,
  'customers cannot delete saved AI chats directly'
);

select throws_ok(
  $$ update public.ai_chat_state set cleared_at = now() $$,
  '42501',
  null,
  'customers cannot clear the chat directly'
);

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select throws_ok(
  $$ select 1 from public.ai_saved_chats $$,
  '42501',
  null,
  'anonymous visitors cannot read saved AI chats'
);

select throws_ok(
  $$ select 1 from public.ai_chat_state $$,
  '42501',
  null,
  'anonymous visitors cannot read the chat state'
);

reset role;

-- ---------------------------------------------------------------------------
-- AI chats and folders: each organization reads only its own, nobody but the API writes, and
-- deleting a folder keeps its chats.
-- ---------------------------------------------------------------------------
insert into public.ai_chat_folders (id, organization_id, name) values
  ('f01de000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'A folder'),
  ('f01de000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'B folder');
insert into public.ai_chats (organization_id, folder_id, title) values
  ('11111111-1111-4111-8111-111111111111', 'f01de000-0000-4000-8000-000000000001', 'A chat'),
  ('22222222-2222-4222-8222-222222222222', 'f01de000-0000-4000-8000-000000000002', 'B chat');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub": "aaaaaaaa-0000-4000-8000-000000000001", "role": "authenticated"}',
  true
);

select results_eq(
  $$ select name from public.ai_chat_folders $$,
  $$ values ('A folder') $$,
  'customer A sees only their own organization''s chat folders'
);
select results_eq(
  $$ select title from public.ai_chats $$,
  $$ values ('A chat') $$,
  'customer A sees only their own organization''s chats'
);
select throws_ok(
  $$ insert into public.ai_chats (organization_id, title)
     values ('11111111-1111-4111-8111-111111111111', 'forged') $$,
  '42501',
  null,
  'customers cannot start AI chats directly'
);
select throws_ok(
  $$ delete from public.ai_chat_folders $$,
  '42501',
  null,
  'customers cannot delete chat folders directly'
);

reset role;

delete from public.ai_chat_folders where id = 'f01de000-0000-4000-8000-000000000001';
select results_eq(
  $$ select folder_id from public.ai_chats where title = 'A chat' $$,
  $$ values (null::uuid) $$,
  'deleting a folder keeps its chats, in no folder'
);

-- ---------------------------------------------------------------------------
-- Stripe: only the API reads or writes the copied ledger and its totals, currencies stay
-- apart, and disconnecting deletes the copies. Both organizations hold the same Stripe ids on
-- purpose.
-- ---------------------------------------------------------------------------
insert into public.connections (organization_id, provider, credentials_encrypted) values
  ('11111111-1111-4111-8111-111111111111', 'stripe', 'v1.secret-a-stripe'),
  ('22222222-2222-4222-8222-222222222222', 'stripe', 'v1.secret-b-stripe');

insert into public.stripe_transactions
  (organization_id, connection_id, transaction_id, category, currency, amount_minor, fee_minor,
   subscription_id, customer_id, occurred_at, synced_at)
  select c.organization_id, c.id, t.id, t.category, t.currency, t.amount, t.fee, t.sub, t.cus,
         t.at::timestamptz, now()
    from public.connections as c
   cross join (values
     ('txn_1', 'charge', 'USD', 10000, 320, 'sub_1', 'cus_1', '2026-11-20T10:00:00Z'),
     ('txn_2', 'charge', 'USD', 2500, 103, null, 'cus_2', '2026-11-20T10:00:00Z'),
     ('txn_3', 'refund', 'USD', -2500, 0, null, null, '2026-11-20T10:00:00Z'),
     ('txn_4', 'fee', 'USD', -500, 0, null, null, '2026-11-20T10:00:00Z'),
     ('txn_5', 'payout', 'USD', -7000, 0, null, null, '2026-11-20T10:00:00Z'),
     ('txn_6', 'charge', 'EUR', 4000, 146, null, 'cus_1', '2026-11-20T10:00:00Z'),
     ('txn_7', 'charge', 'USD', 1000, 59, null, 'cus_1', '2026-11-21T10:00:00Z')
   ) as t (id, category, currency, amount, fee, sub, cus, at)
   where c.provider = 'stripe';

insert into public.stripe_subscriptions
  (organization_id, connection_id, subscription_id, status, started_at, synced_at)
  select organization_id, id, 'sub_1', 'active', now(), now() from public.connections
   where provider = 'stripe';

select lives_ok(
  $$ insert into public.sync_runs
       (organization_id, connection_id, provider, automatic, status, finished_at)
     select organization_id, id, provider, true, 'succeeded', now() from public.connections
      where provider = 'stripe' $$,
  'a Stripe sync is recorded in the sync history'
);

insert into public.jobs (organization_id, kind) values
  ('11111111-1111-4111-8111-111111111111', 'stripe.sync');

select ok(
  exists (select 1 from public.claim_jobs('worker-stripe', 50, 60) where kind = 'stripe.sync'),
  'a worker claims a Stripe sync job'
);

select results_eq(
  $$ select * from public.stripe_revenue(
       '11111111-1111-4111-8111-111111111111', '2026-11-20T00:00:00Z', '2026-11-22T00:00:00Z') $$,
  $$ values
     (null::date, 'EUR', 1::bigint, 1::bigint, 4000::bigint, 0::bigint, 0::bigint, 146::bigint,
      3854::bigint, 0::bigint),
     (null::date, 'USD', 3::bigint, 2::bigint, 13500::bigint, 2500::bigint, 0::bigint,
      982::bigint, 10018::bigint, 10000::bigint),
     ('2026-11-20'::date, 'EUR', 1::bigint, 1::bigint, 4000::bigint, 0::bigint, 0::bigint,
      146::bigint, 3854::bigint, 0::bigint),
     ('2026-11-20'::date, 'USD', 2::bigint, 2::bigint, 12500::bigint, 2500::bigint, 0::bigint,
      923::bigint, 9077::bigint, 10000::bigint),
     ('2026-11-21'::date, 'USD', 1::bigint, 1::bigint, 1000::bigint, 0::bigint, 0::bigint,
      59::bigint, 941::bigint, 0::bigint) $$,
  'Stripe totals are one organization''s, per currency and day, without payouts'
);

select is_empty(
  $$ select * from public.stripe_revenue(
       '11111111-1111-4111-8111-111111111111', '2026-11-19T00:00:00Z', '2026-11-20T10:00:00Z') $$,
  'the end of a Stripe period is not included, and a period without payments has no rows'
);

select throws_ok(
  $$ insert into public.stripe_transactions
     select * from public.stripe_transactions where transaction_id = 'txn_1' $$,
  '23505',
  null,
  'a Stripe transaction is stored once per organization'
);

select throws_ok(
  $$ update public.stripe_transactions set customer_id = 'person@example.com' $$,
  '23514',
  null,
  'a Stripe customer id can never be an email address'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub": "aaaaaaaa-0000-4000-8000-000000000001", "role": "authenticated"}',
  true
);

select throws_ok(
  $$ select 1 from public.stripe_transactions $$,
  '42501',
  null,
  'customers cannot read Stripe transactions directly'
);

select throws_ok(
  $$ select 1 from public.stripe_subscriptions $$,
  '42501',
  null,
  'customers cannot read Stripe subscriptions directly'
);

select throws_ok(
  $$ select * from public.stripe_revenue(
       '22222222-2222-4222-8222-222222222222', now(), now()) $$,
  '42501',
  null,
  'customers cannot run the Stripe totals for an organization they name'
);

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select throws_ok(
  $$ select 1 from public.stripe_transactions $$,
  '42501',
  null,
  'anonymous visitors cannot read Stripe transactions'
);

select throws_ok(
  $$ select * from public.stripe_revenue(
       '11111111-1111-4111-8111-111111111111', now(), now()) $$,
  '42501',
  null,
  'anonymous visitors cannot run the Stripe totals'
);

reset role;

delete from public.connections
 where provider = 'stripe' and organization_id = '22222222-2222-4222-8222-222222222222';

select results_eq(
  $$ select distinct organization_id from public.stripe_transactions
     union all
     select organization_id from public.stripe_subscriptions $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid),
            ('11111111-1111-4111-8111-111111111111'::uuid) $$,
  'disconnecting Stripe deletes that organization''s copies and no others'
);

select * from finish();

rollback;
