-- Team members, customer-visible activity, and deletable organizations.

-- ---------------------------------------------------------------------------
-- audit_log.organization_id no longer references organizations.
--
-- The audit log is append-only, so a foreign key made any organization with
-- history impossible to delete (RESTRICT blocks it, and SET NULL would be an
-- UPDATE, which the append-only trigger rejects). Like actor_id, the column
-- now simply keeps the id so history survives the organization.
-- ---------------------------------------------------------------------------
alter table public.audit_log drop constraint if exists audit_log_organization_id_fkey;

-- ---------------------------------------------------------------------------
-- Additional read policies. Policies for the same command are combined with OR,
-- so these widen access without touching the existing ones.
-- ---------------------------------------------------------------------------

-- Members of an organization can see each other (the Team list).
create policy "profiles: members read their organization"
  on public.profiles
  for select
  to authenticated
  using (organization_id = (select private.current_organization_id()));

-- Members can read their own organization's history (the Activity page).
create policy "audit_log: members read their organization"
  on public.audit_log
  for select
  to authenticated
  using (organization_id = (select private.current_organization_id()));
