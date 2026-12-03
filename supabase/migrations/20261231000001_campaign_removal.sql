-- Deleting a campaign: the approval queue can now hold "delete this campaign in Google Ads"
-- (kind 'campaign.remove', proposed { "remove": true }). Removing a campaign in Google Ads is
-- permanent. Like every change it is applied only after approval (an owner's, or Autopilot's
-- when the owner switched that on), after a dry run, and read back.
--
-- Also the owner's two settings for it, in their own table so the other Autopilot settings
-- work whether or not this migration has been applied. No row: Autopilot never deletes, and
-- AdNest AI and Autopilot may only pick campaigns AdNest created.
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
        'campaign.remove',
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
      and proposed ?| array['daily_budget_micros', 'status', 'cpc_bid_micros', 'keyword', 'ad', 'campaign', 'remove']
      and jsonb_typeof(previous) = 'object'
      and previous ?& array['daily_budget_micros', 'status', 'currency']
    ),
  drop constraint if exists approval_requests_campaign_remove_consistent,
  -- A removal always says so, and nothing else does.
  add constraint approval_requests_campaign_remove_consistent
    check ((kind = 'campaign.remove') = coalesce(proposed -> 'remove' = 'true'::jsonb, false));

create table if not exists public.autopilot_removal_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  remove_wasteful_campaigns boolean not null default false,
  only_adnest_campaigns boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

revoke all on public.autopilot_removal_settings from anon, authenticated;
grant select on public.autopilot_removal_settings to authenticated;
grant select, insert, update on public.autopilot_removal_settings to service_role;

alter table public.autopilot_removal_settings enable row level security;

drop policy if exists "autopilot_removal_settings: members read their own, admins read all"
  on public.autopilot_removal_settings;
create policy "autopilot_removal_settings: members read their own, admins read all"
  on public.autopilot_removal_settings
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
