-- Pausing and resuming an ad group in an existing campaign: the approval queue can now hold
-- kind 'ad_group.set_status', proposed { "status": "paused" | "enabled", "ad_group": {...} }.
-- Like every change it is applied only after approval, checked against the ad group's live
-- status, dry-run, sent and read back. The JSON shape check already accepts it ("status").
--
-- "if exists": the live database has drifted from the migration files before.

alter table public.approval_requests
  drop constraint if exists approval_requests_kind_check,
  add constraint approval_requests_kind_check
    check (
      kind in (
        'campaign.set_daily_budget',
        'campaign.set_status',
        'campaign.create',
        'campaign.remove',
        'keyword.set_status',
        'keyword.set_bid',
        'keyword.add',
        'keyword.add_negative',
        'ad.create_rsa',
        'ad.set_status',
        'ad_group.set_status'
      )
    );
