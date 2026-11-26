-- Keyword changes: the approval queue now also holds changes to keywords
-- (pause / resume, bid, add, add a negative). They are proposals like any other:
-- nothing reaches Google Ads until an owner approves.
--
-- No new columns. The keyword a request is about travels inside `proposed`
-- ({ "keyword": { ad_group_id, ad_group_name, criterion_id, text, match_type } }),
-- so reading existing rows is unaffected. Only the two checks that list what a
-- request may be are widened.
--
-- "if exists": the live database turned out not to have approval_requests_json_shape
-- (most likely it was added to the first migration's file after that migration had been
-- applied; that has not been confirmed).
-- Dropping only what is there makes this apply on both; either way the checks below end
-- up in place. Existing rows are all campaign requests and satisfy them.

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
        'keyword.add_negative'
      )
    ),
  drop constraint if exists approval_requests_json_shape,
  -- The API reads these keys from every row, so a row without them must not exist.
  add constraint approval_requests_json_shape
    check (
      jsonb_typeof(proposed) = 'object'
      and proposed ?| array['daily_budget_micros', 'status', 'cpc_bid_micros', 'keyword']
      and jsonb_typeof(previous) = 'object'
      and previous ?& array['daily_budget_micros', 'status', 'currency']
    ),
  -- A keyword request always says which keyword; a campaign request never does.
  add constraint approval_requests_keyword_consistent
    check (
      (kind like 'keyword.%')
      = (proposed ? 'keyword' and jsonb_typeof(proposed -> 'keyword') = 'object')
    );
