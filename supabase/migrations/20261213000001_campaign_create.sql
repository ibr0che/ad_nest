-- Creating a campaign from a plan: the approval queue can now hold "create this Search
-- campaign in Google Ads" (kind 'campaign.create'). Like every change, nothing reaches Google
-- until an owner approves; the campaign is then created PAUSED in one all-or-nothing request,
-- after a dry run, and read back. Launching it is a separate, later step.
--
-- The campaign travels inside `proposed` as a copy of the plan
-- ({ "campaign": { plan_id, name, daily_budget_micros, bidding, geo_targets, ad_groups, … } }),
-- with the locations already resolved to Google's own location ids, so what is approved is
-- exactly what is sent. There is no AdNest campaign yet, so campaign_id is null.
--
-- "if exists" throughout: the live database has drifted from the migration files before.

alter table public.approval_requests
  drop constraint if exists approval_requests_kind_check,
  add constraint approval_requests_kind_check
    check (
      kind in (
        'campaign.set_daily_budget',
        'campaign.set_status',
        'campaign.create',
        'keyword.set_status',
        'keyword.set_bid',
        'keyword.add',
        'keyword.add_negative',
        'ad.create_rsa'
      )
    ),
  drop constraint if exists approval_requests_json_shape,
  add constraint approval_requests_json_shape
    check (
      jsonb_typeof(proposed) = 'object'
      and proposed ?| array['daily_budget_micros', 'status', 'cpc_bid_micros', 'keyword', 'ad', 'campaign']
      and jsonb_typeof(previous) = 'object'
      and previous ?& array['daily_budget_micros', 'status', 'currency']
    ),
  drop constraint if exists approval_requests_campaign_create_consistent,
  -- A create request always carries the campaign, names no existing campaign, and no other
  -- request carries a campaign.
  add constraint approval_requests_campaign_create_consistent
    check (
      (kind = 'campaign.create')
      = (proposed ? 'campaign' and jsonb_typeof(proposed -> 'campaign') = 'object')
      and (kind <> 'campaign.create' or campaign_id is null)
    );

-- A plan can now be waiting for approval ('proposed') or created in Google ('created').
alter table public.campaign_plans
  drop constraint if exists campaign_plans_status_check,
  add constraint campaign_plans_status_check
    check (status in ('draft', 'proposed', 'created', 'discarded')),
  add column if not exists approval_request_id uuid,
  -- The campaign's resource name in Google once created: customers/{c}/campaigns/{id}.
  add column if not exists google_resource_name text
    check (google_resource_name is null or google_resource_name ~ '^customers/[0-9]+/campaigns/[0-9]+$');
