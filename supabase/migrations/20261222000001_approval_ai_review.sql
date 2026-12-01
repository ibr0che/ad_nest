-- A second model's look at a high-risk AI suggestion (apps/api/src/ai/proposalReview.ts).
-- Set by the API's code: AdNest's own risk level and triggers, and the reviewer's decision
-- and short reason (or UNAVAILABLE when the check could not run). It never approves
-- anything; when it asks for a person, Autopilot leaves the request to an owner.
-- Readable through the table's existing select grant (nothing secret in it).

alter table public.approval_requests
  add column if not exists ai_review jsonb;

alter table public.approval_requests
  drop constraint if exists approval_requests_ai_review_check;

alter table public.approval_requests
  add constraint approval_requests_ai_review_check
  check (
    ai_review is null
    or (jsonb_typeof(ai_review) = 'object' and source = 'ai')
  );
