-- change_actions: every attempt to apply an approved change in an ad platform (Google Ads):
-- what the platform had just before, what was sent, whether reading it back confirmed it,
-- and the error when it failed. Kept like the audit log: rows are never deleted, and a
-- finished row never changes.
--
-- It is also the lock that stops one approved change being sent twice at the same moment
-- (two owners pressing Approve together, a double click): only one attempt per request can
-- be `executing` at a time (the partial unique index below). An attempt left `executing`
-- by a crash is marked `abandoned` by the next attempt after a few minutes; the next
-- attempt reads the platform first, so it never applies a change twice.
--
-- organization_id, approval_request_id and campaign_id have no foreign keys, like
-- audit_log.organization_id: a foreign key would make deleting an organization update or
-- delete these rows, which the triggers below refuse.

create table public.change_actions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  approval_request_id uuid not null,
  campaign_id uuid,
  kind text not null check (char_length(kind) between 1 and 60),
  provider text not null check (provider in ('google_ads')),
  -- The owner who approved it.
  executed_by uuid,
  status text not null default 'executing'
    check (status in ('executing', 'succeeded', 'failed', 'abandoned')),
  -- The platform already had the proposed value, so nothing was sent.
  already_applied boolean,
  -- Reading the platform back after the change showed the proposed value.
  verified boolean not null default false,
  -- The platform's values just before the change (no secrets: ids, status, amounts).
  previous_state jsonb,
  -- The operations sent; null when nothing was sent.
  request jsonb,
  -- A sentence for the customer; the technical detail is only in the server log.
  error text check (error is null or char_length(error) <= 600),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint change_actions_finished_when_done
    check ((status = 'executing') = (finished_at is null)),
  constraint change_actions_verified_only_on_success
    check (not verified or status = 'succeeded')
);

create unique index change_actions_one_in_flight
  on public.change_actions (approval_request_id)
  where status = 'executing';

create index change_actions_organization_id_started_at_idx
  on public.change_actions (organization_id, started_at desc);

create index change_actions_approval_request_id_idx
  on public.change_actions (approval_request_id);

revoke all on public.change_actions from anon, authenticated;
grant select on public.change_actions to authenticated;
grant select, insert, update on public.change_actions to service_role;

alter table public.change_actions enable row level security;

create policy "change_actions: members read their own, admins read all"
  on public.change_actions
  for select
  to authenticated
  using (
    organization_id = (select private.current_organization_id())
    or (select private.is_admin())
  );

-- Never deleted. An attempt can be finished once (executing -> succeeded / failed /
-- abandoned), and nothing about what it was for can change.
create or replace function private.guard_change_action()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'change_actions rows cannot be removed: % is not allowed', tg_op
      using errcode = 'insufficient_privilege';
  end if;
  if old.status <> 'executing' then
    raise exception 'a finished change action cannot change'
      using errcode = 'insufficient_privilege';
  end if;
  if new.id <> old.id
     or new.organization_id <> old.organization_id
     or new.approval_request_id <> old.approval_request_id
     or new.campaign_id is distinct from old.campaign_id
     or new.kind <> old.kind
     or new.provider <> old.provider
     or new.executed_by is distinct from old.executed_by
     or new.started_at <> old.started_at then
    raise exception 'what a change action was for cannot change'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger change_actions_guard_update_delete
  before update or delete on public.change_actions
  for each row execute function private.guard_change_action();

create trigger change_actions_no_truncate
  before truncate on public.change_actions
  for each statement execute function private.guard_change_action();
