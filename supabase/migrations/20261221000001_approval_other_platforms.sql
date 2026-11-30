-- AI suggestions that lean on figures from uploaded Meta / TikTok reports. Set by the API's
-- code, never by the model's word; Autopilot never applies such a request. Holds the
-- platforms relied on and the change the owner would make themselves on that platform.
-- Readable through the table's existing select grant (nothing secret in it).

alter table public.approval_requests
  add column if not exists other_platforms jsonb;

alter table public.approval_requests
  drop constraint if exists approval_requests_other_platforms_check;

alter table public.approval_requests
  add constraint approval_requests_other_platforms_check
  check (
    other_platforms is null
    or (jsonb_typeof(other_platforms) = 'object' and source = 'ai')
  );
