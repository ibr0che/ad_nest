import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AuditLogEntry,
  BudgetSettings,
  Organization,
  PaginationQuery,
  Profile,
} from '@adnest/shared';
import {
  EmailAlreadyRegisteredError,
  InviteEmailRateLimitedError,
  InviteEmailRejectedError,
  type Page,
  type Repositories,
} from './types';

const PROFILE_COLUMNS =
  'id, organization_id, email, full_name, role, org_role, disabled_at, created_at';
const ORG_COLUMNS = 'id, name, created_at';
const AUDIT_COLUMNS =
  'id, organization_id, actor_id, action, target_type, target_id, metadata, created_at';
const BUDGET_COLUMNS =
  'organization_id, currency, monthly_budget_micros, daily_cap_micros, alert_thresholds, updated_by, updated_at';

/** ~100 years: Supabase has no "forever" ban, so use a duration that is effectively permanent. */
const BAN_FOREVER = '876000h';

function fail(operation: string, error: { message: string }): never {
  throw new Error(`Database error during ${operation}: ${error.message}`);
}

async function listPage<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  { limit, offset }: PaginationQuery,
  organizationId?: string,
): Promise<Page<T>> {
  let query = db.from(table).select(columns, { count: 'exact' });
  if (organizationId !== undefined) query = query.eq('organization_id', organizationId);
  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) fail(`${table}.list`, error);
  return { data: (data ?? []) as T[], total: count ?? 0 };
}

async function findById<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  id: string,
): Promise<T | null> {
  const { data, error } = await db.from(table).select(columns).eq('id', id).maybeSingle();
  if (error) fail(`${table}.findById`, error);
  return (data as T | null) ?? null;
}

export function createSupabaseRepositories(db: SupabaseClient): Repositories {
  return {
    profiles: {
      findById: (id) => findById<Profile>(db, 'profiles', PROFILE_COLUMNS, id),
      list: (page) => listPage<Profile>(db, 'profiles', PROFILE_COLUMNS, page),
      listByOrganization: (organizationId, page) =>
        listPage<Profile>(db, 'profiles', PROFILE_COLUMNS, page, organizationId),
      async countByOrganization(organizationId) {
        const { count, error } = await db
          .from('profiles')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', organizationId);
        if (error) fail('profiles.countByOrganization', error);
        return count ?? 0;
      },
      async countOwners(organizationId) {
        const { count, error } = await db
          .from('profiles')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', organizationId)
          .eq('org_role', 'owner')
          .is('disabled_at', null);
        if (error) fail('profiles.countOwners', error);
        return count ?? 0;
      },
      async update(id, patch) {
        const { data, error } = await db
          .from('profiles')
          .update(patch)
          .eq('id', id)
          .select(PROFILE_COLUMNS)
          .single();
        if (error) fail('profiles.update', error);
        return data as Profile;
      },
    },
    organizations: {
      findById: (id) => findById<Organization>(db, 'organizations', ORG_COLUMNS, id),
      list: (page) => listPage<Organization>(db, 'organizations', ORG_COLUMNS, page),
      async create(name) {
        const { data, error } = await db
          .from('organizations')
          .insert({ name })
          .select(ORG_COLUMNS)
          .single();
        if (error) fail('organizations.create', error);
        return data as Organization;
      },
      async delete(id) {
        const { error } = await db.from('organizations').delete().eq('id', id);
        if (error) fail('organizations.delete', error);
      },
    },
    auditLog: {
      async insert(entry) {
        const { error } = await db.from('audit_log').insert(entry);
        if (error) fail('audit_log.insert', error);
      },
      list: (page) => listPage<AuditLogEntry>(db, 'audit_log', AUDIT_COLUMNS, page),
      listByOrganization: (organizationId, page) =>
        listPage<AuditLogEntry>(db, 'audit_log', AUDIT_COLUMNS, page, organizationId),
    },
    budgets: {
      async findByOrganization(organizationId) {
        const { data, error } = await db
          .from('budget_settings')
          .select(BUDGET_COLUMNS)
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('budget_settings.findByOrganization', error);
        return (data as BudgetSettings | null) ?? null;
      },
      async upsert(organizationId, settings, updatedBy) {
        const { data, error } = await db
          .from('budget_settings')
          .upsert(
            {
              organization_id: organizationId,
              ...settings,
              updated_by: updatedBy,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'organization_id' },
          )
          .select(BUDGET_COLUMNS)
          .single();
        if (error) fail('budget_settings.upsert', error);
        return data as BudgetSettings;
      },
    },
    authAdmin: {
      async setBanned(userId, banned) {
        const { error } = await db.auth.admin.updateUserById(userId, {
          ban_duration: banned ? BAN_FOREVER : 'none',
        });
        if (error) fail('auth.setBanned', error);
      },
      async inviteUser({ email, fullName, redirectTo }) {
        const { data, error } = await db.auth.admin.inviteUserByEmail(email, {
          data: fullName ? { full_name: fullName } : {},
          redirectTo,
        });
        if (error) {
          if (error.code === 'email_exists' || error.code === 'user_already_exists') {
            throw new EmailAlreadyRegisteredError();
          }
          if (error.code === 'over_email_send_rate_limit') {
            throw new InviteEmailRateLimitedError();
          }
          if (error.code === 'email_address_invalid') {
            throw new InviteEmailRejectedError('invalid');
          }
          if (error.code === 'email_address_not_authorized') {
            throw new InviteEmailRejectedError('not_authorized');
          }
          fail('auth.inviteUser', error);
        }
        return data.user.id;
      },
    },
  };
}
