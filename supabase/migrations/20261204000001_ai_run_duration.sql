-- How long each call to the AI model took, for the admin's AI usage page. Null for runs
-- recorded before this column existed. The API keeps working before this is applied: it
-- records the run without the duration.

alter table public.ai_runs
  add column if not exists duration_ms integer check (duration_ms is null or duration_ms >= 0);

create index if not exists ai_runs_created_at_idx on public.ai_runs (created_at desc);
