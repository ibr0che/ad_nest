-- AI context record: what the model was given and what it answered, one row per AI call.
--
-- Written by the API with the service role right after the call's `ai_runs` row, only when
-- the server has AI_CONTEXT_RECORDING switched on and the organization is not opted out.
-- Holds the system prompt, the message AdNest built (account data the code worked out, the
-- knowledge entries and the owner's words) and the model's raw answer, so a call can be
-- replayed against another model or prompt and judged later. No shopper's personal data:
-- AdNest never reads Shopify customer fields. Postgres compresses large text values itself.
--
-- Rows are never changed; they go with their organization and are removed after the
-- retention period by the worker's daily housekeeping.
--
-- Admin-only: signed-in users cannot read it (no grant, row level security on, no policy).

create table public.ai_contexts (
  id uuid primary key default gen_random_uuid(),
  ai_run_id uuid not null unique references public.ai_runs (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  purpose text not null check (purpose ~ '^[a-z_]{1,40}$'),
  -- Raised in code (AI_PROMPT_VERSION) whenever the prompts or the data layout change.
  prompt_version integer not null check (prompt_version >= 1),
  system_prompt text not null,
  user_message text not null,
  -- Null when the model gave no answer (the provider failed).
  output jsonb,
  created_at timestamptz not null default now()
);

create index ai_contexts_organization_created_idx
  on public.ai_contexts (organization_id, created_at desc);
create index ai_contexts_created_at_idx on public.ai_contexts (created_at);

revoke all on public.ai_contexts from anon, authenticated;
grant select, insert, delete on public.ai_contexts to service_role;
alter table public.ai_contexts enable row level security;

-- Organizations whose AI calls are not recorded, set by an admin.
create table public.ai_context_opt_outs (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  opted_out_by uuid,
  created_at timestamptz not null default now()
);

revoke all on public.ai_context_opt_outs from anon, authenticated;
grant select, insert, delete on public.ai_context_opt_outs to service_role;
alter table public.ai_context_opt_outs enable row level security;

-- Which AI call proposed a request: links an AI proposal to its run (and so its context).
-- No foreign key: the run is recorded after its proposals are saved.
alter table public.approval_requests add column if not exists ai_run_id uuid;
create index if not exists approval_requests_ai_run_id_idx
  on public.approval_requests (ai_run_id) where ai_run_id is not null;
