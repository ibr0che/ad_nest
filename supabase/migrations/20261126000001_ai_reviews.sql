-- Keeps what each AI review said, so the Approvals page can show the last one again
-- after a reload: the account summary and the suggestions that failed AdNest's checks.
-- Still no prompt and no raw reply.
alter table public.ai_runs
  add column summary text,
  -- A list of { campaign_name, why }.
  add column skipped jsonb not null default '[]',
  add constraint ai_runs_skipped_shape check (jsonb_typeof(skipped) = 'array');
