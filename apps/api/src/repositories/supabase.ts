import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuditLogEntry, Organization, PaginationQuery, Profile } from '@adnest/shared';
import type { Page, Repositories } from './types';

const PROFILE_COLUMNS = 'id, organization_id, email, full_name, role, disabled_at, created_at';
const ORG_COLUMNS = 'id, name, created_at';
const AUDIT_COLUMNS =
  'id, organization_id, actor_id, action, target_type, target_id, metadata, created_at';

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
): Promise<Page<T>> {
  const { data, error, count } = await db
    .from(table)
    .select(columns, { count: 'exact' })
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
    },
    auditLog: {
      async insert(entry) {
        const { error } = await db.from('audit_log').insert(entry);
        if (error) fail('audit_log.insert', error);
      },
      list: (page) => listPage<AuditLogEntry>(db, 'audit_log', AUDIT_COLUMNS, page),
    },
    authAdmin: {
      async setBanned(userId, banned) {
        const { error } = await db.auth.admin.updateUserById(userId, {
          ban_duration: banned ? BAN_FOREVER : 'none',
        });
        if (error) fail('auth.setBanned', error);
      },
    },
  };
}
