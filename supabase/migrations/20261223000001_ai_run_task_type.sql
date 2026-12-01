-- Which model role each AI call ran on (apps/api/src/lib/ai/models.ts). Internal, like the
-- estimated cost: customers' column grant on ai_runs leaves it out. Older rows stay null.

alter table public.ai_runs
  add column if not exists task_type text;

alter table public.ai_runs
  drop constraint if exists ai_runs_task_type_check;

alter table public.ai_runs
  add constraint ai_runs_task_type_check
  check (
    task_type is null
    or task_type in ('ROUTINE_ANALYSIS', 'COMPLEX_ANALYSIS', 'HIGH_RISK_REVIEW')
  );
