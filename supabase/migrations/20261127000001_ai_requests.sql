-- Typed requests to the AI ("Ask the AI" on the Approvals page).
-- The owner's own words are kept with the run, so the page can show the
-- conversation again later. The AI's answer goes in the existing `summary`
-- column. Still no prompts (the account data sent to the model) and no secrets.
alter table public.ai_runs
  add column request text,
  add constraint ai_runs_request_length
    check (request is null or char_length(request) between 1 and 500);
