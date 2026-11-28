-- Putting an ad draft live: the approval queue can now hold "create this responsive search
-- ad in Google Ads" (kind 'ad.create_rsa'). Like every change, nothing reaches Google until
-- an owner approves; the ad is then created paused, checked, dry-run and read back.
--
-- The ad travels inside `proposed` as a copy of the draft
-- ({ "ad": { ad_draft_id, ad_group_id, ad_group_name, headlines, descriptions, path1,
-- path2, final_url } }), so what is approved is exactly what was proposed.
--
-- "if exists" throughout: the live database has drifted from the migration files before.

alter table public.approval_requests
  drop constraint if exists approval_requests_kind_check,
  add constraint approval_requests_kind_check
    check (
      kind in (
        'campaign.set_daily_budget',
        'campaign.set_status',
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
      and proposed ?| array['daily_budget_micros', 'status', 'cpc_bid_micros', 'keyword', 'ad']
      and jsonb_typeof(previous) = 'object'
      and previous ?& array['daily_budget_micros', 'status', 'currency']
    ),
  drop constraint if exists approval_requests_ad_consistent,
  -- An ad request always carries the ad; no other request does.
  add constraint approval_requests_ad_consistent
    check ((kind like 'ad.%') = (proposed ? 'ad' and jsonb_typeof(proposed -> 'ad') = 'object'));

-- A draft can now be waiting for approval ('proposed') or created in Google ('live').
alter table public.ad_drafts
  drop constraint if exists ad_drafts_status_check,
  add constraint ad_drafts_status_check
    check (status in ('draft', 'proposed', 'live', 'discarded')),
  add column if not exists approval_request_id uuid,
  -- The ad's resource name in Google once live: customers/{c}/adGroupAds/{adGroup}~{ad}.
  add column if not exists google_resource_name text
    check (google_resource_name is null or google_resource_name ~ '^customers/[0-9]+/adGroupAds/[0-9]+~[0-9]+$');
