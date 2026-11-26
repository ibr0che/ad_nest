-- AI suggestions: proposals written by the AI land in approval_requests like any
-- other proposal, and every call to the model is recorded in ai_runs.

-- ---------------------------------------------------------------------------
-- approval_requests: who proposed it, and (for the AI) why.
-- Existing rows were all proposed by people, hence the default.
-- ---------------------------------------------------------------------------
alter table public.approval_requests
  add column source text not null default 'person' check (source in ('person', 'ai')),
  add column reason text,
  add column evidence jsonb,
  -- evidence is a list of { label, value } or absent.
  add constraint approval_requests_evidence_shape
    check (evidence is null or jsonb_typeof(evidence) = 'array'),
  -- An AI suggestion always says why, and is never attributed to a person.
  add constraint approval_requests_ai_consistent
    check (source <> 'ai' or (reason is not null and requested_by is null));

-- ---------------------------------------------------------------------------
-- ai_runs: one row per call to the model, for cost tracking and debugging.
-- Holds counts and token usage only: no prompts, no replies, no secrets.
-- requested_by has no foreign key, like audit_log.actor_id.
-- ---------------------------------------------------------------------------
create table public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  requested_by uuid,
  purpose text not null check (purpose ~ '^[a-z_]{1,40}$'),
  model text not null,
  status text not null check (status in ('succeeded', 'failed')),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  proposals_created integer not null default 0 check (proposals_created >= 0),
  proposals_skipped integer not null default 0 check (proposals_skipped >= 0),
  error text,
  created_at timestamptz not null default now()
);

create index ai_runs_organization_id_created_at_idx
  on public.ai_runs (organization_id, created_at desc);

-- Same model as the other tables: signed-in users only read their own
-- organization's rows, anonymous users get nothing, writes go through the API.
revoke all on public.ai_runs from anon, authenticated;
grant select on public.ai_runs to authenticated;
grant select, insert on public.ai_runs to service_role;

alter table public.ai_runs enable row level security;

create policy "ai_runs: members read their own, admins read all"
  on public.ai_runs
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
