-- Removes uploaded ad reports (Meta / TikTok figures read from CSV files an owner uploaded),
-- ahead of real API connections to those platforms (the owner, 2026-12-01).
--
-- Deletes for good: every uploaded figure and upload record (ad_report_days,
-- ad_report_uploads), the function that stored them (replace_ad_report), and the mark on AI
-- suggestions that leaned on those figures (approval_requests.other_platforms).
--
-- Kept: the audit log's "ad_report.uploaded" / "ad_report.removed" entries (the log is
-- append-only), and the suggestions themselves.

-- A suggestion marked as leaning on uploaded figures was never applied by Autopilot. The mark
-- goes with the column, so any such suggestion still waiting is first handed to a person
-- through its second-check record, which Autopilot also respects. Nothing is decided here.
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'approval_requests'
       and column_name = 'other_platforms'
  ) then
    update public.approval_requests
       set ai_review = coalesce(
             ai_review,
             jsonb_build_object(
               'decision', 'UNAVAILABLE',
               'risk', 'HIGH',
               'reviewer_risk', null,
               'triggers', jsonb_build_array('other_platform_figures'),
               'reason', 'This suggestion relied on uploaded Meta or TikTok figures, which AdNest no longer keeps.',
               'model', null
             )
           ) || jsonb_build_object('requires_human_review', true)
     where status = 'pending'
       and other_platforms is not null;
  end if;
end $$;

alter table public.approval_requests
  drop constraint if exists approval_requests_other_platforms_check;

alter table public.approval_requests
  drop column if exists other_platforms;

drop function if exists public.replace_ad_report(uuid, jsonb, jsonb);

-- ad_report_days refers to ad_report_uploads, so it goes first. Their policies, indexes and
-- grants go with them.
drop table if exists public.ad_report_days;
drop table if exists public.ad_report_uploads;
