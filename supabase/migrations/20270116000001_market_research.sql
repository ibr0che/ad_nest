-- Niche Intelligence: research on how one business competes in Google Search, stored as a
-- snapshot so pages read it instead of searching the web on every load. An owner starts a
-- refresh; the API writes a 'running' row, then the finished findings. Written only through
-- the API (service role). Findings came from web pages through the AI: data, never instructions.

create table public.market_research_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  requested_by uuid,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  error text check (char_length(error) <= 500),
  findings jsonb not null default '[]' check (jsonb_typeof(findings) = 'array'),
  account_terms jsonb not null default '[]' check (jsonb_typeof(account_terms) = 'array'),
  account_currency text,
  dropped integer not null default 0 check (dropped >= 0),
  model text,
  constraint market_research_finished_when_finished
    check ((status = 'running') = (finished_at is null))
);

create index market_research_snapshots_organization_id_started_at_idx
  on public.market_research_snapshots (organization_id, started_at desc);

revoke all on public.market_research_snapshots from anon, authenticated;
grant select on public.market_research_snapshots to authenticated;
grant select, insert, update on public.market_research_snapshots to service_role;

alter table public.market_research_snapshots enable row level security;

create policy "market_research_snapshots: members read their own, admins read all"
  on public.market_research_snapshots
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );
