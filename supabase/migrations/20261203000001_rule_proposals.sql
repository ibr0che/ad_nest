-- Proposals from AdNest's own rules (stock- and contribution-aware budget cuts, worked out
-- by code in apps/api/src/rules/). They wait in approval_requests like every other change
-- and are never applied without an owner's approval.
--
-- `source` gains 'rule'. Like an AI suggestion, a rule's proposal always says why and is
-- never attributed to a person. Written with `if exists` because the live database has
-- drifted from the migration files before.

alter table public.approval_requests
  drop constraint if exists approval_requests_source_check;

alter table public.approval_requests
  add constraint approval_requests_source_check
  check (source in ('person', 'ai', 'rule'));

alter table public.approval_requests
  drop constraint if exists approval_requests_rule_consistent;

alter table public.approval_requests
  add constraint approval_requests_rule_consistent
  check (source <> 'rule' or (reason is not null and requested_by is null));
