-- Three of Google's own judgements, copied by the background sync so AdNest AI can read them
-- for the owner's account instead of only explaining them:
-- - optimization score (0-1), for the account and for each campaign; Google sends none for
--   unscored accounts and campaigns;
-- - Search impression share over the last 30 days, and the share lost to budget and to rank.
--   Google reports a share under 10% as 0.0999 and a lost share over 90% as 0.9001;
-- - the Ad Strength of each enabled responsive search ad in the campaign.
--
-- Both tables keep their whole-table select grant, so the new columns need no grant of their own.

alter table public.google_account_status
  add column optimization_score numeric check (optimization_score between 0 and 1);

alter table public.google_campaign_states
  add column optimization_score numeric check (optimization_score between 0 and 1),
  add column search_impression_share numeric check (search_impression_share between 0 and 1),
  add column search_budget_lost_impression_share numeric
    check (search_budget_lost_impression_share between 0 and 1),
  add column search_rank_lost_impression_share numeric
    check (search_rank_lost_impression_share between 0 and 1),
  -- Google's AdStrength names (POOR, AVERAGE, GOOD, EXCELLENT, PENDING), one per ad.
  add column ad_strengths text[] not null default '{}'
    check (cardinality(ad_strengths) <= 500);
