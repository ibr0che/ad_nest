import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AiExchange,
  AiReview,
  ApprovalRequest,
  AuditLogEntry,
  BudgetSettings,
  Campaign,
  Connection,
  Product,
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
const CAMPAIGN_COLUMNS =
  'id, organization_id, source, external_id, name, status, currency, daily_budget_micros, spend_month_micros, clicks_month, conversions_month, synced_at, created_at';
const APPROVAL_COLUMNS =
  'id, organization_id, campaign_id, campaign_name, kind, proposed, previous, note, source, reason, evidence, status, requested_by, decided_by, decided_at, decision_note, created_at';
/** Deliberately without credentials_encrypted. */
const CONNECTION_COLUMNS =
  'id, organization_id, provider, status, external_account_id, account_name, pending_account_ids, account_options, login_account_id, connected_by, last_synced_at, connected_at, updated_at';
const PRODUCT_COLUMNS =
  'id, organization_id, source, external_id, title, status, currency, price_micros, total_inventory, source_updated_at, synced_at, created_at';
/** Rows per write, so one large catalogue does not become one enormous request. */
const WRITE_CHUNK = 500;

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
      async findByEmail(email) {
        const { data, error } = await db
          .from('profiles')
          .select(PROFILE_COLUMNS)
          .eq('email', email)
          .limit(1)
          .maybeSingle();
        if (error) fail('profiles.findByEmail', error);
        return (data as Profile | null) ?? null;
      },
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
      async rename(id, name) {
        const { data, error } = await db
          .from('organizations')
          .update({ name })
          .eq('id', id)
          .select(ORG_COLUMNS)
          .single();
        if (error) fail('organizations.rename', error);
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
    campaigns: {
      async listByOrganization(organizationId, { limit, offset }) {
        const { data, error, count } = await db
          .from('campaigns')
          .select(CAMPAIGN_COLUMNS, { count: 'exact' })
          .eq('organization_id', organizationId)
          // By name, then id: a stable order even when rows were created in one statement.
          .order('name', { ascending: true })
          .order('id', { ascending: true })
          .range(offset, offset + limit - 1);
        if (error) fail('campaigns.list', error);
        return { data: (data ?? []) as Campaign[], total: count ?? 0 };
      },
      findById: (id) => findById<Campaign>(db, 'campaigns', CAMPAIGN_COLUMNS, id),
      async deleteStale(organizationId, source, syncedBefore) {
        const { error } = await db
          .from('campaigns')
          .delete()
          .eq('organization_id', organizationId)
          .eq('source', source)
          .lt('synced_at', syncedBefore);
        if (error) fail('campaigns.deleteStale', error);
      },
      async deleteBySource(organizationId, source) {
        const { error } = await db
          .from('campaigns')
          .delete()
          .eq('organization_id', organizationId)
          .eq('source', source);
        if (error) fail('campaigns.deleteBySource', error);
      },
      async upsertMany(organizationId, campaigns, syncedAt) {
        if (campaigns.length === 0) return 0;
        const synced_at = syncedAt ?? new Date().toISOString();
        const { data, error } = await db
          .from('campaigns')
          .upsert(
            campaigns.map((campaign) => ({
              ...campaign,
              organization_id: organizationId,
              synced_at,
            })),
            { onConflict: 'organization_id,source,external_id' },
          )
          .select('id');
        if (error) fail('campaigns.upsertMany', error);
        return data?.length ?? 0;
      },
      async update(id, patch) {
        const { data, error } = await db
          .from('campaigns')
          .update(patch)
          .eq('id', id)
          .select(CAMPAIGN_COLUMNS)
          .single();
        if (error) fail('campaigns.update', error);
        return data as Campaign;
      },
    },
    approvals: {
      async listByOrganization(organizationId, { limit, offset, state }) {
        let query = db
          .from('approval_requests')
          .select(APPROVAL_COLUMNS, { count: 'exact' })
          .eq('organization_id', organizationId);
        if (state === 'pending') query = query.eq('status', 'pending');
        if (state === 'decided') query = query.neq('status', 'pending');
        const { data, error, count } = await query
          .order('created_at', { ascending: false })
          .range(offset, offset + limit - 1);
        if (error) fail('approval_requests.list', error);
        return { data: (data ?? []) as ApprovalRequest[], total: count ?? 0 };
      },
      findById: (id) => findById<ApprovalRequest>(db, 'approval_requests', APPROVAL_COLUMNS, id),
      async create(request) {
        const { data, error } = await db
          .from('approval_requests')
          .insert(request)
          .select(APPROVAL_COLUMNS)
          .single();
        if (error) fail('approval_requests.create', error);
        return data as ApprovalRequest;
      },
      async decide(id, decision) {
        const { data, error } = await db
          .from('approval_requests')
          .update({ ...decision, decided_at: new Date().toISOString() })
          .eq('id', id)
          // Only a request that is still pending can be decided.
          .eq('status', 'pending')
          .select(APPROVAL_COLUMNS)
          .maybeSingle();
        if (error) fail('approval_requests.decide', error);
        return (data as ApprovalRequest | null) ?? null;
      },
    },
    connections: {
      async listByOrganization(organizationId) {
        const { data, error } = await db
          .from('connections')
          .select(CONNECTION_COLUMNS)
          .eq('organization_id', organizationId)
          .order('connected_at', { ascending: true });
        if (error) fail('connections.listByOrganization', error);
        return (data ?? []) as Connection[];
      },
      async listByProvider(provider) {
        const { data, error } = await db
          .from('connections')
          .select(CONNECTION_COLUMNS)
          .eq('provider', provider);
        if (error) fail('connections.listByProvider', error);
        return (data ?? []) as Connection[];
      },
      async findByProvider(organizationId, provider) {
        const { data, error } = await db
          .from('connections')
          .select(CONNECTION_COLUMNS)
          .eq('organization_id', organizationId)
          .eq('provider', provider)
          .maybeSingle();
        if (error) fail('connections.findByProvider', error);
        return (data as Connection | null) ?? null;
      },
      async upsert(organizationId, connection) {
        const now = new Date().toISOString();
        const { data, error } = await db
          .from('connections')
          .upsert(
            { ...connection, organization_id: organizationId, connected_at: now, updated_at: now },
            { onConflict: 'organization_id,provider' },
          )
          .select(CONNECTION_COLUMNS)
          .single();
        if (error) fail('connections.upsert', error);
        return data as Connection;
      },
      async setAccount(id, account) {
        const { data, error } = await db
          .from('connections')
          .update({ ...account, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select(CONNECTION_COLUMNS)
          .single();
        if (error) fail('connections.setAccount', error);
        return data as Connection;
      },
      async getCredentials(id) {
        const { data, error } = await db
          .from('connections')
          .select('credentials_encrypted')
          .eq('id', id)
          .maybeSingle();
        if (error) fail('connections.getCredentials', error);
        return (
          (data as { credentials_encrypted: string | null } | null)?.credentials_encrypted ?? null
        );
      },
      async setCredentials(id, credentialsEncrypted) {
        const { error } = await db
          .from('connections')
          .update({
            credentials_encrypted: credentialsEncrypted,
            updated_at: new Date().toISOString(),
          })
          .eq('id', id);
        if (error) fail('connections.setCredentials', error);
      },
      async setStatus(id, status) {
        const { error } = await db
          .from('connections')
          .update({ status, updated_at: new Date().toISOString() })
          .eq('id', id);
        if (error) fail('connections.setStatus', error);
      },
      async markSynced(id, syncedAt) {
        const { error } = await db
          .from('connections')
          .update({ last_synced_at: syncedAt, status: 'connected', updated_at: syncedAt })
          .eq('id', id);
        if (error) fail('connections.markSynced', error);
      },
      async delete(id) {
        const { error } = await db.from('connections').delete().eq('id', id);
        if (error) fail('connections.delete', error);
      },
    },
    products: {
      async listByOrganization(organizationId, { limit, offset }) {
        const { data, error, count } = await db
          .from('products')
          .select(PRODUCT_COLUMNS, { count: 'exact' })
          .eq('organization_id', organizationId)
          .order('title', { ascending: true })
          .order('id', { ascending: true })
          .range(offset, offset + limit - 1);
        if (error) fail('products.list', error);
        return { data: (data ?? []) as Product[], total: count ?? 0 };
      },
      async upsertMany(organizationId, products, syncedAt) {
        for (let start = 0; start < products.length; start += WRITE_CHUNK) {
          const rows = products.slice(start, start + WRITE_CHUNK).map((product) => ({
            ...product,
            organization_id: organizationId,
            synced_at: syncedAt,
          }));
          const { error } = await db
            .from('products')
            .upsert(rows, { onConflict: 'organization_id,source,external_id' });
          if (error) fail('products.upsertMany', error);
        }
      },
      async deleteStale(organizationId, source, syncedBefore) {
        const { error } = await db
          .from('products')
          .delete()
          .eq('organization_id', organizationId)
          .eq('source', source)
          .lt('synced_at', syncedBefore);
        if (error) fail('products.deleteStale', error);
      },
      async deleteBySource(organizationId, source) {
        const { error } = await db
          .from('products')
          .delete()
          .eq('organization_id', organizationId)
          .eq('source', source);
        if (error) fail('products.deleteBySource', error);
      },
    },
    aiRuns: {
      async insert(run) {
        const { error } = await db.from('ai_runs').insert(run);
        if (error) fail('ai_runs.insert', error);
      },
      async findLatestReview(organizationId, purpose) {
        const { data, error } = await db
          .from('ai_runs')
          .select('created_at, model, summary, skipped, proposals_created')
          .eq('organization_id', organizationId)
          .eq('purpose', purpose)
          .eq('status', 'succeeded')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) fail('ai_runs.findLatestReview', error);
        return (data as AiReview | null) ?? null;
      },
      async listRequests(organizationId, purpose, limit) {
        const { data, error } = await db
          .from('ai_runs')
          .select('created_at, model, request, answer:summary, skipped, proposals_created')
          .eq('organization_id', organizationId)
          .eq('purpose', purpose)
          .eq('status', 'succeeded')
          .not('request', 'is', null)
          .order('created_at', { ascending: false })
          .limit(limit);
        if (error) fail('ai_runs.listRequests', error);
        return (data ?? []) as AiExchange[];
      },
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
