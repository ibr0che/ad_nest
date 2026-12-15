import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AutopilotSettings,
  AutopilotRemoval,
  AutopilotWriting,
  LimitKey,
  UsageFeature,
  AiChat,
  AiChatFolder,
  AiExchange,
  ApprovalRequest,
  AuditLogEntry,
  BudgetSettings,
  BusinessProfile,
  Campaign,
  ChangeAttempt,
  Connection,
  Product,
  Organization,
  PaginationQuery,
  ExternalEvent,
  Profile,
  SyncRun,
  EntitlementOverride,
  Subscription,
  TikTokAdAccount,
  TikTokGrant,
} from '@adnest/shared';
import { AVATAR_BUCKET } from '@adnest/shared';
import type { OrderFacts, VariantFacts } from '../metrics/business';
import type { CatalogProduct, ProductDay, ProductLink } from '../metrics/productMapping';
import type { AiRunFacts, MachineProposalFacts } from '../metrics/aiUsage';
import {
  EmailAlreadyRegisteredError,
  InviteEmailRateLimitedError,
  InviteEmailRejectedError,
  type DailyMetrics,
  type Job,
  type NewProductVariant,
  type ProductDetails,
  type ProductWithHandle,
  type StoredAdDraft,
  type StoredLandingPage,
  type Page,
  type Repositories,
  type KeywordDataRepository,
  type AccountSignalRepository,
  type CampaignPlanRepository,
  type StoredCampaignPlan,
  type StoredAccountStatus,
  type StoredCampaignState,
  type StoredConversionAction,
  type StoredRecommendation,
  type KeywordDay,
  type SearchTermDay,
  type StoredAdGroup,
  type StoredKeyword,
  type AiCostFacts,
  type LimitEvent,
  type ShopifyStoreLogRow,
  type SubscriptionChange,
  type ApprovalEmailSettings,
  type ExternalEventFacts,
  type StoredOAuthCode,
  type StoredOAuthGrant,
  type StoredOAuthToken,
  type MetaGrant,
  type StripeRevenueRow,
  type MetaDataDeletionRequest,
  type AiSavedChat,
  type AiSavedExchange,
} from './types';

const AI_CHAT_FOLDER_COLUMNS = 'id, name, created_at';
const AI_CHAT_COLUMNS = 'id, folder_id, title, archived_at, last_message_at, created_at';
const AI_SAVED_CHAT_COLUMNS = 'id, organization_id, saved_by, exchanges, created_at';

// Never the key hash: nothing reads it back.
/** What the API reads of a connection, a code and a token: never a hash. */
const OAUTH_GRANT_COLUMNS =
  'id, organization_id, client_id, authorized_by, scopes, created_at, last_used_at, revoked_at';
const OAUTH_CODE_COLUMNS =
  'organization_id, user_id, client_id, redirect_uri, scopes, code_challenge, expires_at, used_at, grant_id';
const OAUTH_TOKEN_COLUMNS = 'id, grant_id, kind, expires_at, superseded_at';
// Never the customer hash or the click id.
const EXTERNAL_EVENT_COLUMNS =
  'id, type, source_app, external_id, occurred_at, received_at, amount_micros, currency, quantity, sku, title, has_customer, attribution, campaign_id, utm_source, utm_medium, utm_campaign';

const PROFILE_COLUMNS =
  'id, organization_id, email, full_name, role, org_role, disabled_at, avatar_path, created_at';
const ORG_COLUMNS = 'id, name, created_at';
const SHOPIFY_STORE_COLUMNS =
  'id, organization_id, shop, first_connected_at, last_connected_at, times_connected, last_connected_by, disconnected_at';
const AUDIT_COLUMNS =
  'id, organization_id, actor_id, action, target_type, target_id, metadata, created_at';
const BUSINESS_PROFILE_COLUMNS =
  'organization_id, business_type, industry, website, website_text, website_read_at, offering, target_customer, primary_goal, conversion_definition, locations_served, currency, monthly_ad_budget_micros, average_order_value_micros, gross_margin_pct, customer_lifetime_value_micros, seasonality, competitors, updated_by, updated_at';
const BUDGET_COLUMNS =
  'organization_id, currency, monthly_budget_micros, daily_cap_micros, alert_thresholds, updated_by, updated_at';
const CAMPAIGN_COLUMNS =
  'id, organization_id, source, external_id, name, status, currency, daily_budget_micros, spend_month_micros, clicks_month, conversions_month, synced_at, created_at';
const APPROVAL_COLUMNS =
  'id, organization_id, campaign_id, campaign_name, kind, proposed, previous, note, source, reason, evidence, ai_review, status, requested_by, decided_by, decided_at, decision_note, decided_mode, autopilot, created_at';
/** Deliberately without credentials_encrypted. */
const CONNECTION_COLUMNS =
  'id, organization_id, provider, status, external_account_id, account_name, pending_account_ids, account_options, login_account_id, connected_by, last_synced_at, connected_at, updated_at';
const PRODUCT_COLUMNS =
  'id, organization_id, source, external_id, title, status, currency, price_micros, total_inventory, source_updated_at, synced_at, created_at';
/** Rows per write, so one large catalogue does not become one enormous request. */
const WRITE_CHUNK = 500;
/** Rows per read when reading everything: Supabase answers at most 1,000 rows a request. */
const READ_PAGE = 1000;

const SUBSCRIPTION_COLUMNS =
  'organization_id, plan_id, status, current_period_start, current_period_end, scheduled_plan_id, scheduled_change_at, updated_by, updated_at';
const OVERRIDE_COLUMNS =
  'id, organization_id, kind, capability, limit_key, limit_value, starts_at, ends_at, reason, created_by, created_at';
const SYNC_RUN_COLUMNS =
  'connection_id, provider, automatic, status, records, error, started_at, finished_at';
const METRICS_COLUMNS =
  'campaign_id, date, impressions, clicks, cost_micros, conversions, conversion_value_micros';
const LANDING_PAGE_COLUMNS =
  'id, organization_id, product_id, concept, content, target_url, status, model, created_by, chat_id, created_at';
const AUTOPILOT_REMOVAL_COLUMNS = 'remove_wasteful_campaigns, only_adnest_campaigns';
const AUTOPILOT_WRITING_COLUMNS =
  'write_ad_ideas, write_campaign_plans, write_followup_ads, max_idea_batches_per_week, max_plans_per_week';
const AD_DRAFT_COLUMNS =
  'id, organization_id, campaign_id, ad_group_id, ad_group_name, product_id, concept, headlines, descriptions, path1, path2, final_url, status, approval_request_id, google_resource_name, model, created_by, created_at';
const PRODUCT_METRICS_COLUMNS = `item_id, ${METRICS_COLUMNS}`;

/** ~100 years: Supabase has no "forever" ban, so use a duration that is effectively permanent. */
const BAN_FOREVER = '876000h';

const AUTOPILOT_COLUMNS =
  'enabled, allow_budget_decrease, allow_budget_increase, max_increase_pct, max_decrease_pct, max_daily_spend_micros, updated_by, updated_at';

const TIKTOK_GRANT_COLUMNS =
  'connection_id, granted_by, scopes, access_token_expires_at, has_refresh_token, refresh_token_expires_at, last_error, last_error_code, last_error_at, granted_at, updated_at';
const META_GRANT_COLUMNS =
  'connection_id, organization_id, granted_by, meta_user_id, granted_scopes, declined_scopes, access_token_expires_at, last_error, last_error_code, last_error_at, granted_at, updated_at';
const META_DATA_DELETION_COLUMNS =
  'confirmation_code, status, connections_deleted, requested_at, completed_at';
const TIKTOK_AD_ACCOUNT_COLUMNS =
  'id, connection_id, advertiser_id, connected_by, status, last_synced_at, last_error, last_error_code, last_error_at, created_at, updated_at';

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
      async listOwners(organizationId) {
        const { data, error } = await db
          .from('profiles')
          .select(PROFILE_COLUMNS)
          .eq('organization_id', organizationId)
          .eq('org_role', 'owner')
          .is('disabled_at', null)
          .order('created_at', { ascending: true })
          .limit(50);
        if (error) fail('profiles.listOwners', error);
        return (data ?? []) as Profile[];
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
      async listExternalIds(organizationId, source) {
        const rows: Array<{ id: string; external_id: string }> = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('campaigns')
            .select('id, external_id')
            .eq('organization_id', organizationId)
            .eq('source', source)
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('campaigns.listExternalIds', error);
          rows.push(...((data ?? []) as typeof rows));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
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
        const insert = (row: typeof request) =>
          db.from('approval_requests').insert(row).select(APPROVAL_COLUMNS).single();
        let { data, error } = await insert(request);
        // Before migration 20261224000001 the column does not exist: keep the request.
        if (error && request.ai_run_id !== undefined && error.message.includes('ai_run_id')) {
          const { ai_run_id: _run, ...withoutRun } = request;
          ({ data, error } = await insert(withoutRun));
        }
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
      async deleteByCampaigns(organizationId, campaignIds) {
        if (campaignIds.length === 0) return 0;
        const { data, error } = await db
          .from('approval_requests')
          .delete()
          .eq('organization_id', organizationId)
          .in('campaign_id', campaignIds)
          .select('id');
        if (error) fail('approval_requests.deleteByCampaigns', error);
        return data?.length ?? 0;
      },
      async listMachineProposalsSince(from) {
        const rows: MachineProposalFacts[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('approval_requests')
            .select('source, status')
            .in('source', ['ai', 'rule'])
            .gte('created_at', from)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('approval_requests.listMachineProposalsSince', error);
          rows.push(...((data ?? []) as MachineProposalFacts[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
      async pendingByOrganization() {
        const byOrganization = new Map<string, { count: number; newest: string }>();
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('approval_requests')
            .select('organization_id, created_at')
            .eq('status', 'pending')
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('approval_requests.pendingByOrganization', error);
          const rows = (data ?? []) as Array<{ organization_id: string; created_at: string }>;
          for (const row of rows) {
            const entry = byOrganization.get(row.organization_id);
            byOrganization.set(row.organization_id, {
              count: (entry?.count ?? 0) + 1,
              newest: entry && entry.newest > row.created_at ? entry.newest : row.created_at,
            });
          }
          if (rows.length < READ_PAGE) break;
        }
        return [...byOrganization].map(([organization_id, entry]) => ({
          organization_id,
          count: entry.count,
          newest_created_at: entry.newest,
        }));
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
      async listByExternalAccount(provider, externalAccountId) {
        const { data, error } = await db
          .from('connections')
          .select(CONNECTION_COLUMNS)
          .eq('provider', provider)
          .eq('external_account_id', externalAccountId);
        if (error) fail('connections.listByExternalAccount', error);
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
      async listAll(organizationId) {
        const rows: ProductWithHandle[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('products')
            .select(`${PRODUCT_COLUMNS}, handle`)
            .eq('organization_id', organizationId)
            .order('title', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('products.listAll', error);
          rows.push(...((data ?? []) as ProductWithHandle[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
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
      async listExternalIds(organizationId, source) {
        const rows: Array<{ id: string; external_id: string }> = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('products')
            .select('id, external_id')
            .eq('organization_id', organizationId)
            .eq('source', source)
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('products.listExternalIds', error);
          rows.push(...((data ?? []) as typeof rows));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
      async findDetails(organizationId, id) {
        const { data, error } = await db
          .from('products')
          .select('id, title, handle, description, online_store_url')
          .eq('organization_id', organizationId)
          .eq('id', id)
          .maybeSingle();
        if (error) fail('products.findDetails', error);
        return (data as ProductDetails | null) ?? null;
      },
      async listCatalog(organizationId, source) {
        const rows: CatalogProduct[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('products')
            .select('id, external_id, title, handle')
            .eq('organization_id', organizationId)
            .eq('source', source)
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('products.listCatalog', error);
          rows.push(...((data ?? []) as CatalogProduct[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    productVariants: {
      async upsertMany(organizationId, variants, syncedAt) {
        for (let start = 0; start < variants.length; start += WRITE_CHUNK) {
          const { error } = await db.from('product_variants').upsert(
            variants.slice(start, start + WRITE_CHUNK).map((variant) => ({
              ...variant,
              organization_id: organizationId,
              synced_at: syncedAt,
            })),
            { onConflict: 'organization_id,external_id' },
          );
          if (error) fail('product_variants.upsertMany', error);
        }
      },
      async deleteStale(organizationId, syncedBefore) {
        const { error } = await db
          .from('product_variants')
          .delete()
          .eq('organization_id', organizationId)
          .lt('synced_at', syncedBefore);
        if (error) fail('product_variants.deleteStale', error);
      },
      async listByProducts(organizationId, productIds) {
        if (productIds.length === 0) return [];
        const { data, error } = await db
          .from('product_variants')
          .select(
            'product_id, external_id, title, sku, currency, price_micros, unit_cost_micros, inventory_tracked, inventory_quantity, source_updated_at',
          )
          .eq('organization_id', organizationId)
          .in('product_id', productIds)
          .order('title', { ascending: true })
          .limit(READ_PAGE);
        if (error) fail('product_variants.listByProducts', error);
        type Row = NewProductVariant & { product_id: string };
        // bigint columns can arrive as text.
        return ((data ?? []) as Row[]).map((row) => ({
          ...row,
          price_micros: row.price_micros === null ? null : Number(row.price_micros),
          unit_cost_micros: row.unit_cost_micros === null ? null : Number(row.unit_cost_micros),
        }));
      },
      async listWithProducts(organizationId) {
        type Row = Omit<VariantFacts, 'product_title'> & { products: { title: string } | null };
        const rows: VariantFacts[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('product_variants')
            .select(
              'external_id, product_id, title, sku, unit_cost_micros, inventory_tracked, inventory_quantity, products(title)',
            )
            .eq('organization_id', organizationId)
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('product_variants.listWithProducts', error);
          for (const { products, ...variant } of (data ?? []) as unknown as Row[]) {
            rows.push({
              ...variant,
              // bigint columns can arrive as text.
              unit_cost_micros:
                variant.unit_cost_micros === null ? null : Number(variant.unit_cost_micros),
              product_title: products?.title ?? 'Untitled product',
            });
          }
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    orders: {
      async latestSourceUpdate(organizationId, source) {
        const { data, error } = await db
          .from('orders')
          .select('source_updated_at')
          .eq('organization_id', organizationId)
          .eq('source', source)
          .order('source_updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) fail('orders.latestSourceUpdate', error);
        return (data as { source_updated_at: string } | null)?.source_updated_at ?? null;
      },
      async oldestSyncedSince(organizationId, source, placedFrom) {
        const { data, error } = await db
          .from('orders')
          .select('synced_at')
          .eq('organization_id', organizationId)
          .eq('source', source)
          .gte('placed_at', placedFrom)
          .order('synced_at', { ascending: true })
          .limit(1)
          .maybeSingle();
        if (error) fail('orders.oldestSyncedSince', error);
        return (data as { synced_at: string } | null)?.synced_at ?? null;
      },
      async upsertMany(organizationId, orders, syncedAt) {
        for (let start = 0; start < orders.length; start += WRITE_CHUNK) {
          const chunk = orders.slice(start, start + WRITE_CHUNK);
          const { data, error } = await db
            .from('orders')
            .upsert(
              chunk.map(({ lines: _lines, ...order }) => ({
                ...order,
                organization_id: organizationId,
                synced_at: syncedAt,
              })),
              { onConflict: 'organization_id,source,external_id' },
            )
            .select('id, external_id');
          if (error) fail('orders.upsertMany', error);
          const ids = new Map(
            ((data ?? []) as Array<{ id: string; external_id: string }>).map((row) => [
              row.external_id,
              row.id,
            ]),
          );
          // An order's lines change (refunds, edits): replace them as a whole.
          const orderIds = [...ids.values()];
          if (orderIds.length > 0) {
            const { error: deleteError } = await db
              .from('order_lines')
              .delete()
              .in('order_id', orderIds);
            if (deleteError) fail('orders.upsertMany', deleteError);
          }
          const lines = chunk.flatMap((order) => {
            const orderId = ids.get(order.external_id);
            return orderId
              ? order.lines.map((line) => ({
                  ...line,
                  order_id: orderId,
                  organization_id: organizationId,
                }))
              : [];
          });
          for (let at = 0; at < lines.length; at += WRITE_CHUNK) {
            const { error: lineError } = await db
              .from('order_lines')
              .insert(lines.slice(at, at + WRITE_CHUNK));
            if (lineError) fail('orders.upsertMany', lineError);
          }
        }
      },
      async deleteBySource(organizationId, source) {
        const { error } = await db
          .from('orders')
          .delete()
          .eq('organization_id', organizationId)
          .eq('source', source);
        if (error) fail('orders.deleteBySource', error);
      },
      async deleteOne(organizationId, source, externalId) {
        // Its lines go with it (on delete cascade).
        const { error } = await db
          .from('orders')
          .delete()
          .eq('organization_id', organizationId)
          .eq('source', source)
          .eq('external_id', externalId);
        if (error) fail('orders.deleteOne', error);
      },
      async listPlacedSince(organizationId, source, placedFrom) {
        type Row = Omit<OrderFacts, 'lines'> & { order_lines: OrderFacts['lines'] };
        const rows: OrderFacts[] = [];
        // Fewer orders per page than READ_PAGE: each brings its lines along.
        const pageSize = 200;
        for (let offset = 0; ; offset += pageSize) {
          const { data, error } = await db
            .from('orders')
            .select(
              'placed_at, cancelled_at, test, currency, refunded_micros, order_lines(variant_external_id, quantity, current_quantity, discounted_total_micros)',
            )
            .eq('organization_id', organizationId)
            .eq('source', source)
            .gte('placed_at', placedFrom)
            .order('placed_at', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1);
          if (error) fail('orders.listPlacedSince', error);
          for (const { order_lines, ...order } of (data ?? []) as unknown as Row[]) {
            rows.push({
              ...order,
              refunded_micros: Number(order.refunded_micros),
              lines: (order_lines ?? []).map((line) => ({
                ...line,
                discounted_total_micros:
                  line.discounted_total_micros === null
                    ? null
                    : Number(line.discounted_total_micros),
              })),
            });
          }
          if ((data ?? []).length < pageSize) return rows;
        }
      },
    },
    aiRuns: {
      // The prompt and answer never go into ai_runs (they belong in ai_contexts).
      async insert({ context: _context, ...run }) {
        const { error } = await db.from('ai_runs').insert(run);
        if (!error) return;
        // Before migration 20261223000001 the column does not exist: keep the run.
        if (run.task_type !== undefined && error.message.includes('task_type')) {
          const { task_type: _task, ...withoutTask } = run;
          const { error: retryError } = await db.from('ai_runs').insert(withoutTask);
          if (retryError) fail('ai_runs.insert', retryError);
          return;
        }
        // Before migration 20261216000001 the metering columns do not exist: keep the run.
        if (/provider|feature|failure|estimated_cost_micros/.test(error.message)) {
          const {
            provider: _p,
            feature: _f,
            failure: _x,
            estimated_cost_micros: _c,
            ...withoutMetering
          } = run;
          const { error: retryError } = await db.from('ai_runs').insert(withoutMetering);
          if (retryError) fail('ai_runs.insert', retryError);
          return;
        }
        // Before migration 20261204000001 the column does not exist: keep the run anyway.
        if (run.duration_ms !== undefined && error.message.includes('duration_ms')) {
          const { duration_ms: _duration, ...withoutDuration } = run;
          const { error: retryError } = await db.from('ai_runs').insert(withoutDuration);
          if (retryError) fail('ai_runs.insert', retryError);
          return;
        }
        fail('ai_runs.insert', error);
      },
      async listSince(from) {
        const rows: AiRunFacts[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('ai_runs')
            .select(
              'organization_id, model, status, input_tokens, output_tokens, proposals_skipped, error, duration_ms',
            )
            .gte('created_at', from)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('ai_runs.listSince', error);
          rows.push(...((data ?? []) as AiRunFacts[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
      async listExchanges(organizationId, chatId, purposes, limit) {
        const { data, error } = await db
          .from('ai_runs')
          .select('created_at, model, request, answer:summary, skipped, proposals_created')
          .eq('organization_id', organizationId)
          .eq('chat_id', chatId)
          .in('purpose', [...purposes])
          .eq('status', 'succeeded')
          .order('created_at', { ascending: false })
          .limit(limit);
        if (error) fail('ai_runs.listExchanges', error);
        return (data ?? []) as AiExchange[];
      },
      async listChat(organizationId, purposes, since, limit, chatIds) {
        let query = db
          .from('ai_runs')
          .select('created_at, request, answer:summary, chat_id')
          .eq('organization_id', organizationId)
          .in('purpose', [...purposes])
          .eq('status', 'succeeded');
        if (since) query = query.gt('created_at', since);
        if (chatIds) {
          const ids = chatIds.filter((id) => id !== null);
          query = chatIds.includes(null)
            ? query.or(`chat_id.is.null,chat_id.in.(${ids.join(',')})`)
            : query.in('chat_id', ids);
        }
        const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);
        if (error) fail('ai_runs.listChat', error);
        return (data ?? []) as Array<AiSavedExchange & { chat_id: string | null }>;
      },
      async countSucceededSince(organizationId, from, purposes) {
        let query = db
          .from('ai_runs')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', organizationId)
          .eq('status', 'succeeded')
          .gte('created_at', from);
        if (purposes) query = query.in('purpose', [...purposes]);
        const { count, error } = await query;
        if (error) fail('ai_runs.countSucceededSince', error);
        return count ?? 0;
      },
      async costSince(from) {
        const rows: AiCostFacts[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('ai_runs')
            .select(
              'organization_id, provider, model, feature, status, failure, input_tokens, output_tokens, estimated_cost_micros, duration_ms',
            )
            .gte('created_at', from)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('ai_runs.costSince', error);
          rows.push(...((data ?? []) as AiCostFacts[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    businessProfiles: {
      async findByOrganization(organizationId) {
        const { data, error } = await db
          .from('business_profiles')
          .select(BUSINESS_PROFILE_COLUMNS)
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('business_profiles.findByOrganization', error);
        return (data as BusinessProfile | null) ?? null;
      },
      async upsert(organizationId, profile, updatedBy) {
        const { data, error } = await db
          .from('business_profiles')
          .upsert(
            {
              organization_id: organizationId,
              ...profile,
              updated_by: updatedBy,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'organization_id' },
          )
          .select(BUSINESS_PROFILE_COLUMNS)
          .single();
        if (error) fail('business_profiles.upsert', error);
        return data as BusinessProfile;
      },
      async saveWebsiteText(organizationId, text, readAt) {
        const { data, error } = await db
          .from('business_profiles')
          .update({ website_text: text, website_read_at: readAt })
          .eq('organization_id', organizationId)
          .select(BUSINESS_PROFILE_COLUMNS)
          .single();
        if (error) fail('business_profiles.saveWebsiteText', error);
        return data as BusinessProfile;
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
    aiContexts: {
      async insert(context) {
        const { error } = await db.from('ai_contexts').insert(context);
        if (error) fail('ai_contexts.insert', error);
      },
      async isOptedOut(organizationId) {
        const { data, error } = await db
          .from('ai_context_opt_outs')
          .select('organization_id')
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('ai_context_opt_outs.find', error);
        return data !== null;
      },
      async setOptedOut(organizationId, optedOut, actorId) {
        const { error } = optedOut
          ? await db
              .from('ai_context_opt_outs')
              .upsert(
                { organization_id: organizationId, opted_out_by: actorId },
                { onConflict: 'organization_id', ignoreDuplicates: true },
              )
          : await db.from('ai_context_opt_outs').delete().eq('organization_id', organizationId);
        if (error) fail('ai_context_opt_outs.set', error);
      },
      async deleteOld(before) {
        const { count, error } = await db
          .from('ai_contexts')
          .delete({ count: 'exact' })
          .lt('created_at', before);
        if (error) fail('ai_contexts.deleteOld', error);
        return count ?? 0;
      },
    },
    aiChat: {
      async listFolders(organizationId) {
        const { data, error } = await db
          .from('ai_chat_folders')
          .select(AI_CHAT_FOLDER_COLUMNS)
          .eq('organization_id', organizationId)
          .order('name', { ascending: true });
        if (error) fail('ai_chat_folders.list', error);
        return (data ?? []) as AiChatFolder[];
      },
      async findFolder(organizationId, id) {
        const { data, error } = await db
          .from('ai_chat_folders')
          .select(AI_CHAT_FOLDER_COLUMNS)
          .eq('organization_id', organizationId)
          .eq('id', id)
          .maybeSingle();
        if (error) fail('ai_chat_folders.find', error);
        return data as AiChatFolder | null;
      },
      async createFolder(folder) {
        const { data, error } = await db
          .from('ai_chat_folders')
          .insert(folder)
          .select(AI_CHAT_FOLDER_COLUMNS)
          .single();
        if (error) fail('ai_chat_folders.insert', error);
        return data as AiChatFolder;
      },
      async renameFolder(organizationId, id, name) {
        const { data, error } = await db
          .from('ai_chat_folders')
          .update({ name })
          .eq('organization_id', organizationId)
          .eq('id', id)
          .select(AI_CHAT_FOLDER_COLUMNS)
          .maybeSingle();
        if (error) fail('ai_chat_folders.rename', error);
        return data as AiChatFolder | null;
      },
      async deleteFolder(organizationId, id) {
        const { error } = await db
          .from('ai_chat_folders')
          .delete()
          .eq('organization_id', organizationId)
          .eq('id', id);
        if (error) fail('ai_chat_folders.delete', error);
      },
      async listChats(organizationId, limit, folderId) {
        let query = db
          .from('ai_chats')
          .select(AI_CHAT_COLUMNS)
          .eq('organization_id', organizationId);
        if (folderId === null) query = query.is('folder_id', null);
        else if (folderId !== undefined) query = query.eq('folder_id', folderId);
        const { data, error } = await query
          .order('last_message_at', { ascending: false })
          .limit(limit);
        if (error) fail('ai_chats.list', error);
        return (data ?? []) as AiChat[];
      },
      async findChat(organizationId, id) {
        const { data, error } = await db
          .from('ai_chats')
          .select(AI_CHAT_COLUMNS)
          .eq('organization_id', organizationId)
          .eq('id', id)
          .maybeSingle();
        if (error) fail('ai_chats.find', error);
        return data as AiChat | null;
      },
      async createChat(chat) {
        const { data, error } = await db
          .from('ai_chats')
          .insert(chat)
          .select(AI_CHAT_COLUMNS)
          .single();
        if (error) fail('ai_chats.insert', error);
        return data as AiChat;
      },
      async updateChat(organizationId, id, change) {
        const { data, error } = await db
          .from('ai_chats')
          .update(change)
          .eq('organization_id', organizationId)
          .eq('id', id)
          .select(AI_CHAT_COLUMNS)
          .maybeSingle();
        if (error) fail('ai_chats.update', error);
        return data as AiChat | null;
      },
      async clearedAt(organizationId) {
        const { data, error } = await db
          .from('ai_chat_state')
          .select('cleared_at')
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('ai_chat_state.find', error);
        return (data as { cleared_at: string | null } | null)?.cleared_at ?? null;
      },
      async separateFolders(organizationId) {
        const { data, error } = await db
          .from('ai_chat_state')
          .select('separate_folders')
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('ai_chat_state.separateFolders', error);
        return (data as { separate_folders: boolean } | null)?.separate_folders ?? false;
      },
      async setSeparateFolders(organizationId, on) {
        const { error } = await db.from('ai_chat_state').upsert(
          {
            organization_id: organizationId,
            separate_folders: on,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'organization_id' },
        );
        if (error) fail('ai_chat_state.setSeparateFolders', error);
      },
      async setClearedAt(organizationId, clearedAt, actorId) {
        const { error } = await db.from('ai_chat_state').upsert(
          {
            organization_id: organizationId,
            cleared_at: clearedAt,
            cleared_by: actorId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'organization_id' },
        );
        if (error) fail('ai_chat_state.upsert', error);
      },
      async listSaved(organizationId, limit) {
        const { data, error } = await db
          .from('ai_saved_chats')
          .select(AI_SAVED_CHAT_COLUMNS)
          .eq('organization_id', organizationId)
          .order('created_at', { ascending: false })
          .limit(limit);
        if (error) fail('ai_saved_chats.list', error);
        return (data ?? []) as AiSavedChat[];
      },
      async deleteSaved(organizationId) {
        const { count, error } = await db
          .from('ai_saved_chats')
          .delete({ count: 'exact' })
          .eq('organization_id', organizationId);
        if (error) fail('ai_saved_chats.delete', error);
        return count ?? 0;
      },
    },
    knowledgeEmbeddings: {
      async hashes(model) {
        const { data, error } = await db
          .from('knowledge_embeddings')
          .select('entry_id, content_hash')
          .eq('model', model);
        if (error) fail('knowledge_embeddings.hashes', error);
        return new Map((data ?? []).map((row) => [row.entry_id, row.content_hash]));
      },
      async upsert(rows) {
        const updatedAt = new Date().toISOString();
        const { error } = await db.from('knowledge_embeddings').upsert(
          // pgvector reads a vector from its text form, which is a JSON array.
          rows.map((row) => ({
            ...row,
            embedding: JSON.stringify(row.embedding),
            updated_at: updatedAt,
          })),
          { onConflict: 'model,entry_id' },
        );
        if (error) fail('knowledge_embeddings.upsert', error);
      },
      async match({ model, embedding, entryIds, limit }) {
        const { data, error } = await db.rpc('match_knowledge', {
          p_model: model,
          p_embedding: JSON.stringify(embedding),
          p_entry_ids: entryIds,
          p_limit: limit,
        });
        if (error) fail('match_knowledge', error);
        return (data ?? []) as Array<{ entry_id: string; similarity: number }>;
      },
    },
    jobs: {
      async ensure(kind, organizationId, runAt, pullIfAfter) {
        const { error } = await db
          .from('jobs')
          .upsert(
            { kind, organization_id: organizationId, run_at: runAt },
            { onConflict: 'kind,organization_id', ignoreDuplicates: true },
          );
        if (error) fail('jobs.ensure', error);
        if (pullIfAfter === undefined) return;
        const { error: pullError } = await db
          .from('jobs')
          .update({ run_at: runAt, updated_at: new Date().toISOString() })
          .eq('kind', kind)
          .eq('organization_id', organizationId)
          .eq('attempts', 0)
          .gt('run_at', pullIfAfter)
          .gt('run_at', runAt);
        if (pullError) fail('jobs.ensure', pullError);
      },
      async runBy(kind, organizationId, runAt) {
        const { error: ensureError } = await db
          .from('jobs')
          .upsert(
            { kind, organization_id: organizationId, run_at: runAt },
            { onConflict: 'kind,organization_id', ignoreDuplicates: true },
          );
        if (ensureError) fail('jobs.runBy', ensureError);
        const { error } = await db
          .from('jobs')
          .update({ run_at: runAt, updated_at: new Date().toISOString() })
          .eq('kind', kind)
          .eq('organization_id', organizationId)
          .gt('run_at', runAt);
        if (error) fail('jobs.runBy', error);
      },
      async claim(workerId, limit, lockSeconds) {
        const { data, error } = await db.rpc('claim_jobs', {
          p_worker: workerId,
          p_limit: limit,
          p_lock_seconds: lockSeconds,
        });
        if (error) fail('jobs.claim', error);
        return ((data ?? []) as Job[]).map((job) => ({
          id: job.id,
          kind: job.kind,
          organization_id: job.organization_id,
          run_at: job.run_at,
          attempts: job.attempts,
          locked_by: job.locked_by,
          last_error: job.last_error,
        }));
      },
      async release(id, workerId, { runAt, error: lastError, resetAttempts }) {
        const { data, error } = await db
          .from('jobs')
          .update({
            run_at: runAt,
            last_error: lastError,
            locked_until: null,
            locked_by: null,
            ...(resetAttempts ? { attempts: 0 } : {}),
            updated_at: new Date().toISOString(),
          })
          .eq('id', id)
          .eq('locked_by', workerId)
          .select('id');
        if (error) fail('jobs.release', error);
        return (data ?? []).length > 0;
      },
      async delete(id) {
        const { error } = await db.from('jobs').delete().eq('id', id);
        if (error) fail('jobs.delete', error);
      },
    },
    syncRuns: {
      async start(run) {
        const { data, error } = await db
          .from('sync_runs')
          .insert({ ...run, status: 'running' })
          .select('id')
          .single();
        if (error) fail('sync_runs.start', error);
        return (data as { id: string }).id;
      },
      async finish(id, result) {
        const { error } = await db.from('sync_runs').update(result).eq('id', id);
        if (error) fail('sync_runs.finish', error);
      },
      async deleteOld(before) {
        let removed = 0;
        for (;;) {
          const { data, error } = await db
            .from('sync_runs')
            .select('id, connection_id')
            .lt('started_at', before)
            .neq('status', 'running')
            .limit(READ_PAGE);
          if (error) fail('sync_runs.deleteOld', error);
          const old = (data ?? []) as Array<{ id: string; connection_id: string }>;
          // Each connection keeps its latest run, however old, for the Connections page.
          const keep = new Set<string>();
          for (const connectionId of new Set(old.map((run) => run.connection_id))) {
            const { data: latest, error: latestError } = await db
              .from('sync_runs')
              .select('id')
              .eq('connection_id', connectionId)
              .order('started_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (latestError) fail('sync_runs.deleteOld', latestError);
            if (latest) keep.add((latest as { id: string }).id);
          }
          const ids = old.map((run) => run.id).filter((id) => !keep.has(id));
          if (ids.length > 0) {
            const { error: deleteError } = await db.from('sync_runs').delete().in('id', ids);
            if (deleteError) fail('sync_runs.deleteOld', deleteError);
            removed += ids.length;
          }
          if (old.length < READ_PAGE || ids.length === 0) return removed;
        }
      },
      async latestByConnections(connectionIds) {
        if (connectionIds.length === 0) return [];
        // One request per connection, each reading one row through the index; an
        // organization has at most one connection per provider.
        const runs = await Promise.all(
          connectionIds.map(async (connectionId) => {
            const { data, error } = await db
              .from('sync_runs')
              .select(SYNC_RUN_COLUMNS)
              .eq('connection_id', connectionId)
              .order('started_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (error) fail('sync_runs.latestByConnections', error);
            return (data as SyncRun | null) ?? null;
          }),
        );
        return runs.filter((run): run is SyncRun => run !== null);
      },
    },
    metricsDaily: {
      async hasAny(organizationId) {
        const { data, error } = await db
          .from('metrics_daily')
          .select('campaign_id')
          .eq('organization_id', organizationId)
          .limit(1);
        if (error) fail('metrics_daily.hasAny', error);
        return (data ?? []).length > 0;
      },
      async replaceRange(organizationId, from, to, rows, syncedAt) {
        for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
          const { error } = await db.from('metrics_daily').upsert(
            rows.slice(start, start + WRITE_CHUNK).map((row) => ({
              ...row,
              organization_id: organizationId,
              synced_at: syncedAt,
            })),
            { onConflict: 'campaign_id,date' },
          );
          if (error) fail('metrics_daily.replaceRange', error);
        }
        // Days in the range that this sync did not write: Google no longer reports them.
        const { error } = await db
          .from('metrics_daily')
          .delete()
          .eq('organization_id', organizationId)
          .gte('date', from)
          .lte('date', to)
          .lt('synced_at', syncedAt);
        if (error) fail('metrics_daily.replaceRange', error);
      },
      async listSince(organizationId, from) {
        const rows: DailyMetrics[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('metrics_daily')
            .select(METRICS_COLUMNS)
            .eq('organization_id', organizationId)
            .gte('date', from)
            .order('date', { ascending: true })
            .order('campaign_id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('metrics_daily.listSince', error);
          for (const row of (data ?? []) as DailyMetrics[]) {
            // Postgres numeric and bigint can arrive as text.
            rows.push({
              campaign_id: row.campaign_id,
              date: row.date,
              impressions: Number(row.impressions),
              clicks: Number(row.clicks),
              cost_micros: Number(row.cost_micros),
              conversions: Number(row.conversions),
              conversion_value_micros: Number(row.conversion_value_micros),
            });
          }
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    productMetricsDaily: {
      async hasAny(organizationId) {
        const { data, error } = await db
          .from('product_metrics_daily')
          .select('campaign_id')
          .eq('organization_id', organizationId)
          .limit(1);
        if (error) fail('product_metrics_daily.hasAny', error);
        return (data ?? []).length > 0;
      },
      async replaceRange(organizationId, from, to, rows, syncedAt) {
        for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
          const { error } = await db.from('product_metrics_daily').upsert(
            rows.slice(start, start + WRITE_CHUNK).map((row) => ({
              ...row,
              organization_id: organizationId,
              synced_at: syncedAt,
            })),
            { onConflict: 'campaign_id,item_id,date' },
          );
          if (error) fail('product_metrics_daily.replaceRange', error);
        }
        // Days in the range that this sync did not write: Google no longer reports them.
        const { error } = await db
          .from('product_metrics_daily')
          .delete()
          .eq('organization_id', organizationId)
          .gte('date', from)
          .lte('date', to)
          .lt('synced_at', syncedAt);
        if (error) fail('product_metrics_daily.replaceRange', error);
      },
      async listSince(organizationId, from) {
        const rows: ProductDay[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('product_metrics_daily')
            .select(PRODUCT_METRICS_COLUMNS)
            .eq('organization_id', organizationId)
            .gte('date', from)
            .order('date', { ascending: true })
            .order('campaign_id', { ascending: true })
            .order('item_id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('product_metrics_daily.listSince', error);
          for (const row of (data ?? []) as ProductDay[]) {
            // Postgres numeric and bigint can arrive as text.
            rows.push({
              campaign_id: row.campaign_id,
              item_id: row.item_id,
              date: row.date,
              impressions: Number(row.impressions),
              clicks: Number(row.clicks),
              cost_micros: Number(row.cost_micros),
              conversions: Number(row.conversions),
              conversion_value_micros: Number(row.conversion_value_micros),
            });
          }
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    campaignPlans: (() => {
      const COLUMNS =
        'id, organization_id, status, brief, product_id, plan, checks, model, created_by, chat_id, created_at, edited_at, edited_by, approval_request_id, google_resource_name';
      const repo: CampaignPlanRepository = {
        async create(plan) {
          const { data, error } = await db
            .from('campaign_plans')
            .insert(plan)
            .select(COLUMNS)
            .single();
          if (error) fail('campaign_plans.create', error);
          return data as StoredCampaignPlan;
        },
        async findById(id) {
          const { data, error } = await db
            .from('campaign_plans')
            .select(COLUMNS)
            .eq('id', id)
            .maybeSingle();
          if (error) fail('campaign_plans.findById', error);
          return (data as StoredCampaignPlan | null) ?? null;
        },
        async listByOrganization(organizationId, limit) {
          const { data, error } = await db
            .from('campaign_plans')
            .select(COLUMNS)
            .eq('organization_id', organizationId)
            // Drafts, proposed and created plans: created ones carry their launch state.
            .neq('status', 'discarded')
            .order('created_at', { ascending: false })
            .limit(limit);
          if (error) fail('campaign_plans.list', error);
          return (data ?? []) as StoredCampaignPlan[];
        },
        async listAutopilotSince(organizationId, since) {
          const { data, error } = await db
            .from('campaign_plans')
            .select('product_id, status, created_at')
            .eq('organization_id', organizationId)
            .is('created_by', null)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .limit(200);
          if (error) fail('campaign_plans.listAutopilotSince', error);
          return (data ?? []) as Array<{
            product_id: string | null;
            status: string;
            created_at: string;
          }>;
        },
        async discard(id, at) {
          const { data, error } = await db
            .from('campaign_plans')
            .update({ status: 'discarded', discarded_at: at })
            .eq('id', id)
            .eq('status', 'draft')
            .select('id');
          if (error) fail('campaign_plans.discard', error);
          return (data ?? []).length > 0;
        },
        async setState(id, state, from) {
          const { data, error } = await db
            .from('campaign_plans')
            .update(state)
            .eq('id', id)
            .in('status', from)
            .select(COLUMNS);
          if (error) fail('campaign_plans.setState', error);
          return ((data ?? [])[0] as StoredCampaignPlan | undefined) ?? null;
        },
        async saveEdit(id, { plan, checks, originalPlan, editedAt, editedBy }) {
          const update = { plan, checks, edited_at: editedAt, edited_by: editedBy };
          // The AI's original is written only when there is none yet (the first edit).
          const first = await db
            .from('campaign_plans')
            .update({ ...update, original_plan: originalPlan })
            .eq('id', id)
            .eq('status', 'draft')
            .is('original_plan', null)
            .select(COLUMNS);
          if (first.error) fail('campaign_plans.saveEdit', first.error);
          if ((first.data ?? []).length > 0) return first.data![0] as StoredCampaignPlan;
          const later = await db
            .from('campaign_plans')
            .update(update)
            .eq('id', id)
            .eq('status', 'draft')
            .select(COLUMNS);
          if (later.error) fail('campaign_plans.saveEdit', later.error);
          return ((later.data ?? [])[0] as StoredCampaignPlan | undefined) ?? null;
        },
      };
      return repo;
    })(),
    accountSignals: (() => {
      async function replace(
        table: string,
        conflict: string,
        organizationId: string,
        rows: object[],
        syncedAt: string,
      ) {
        for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
          const { error } = await db.from(table).upsert(
            rows.slice(start, start + WRITE_CHUNK).map((row) => ({
              ...row,
              organization_id: organizationId,
              synced_at: syncedAt,
            })),
            { onConflict: conflict },
          );
          if (error) fail(`${table}.replace`, error);
        }
        const { error } = await db
          .from(table)
          .delete()
          .eq('organization_id', organizationId)
          .lt('synced_at', syncedAt);
        if (error) fail(`${table}.replace`, error);
      }
      async function list<T>(table: string, columns: string, organizationId: string) {
        const { data, error } = await db
          .from(table)
          .select(columns)
          .eq('organization_id', organizationId)
          .limit(1000);
        if (error) fail(`${table}.list`, error);
        return (data ?? []) as T[];
      }
      const repo: AccountSignalRepository = {
        async saveAccountStatus(organizationId, connectionId, status, syncedAt) {
          const { error } = await db.from('google_account_status').upsert(
            {
              ...status,
              connection_id: connectionId,
              organization_id: organizationId,
              synced_at: syncedAt,
            },
            { onConflict: 'connection_id' },
          );
          if (error) fail('google_account_status.save', error);
        },
        async accountStatus(organizationId) {
          const { data, error } = await db
            .from('google_account_status')
            .select('account_status, budget_limit_micros, budget_served_micros, synced_at')
            .eq('organization_id', organizationId)
            .order('synced_at', { ascending: false })
            .limit(1);
          if (error) fail('google_account_status.find', error);
          return ((data ?? [])[0] as StoredAccountStatus | undefined) ?? null;
        },
        replaceCampaignStates: (organizationId, rows, syncedAt) =>
          replace('google_campaign_states', 'campaign_id', organizationId, rows, syncedAt),
        replaceConversionActions: (organizationId, connectionId, rows, syncedAt) =>
          replace(
            'google_conversion_actions',
            'connection_id,external_id',
            organizationId,
            rows.map((row) => ({ ...row, connection_id: connectionId })),
            syncedAt,
          ),
        replaceRecommendations: (organizationId, connectionId, rows, syncedAt) =>
          replace(
            'google_recommendations',
            'connection_id,resource_name',
            organizationId,
            rows.map((row) => ({ ...row, connection_id: connectionId })),
            syncedAt,
          ),
        async list(organizationId) {
          const [campaignStates, conversionActions, recommendations] = await Promise.all([
            list<StoredCampaignState>(
              'google_campaign_states',
              'campaign_id, channel_type, bidding_strategy_type, primary_status, primary_status_reasons',
              organizationId,
            ),
            list<StoredConversionAction & { synced_at: string }>(
              'google_conversion_actions',
              'external_id, name, status, type, category, primary_for_goal, include_in_conversions, last_conversion_date, last_tag_seen_date, synced_at',
              organizationId,
            ),
            list<StoredRecommendation>(
              'google_recommendations',
              'resource_name, type, campaign_id, current_budget_micros, recommended_budget_micros',
              organizationId,
            ),
          ]);
          return {
            campaignStates,
            conversionActions: conversionActions.map(({ synced_at: _at, ...row }) => row),
            recommendations,
            conversionActionsSyncedAt:
              conversionActions
                .map((row) => row.synced_at)
                .sort()
                .at(-1) ?? null,
          };
        },
      };
      return repo;
    })(),
    keywordData: (() => {
      /** Every row of `table` for the organization matching `filter`, page by page. */
      async function readAll<T>(
        table: string,
        columns: string,
        organizationId: string,
        order: string[],
        since?: string,
      ): Promise<T[]> {
        const rows: T[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          let query = db.from(table).select(columns).eq('organization_id', organizationId);
          if (since) query = query.gte('date', since);
          for (const column of order) query = query.order(column, { ascending: true });
          const { data, error } = await query.range(offset, offset + READ_PAGE - 1);
          if (error) fail(`${table}.list`, error);
          rows.push(...((data ?? []) as T[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      }
      async function upsertAll(
        table: string,
        conflict: string,
        organizationId: string,
        rows: object[],
        syncedAt: string,
      ) {
        for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
          const { error } = await db.from(table).upsert(
            rows.slice(start, start + WRITE_CHUNK).map((row) => ({
              ...row,
              organization_id: organizationId,
              synced_at: syncedAt,
            })),
            { onConflict: conflict },
          );
          if (error) fail(`${table}.upsert`, error);
        }
      }
      async function hasAny(table: string, organizationId: string) {
        const { data, error } = await db
          .from(table)
          .select('campaign_id')
          .eq('organization_id', organizationId)
          .limit(1);
        if (error) fail(`${table}.hasAny`, error);
        return (data ?? []).length > 0;
      }
      async function replaceDays(
        table: string,
        conflict: string,
        organizationId: string,
        range: { from: string; to: string; keepFrom: string },
        rows: object[],
        syncedAt: string,
      ) {
        await upsertAll(table, conflict, organizationId, rows, syncedAt);
        // Days in the range this sync did not write: Google no longer reports them.
        const stale = await db
          .from(table)
          .delete()
          .eq('organization_id', organizationId)
          .gte('date', range.from)
          .lte('date', range.to)
          .lt('synced_at', syncedAt);
        if (stale.error) fail(`${table}.replaceDays`, stale.error);
        const old = await db
          .from(table)
          .delete()
          .eq('organization_id', organizationId)
          .lt('date', range.keepFrom);
        if (old.error) fail(`${table}.replaceDays`, old.error);
      }
      const KEYWORD_COLUMNS =
        'campaign_id, ad_group_external_id, criterion_id, text, match_type, negative, status, cpc_bid_micros, manual_bidding';
      const FIGURES =
        'date, impressions, clicks, cost_micros, conversions, conversion_value_micros';
      const numeric = <T extends { conversions: unknown }>(row: T): T => ({
        ...row,
        conversions: Number(row.conversions),
      });

      const repo: KeywordDataRepository = {
        async replaceSnapshot(organizationId, { adGroups, keywords }, syncedAt) {
          await upsertAll(
            'google_ad_groups',
            'campaign_id,external_id',
            organizationId,
            adGroups,
            syncedAt,
          );
          await upsertAll(
            'google_keywords',
            'campaign_id,ad_group_external_id,criterion_id',
            organizationId,
            keywords,
            syncedAt,
          );
          for (const table of ['google_ad_groups', 'google_keywords']) {
            const { error } = await db
              .from(table)
              .delete()
              .eq('organization_id', organizationId)
              .lt('synced_at', syncedAt);
            if (error) fail(`${table}.replaceSnapshot`, error);
          }
        },
        async snapshot(organizationId) {
          const [adGroups, keywords, latest] = await Promise.all([
            readAll<StoredAdGroup>(
              'google_ad_groups',
              'campaign_id, external_id, name',
              organizationId,
              ['campaign_id', 'external_id'],
            ),
            readAll<StoredKeyword>('google_keywords', KEYWORD_COLUMNS, organizationId, [
              'campaign_id',
              'ad_group_external_id',
              'criterion_id',
            ]),
            db
              .from('google_keywords')
              .select('synced_at')
              .eq('organization_id', organizationId)
              .order('synced_at', { ascending: false })
              .limit(1),
          ]);
          if (latest.error) fail('google_keywords.snapshot', latest.error);
          const syncedAt = (latest.data?.[0] as { synced_at?: string } | undefined)?.synced_at;
          return { adGroups, keywords, syncedAt: syncedAt ?? null };
        },
        hasKeywordDays: (organizationId) => hasAny('keyword_metrics_daily', organizationId),
        replaceKeywordDays: (organizationId, range, rows, syncedAt) =>
          replaceDays(
            'keyword_metrics_daily',
            'campaign_id,ad_group_external_id,criterion_id,date',
            organizationId,
            range,
            rows,
            syncedAt,
          ),
        async listKeywordDaysSince(organizationId, from) {
          const rows = await readAll<KeywordDay>(
            'keyword_metrics_daily',
            `campaign_id, ad_group_external_id, criterion_id, ${FIGURES}`,
            organizationId,
            ['date', 'campaign_id', 'ad_group_external_id', 'criterion_id'],
            from,
          );
          return rows.map(numeric);
        },
        hasSearchTermDays: (organizationId) => hasAny('search_term_metrics_daily', organizationId),
        replaceSearchTermDays: (organizationId, range, rows, syncedAt) =>
          replaceDays(
            'search_term_metrics_daily',
            'campaign_id,ad_group_external_id,search_term,date',
            organizationId,
            range,
            rows,
            syncedAt,
          ),
        async listSearchTermDaysSince(organizationId, from) {
          const rows = await readAll<SearchTermDay>(
            'search_term_metrics_daily',
            `campaign_id, ad_group_external_id, search_term, status, ${FIGURES}`,
            organizationId,
            ['date', 'campaign_id', 'ad_group_external_id', 'search_term'],
            from,
          );
          return rows.map(numeric);
        },
      };
      return repo;
    })(),
    campaignLandingPages: {
      async replaceAll(organizationId, rows, syncedAt) {
        for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
          const { error } = await db.from('campaign_landing_pages').upsert(
            rows.slice(start, start + WRITE_CHUNK).map((row) => ({
              ...row,
              organization_id: organizationId,
              synced_at: syncedAt,
            })),
            { onConflict: 'campaign_id,url' },
          );
          if (error) fail('campaign_landing_pages.replaceAll', error);
        }
        const { error } = await db
          .from('campaign_landing_pages')
          .delete()
          .eq('organization_id', organizationId)
          .lt('synced_at', syncedAt);
        if (error) fail('campaign_landing_pages.replaceAll', error);
      },
      async listByOrganization(organizationId) {
        const rows: Array<{ campaign_id: string; url: string }> = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('campaign_landing_pages')
            .select('campaign_id, url')
            .eq('organization_id', organizationId)
            .order('campaign_id', { ascending: true })
            .order('url', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('campaign_landing_pages.list', error);
          rows.push(...((data ?? []) as typeof rows));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    subscriptions: {
      async findByOrganization(organizationId) {
        const { data, error } = await db
          .from('organization_subscriptions')
          .select(SUBSCRIPTION_COLUMNS)
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('organization_subscriptions.findByOrganization', error);
        return (data as Subscription | null) ?? null;
      },
      async upsert(organizationId, row) {
        const { data, error } = await db
          .from('organization_subscriptions')
          .upsert(
            { ...row, organization_id: organizationId, updated_at: new Date().toISOString() },
            { onConflict: 'organization_id' },
          )
          .select(SUBSCRIPTION_COLUMNS)
          .single();
        if (error) fail('organization_subscriptions.upsert', error);
        return data as Subscription;
      },
      async listAll() {
        const rows: Subscription[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('organization_subscriptions')
            .select(SUBSCRIPTION_COLUMNS)
            .order('organization_id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('organization_subscriptions.listAll', error);
          rows.push(...((data ?? []) as Subscription[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
      async listOverrides(organizationId) {
        const { data, error } = await db
          .from('entitlement_overrides')
          .select(OVERRIDE_COLUMNS)
          .eq('organization_id', organizationId)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .limit(200);
        if (error) fail('entitlement_overrides.listOverrides', error);
        return (data ?? []) as EntitlementOverride[];
      },
      async createOverride(override) {
        const { data, error } = await db
          .from('entitlement_overrides')
          .insert(override)
          .select(OVERRIDE_COLUMNS)
          .single();
        if (error) fail('entitlement_overrides.createOverride', error);
        return data as EntitlementOverride;
      },
      async deleteOverride(organizationId, id) {
        const { data, error } = await db
          .from('entitlement_overrides')
          .delete()
          .eq('organization_id', organizationId)
          .eq('id', id)
          .select('id');
        if (error) fail('entitlement_overrides.deleteOverride', error);
        return (data ?? []).length > 0;
      },
    },
    oauthGrants: {
      async create(grant) {
        const { data, error } = await db
          .from('oauth_grants')
          .insert(grant)
          .select(OAUTH_GRANT_COLUMNS)
          .single();
        if (error) fail('oauth_grants.create', error);
        return data as StoredOAuthGrant;
      },
      async findById(id) {
        const { data, error } = await db
          .from('oauth_grants')
          .select(OAUTH_GRANT_COLUMNS)
          .eq('id', id)
          .maybeSingle();
        if (error) fail('oauth_grants.findById', error);
        return (data as StoredOAuthGrant | null) ?? null;
      },
      async listActive(organizationId) {
        const { data, error } = await db
          .from('oauth_grants')
          .select(OAUTH_GRANT_COLUMNS)
          .eq('organization_id', organizationId)
          .is('revoked_at', null)
          .order('created_at', { ascending: false })
          .limit(100);
        if (error) fail('oauth_grants.listActive', error);
        return (data ?? []) as StoredOAuthGrant[];
      },
      async revoke(organizationId, id, revokedBy, at) {
        const { data, error } = await db
          .from('oauth_grants')
          .update({ revoked_at: at, revoked_by: revokedBy })
          .eq('organization_id', organizationId)
          .eq('id', id)
          .is('revoked_at', null)
          .select('id');
        if (error) fail('oauth_grants.revoke', error);
        return (data ?? []).length > 0;
      },
      async revokeAll(organizationId, revokedBy, at) {
        const { data, error } = await db
          .from('oauth_grants')
          .update({ revoked_at: at, revoked_by: revokedBy })
          .eq('organization_id', organizationId)
          .is('revoked_at', null)
          .select('id');
        if (error) fail('oauth_grants.revokeAll', error);
        return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
      },
      async touch(id, at) {
        const { error } = await db.from('oauth_grants').update({ last_used_at: at }).eq('id', id);
        if (error) fail('oauth_grants.touch', error);
      },
    },
    oauthCodes: {
      async create(code) {
        const { error } = await db.from('oauth_authorization_codes').insert(code);
        if (error) fail('oauth_authorization_codes.create', error);
      },
      async findByHash(codeHash) {
        const { data, error } = await db
          .from('oauth_authorization_codes')
          .select(OAUTH_CODE_COLUMNS)
          .eq('code_hash', codeHash)
          .maybeSingle();
        if (error) fail('oauth_authorization_codes.findByHash', error);
        return (data as StoredOAuthCode | null) ?? null;
      },
      async consume(codeHash, grantId, now) {
        // One statement decides who gets the code: only a row still unused and not expired
        // is changed, and only the caller whose update changed it sees a row come back.
        const { data, error } = await db
          .from('oauth_authorization_codes')
          .update({ used_at: now, grant_id: grantId })
          .eq('code_hash', codeHash)
          .is('used_at', null)
          .gt('expires_at', now)
          .select('id');
        if (error) fail('oauth_authorization_codes.consume', error);
        return (data ?? []).length > 0;
      },
      async deleteExpired(before) {
        const { error } = await db
          .from('oauth_authorization_codes')
          .delete()
          .lt('expires_at', before);
        if (error) fail('oauth_authorization_codes.deleteExpired', error);
      },
    },
    oauthTokens: {
      async create(tokens) {
        if (tokens.length === 0) return;
        const { error } = await db.from('oauth_tokens').insert(tokens);
        if (error) fail('oauth_tokens.create', error);
      },
      async findByHash(tokenHash) {
        const { data, error } = await db
          .from('oauth_tokens')
          .select(OAUTH_TOKEN_COLUMNS)
          .eq('token_hash', tokenHash)
          .maybeSingle();
        if (error) fail('oauth_tokens.findByHash', error);
        return (data as StoredOAuthToken | null) ?? null;
      },
      async supersede(id, at) {
        const { data, error } = await db
          .from('oauth_tokens')
          .update({ superseded_at: at })
          .eq('id', id)
          .eq('kind', 'refresh')
          .is('superseded_at', null)
          .select('id');
        if (error) fail('oauth_tokens.supersede', error);
        return (data ?? []).length > 0;
      },
      async deleteByGrants(grantIds) {
        if (grantIds.length === 0) return;
        const { error } = await db.from('oauth_tokens').delete().in('grant_id', grantIds);
        if (error) fail('oauth_tokens.deleteByGrants', error);
      },
      async deleteExpired(grantId, before) {
        const { error } = await db
          .from('oauth_tokens')
          .delete()
          .eq('grant_id', grantId)
          .eq('kind', 'access')
          .lt('expires_at', before);
        if (error) fail('oauth_tokens.deleteExpired', error);
      },
    },
    externalEvents: {
      async insert(event) {
        // The unique key (organization, source_app, external_id) decides: a repeat inserts
        // nothing and returns no row, and the stored event is read instead.
        const { data, error } = await db
          .from('external_events')
          .upsert(event, {
            onConflict: 'organization_id,source_app,external_id',
            ignoreDuplicates: true,
          })
          .select(EXTERNAL_EVENT_COLUMNS);
        if (error) fail('external_events.insert', error);
        const stored = (data ?? [])[0] as ExternalEvent | undefined;
        if (stored) return { event: stored, duplicate: false };
        const existing = await db
          .from('external_events')
          .select(EXTERNAL_EVENT_COLUMNS)
          .eq('organization_id', event.organization_id)
          .eq('source_app', event.source_app)
          .eq('external_id', event.external_id)
          .single();
        if (existing.error) fail('external_events.insert', existing.error);
        return { event: existing.data as ExternalEvent, duplicate: true };
      },
      async listByOrganization(organizationId, { limit, offset }) {
        const { data, error, count } = await db
          .from('external_events')
          .select(EXTERNAL_EVENT_COLUMNS, { count: 'exact' })
          .eq('organization_id', organizationId)
          .order('received_at', { ascending: false })
          .order('id', { ascending: false })
          .range(offset, offset + limit - 1);
        if (error) fail('external_events.list', error);
        return { data: (data ?? []) as ExternalEvent[], total: count ?? 0 };
      },
      async latestReceivedAt(organizationId) {
        const { data, error } = await db
          .from('external_events')
          .select('received_at')
          .eq('organization_id', organizationId)
          .order('received_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) fail('external_events.latestReceivedAt', error);
        return (data as { received_at: string } | null)?.received_at ?? null;
      },
      async listSince(organizationId, since) {
        const rows: ExternalEventFacts[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('external_events')
            .select('type, currency, amount_micros, attribution')
            .eq('organization_id', organizationId)
            .gte('received_at', since)
            .order('received_at', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('external_events.listSince', error);
          rows.push(...((data ?? []) as ExternalEventFacts[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    approvalEmails: {
      async find(organizationId) {
        const { data, error } = await db
          .from('approval_email_settings')
          .select('enabled, last_sent_at')
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('approval_email_settings.find', error);
        return (data as ApprovalEmailSettings | null) ?? null;
      },
      async setEnabled(organizationId, enabled, updatedBy) {
        const { data, error } = await db
          .from('approval_email_settings')
          .upsert(
            {
              organization_id: organizationId,
              enabled,
              updated_by: updatedBy,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'organization_id' },
          )
          .select('enabled, last_sent_at')
          .single();
        if (error) fail('approval_email_settings.setEnabled', error);
        return data as ApprovalEmailSettings;
      },
      async claim(organizationId, olderThan, now) {
        // The row has to exist for the conditional update below to be the one decision.
        const made = await db
          .from('approval_email_settings')
          .upsert(
            { organization_id: organizationId },
            { onConflict: 'organization_id', ignoreDuplicates: true },
          );
        if (made.error) fail('approval_email_settings.claim', made.error);
        const { data, error } = await db
          .from('approval_email_settings')
          .update({ last_sent_at: now })
          .eq('organization_id', organizationId)
          .eq('enabled', true)
          .or(`last_sent_at.is.null,last_sent_at.lt.${olderThan}`)
          .select('organization_id');
        if (error) fail('approval_email_settings.claim', error);
        return (data ?? []).length > 0;
      },
      async restore(organizationId, lastSentAt) {
        const { error } = await db
          .from('approval_email_settings')
          .update({ last_sent_at: lastSentAt })
          .eq('organization_id', organizationId);
        if (error) fail('approval_email_settings.restore', error);
      },
    },
    autopilotRemoval: {
      async find(organizationId) {
        const { data, error } = await db
          .from('autopilot_removal_settings')
          .select(AUTOPILOT_REMOVAL_COLUMNS)
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('autopilot_removal_settings.find', error);
        return (data as AutopilotRemoval | null) ?? null;
      },
      async upsert(organizationId, settings, updatedBy) {
        const { data, error } = await db
          .from('autopilot_removal_settings')
          .upsert(
            {
              ...settings,
              organization_id: organizationId,
              updated_by: updatedBy,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'organization_id' },
          )
          .select(AUTOPILOT_REMOVAL_COLUMNS)
          .single();
        if (error) fail('autopilot_removal_settings.upsert', error);
        return data as AutopilotRemoval;
      },
    },
    autopilotWriting: {
      async find(organizationId) {
        const { data, error } = await db
          .from('autopilot_writing_settings')
          .select(AUTOPILOT_WRITING_COLUMNS)
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('autopilot_writing_settings.find', error);
        return (data as AutopilotWriting | null) ?? null;
      },
      async upsert(organizationId, settings, updatedBy) {
        const { data, error } = await db
          .from('autopilot_writing_settings')
          .upsert(
            {
              ...settings,
              organization_id: organizationId,
              updated_by: updatedBy,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'organization_id' },
          )
          .select(AUTOPILOT_WRITING_COLUMNS)
          .single();
        if (error) fail('autopilot_writing_settings.upsert', error);
        return data as AutopilotWriting;
      },
    },
    autopilotSettings: {
      async find(organizationId) {
        const { data, error } = await db
          .from('autopilot_settings')
          .select(AUTOPILOT_COLUMNS)
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('autopilot_settings.find', error);
        return (data as AutopilotSettings | null) ?? null;
      },
      async upsert(organizationId, settings) {
        const { data, error } = await db
          .from('autopilot_settings')
          .upsert(
            { ...settings, organization_id: organizationId, updated_at: new Date().toISOString() },
            { onConflict: 'organization_id' },
          )
          .select(AUTOPILOT_COLUMNS)
          .single();
        if (error) fail('autopilot_settings.upsert', error);
        return data as AutopilotSettings;
      },
    },
    usage: {
      async reserve(input) {
        const { data, error } = await db.rpc('reserve_usage', {
          p_organization_id: input.organization_id,
          p_feature: input.feature,
          p_units: input.units,
          p_period_start: input.period_start,
          p_checks: input.checks,
          p_requested_by: input.requested_by,
          p_expires_at: input.expires_at,
        });
        if (error) fail('usage.reserve', error);
        const result = data as { id?: string; refused?: string; used?: number; limit?: number };
        if (typeof result?.id === 'string') return { id: result.id };
        return {
          refused: result.refused as LimitKey,
          used: Number(result.used ?? 0),
          limit: Number(result.limit ?? 0),
        };
      },
      async settle(id, status) {
        const { error } = await db
          .from('usage_events')
          .update({ status, settled_at: new Date().toISOString() })
          .eq('id', id)
          .eq('status', 'reserved');
        if (error) fail('usage.settle', error);
      },
      async countedSince(organizationId, from) {
        const totals: Partial<Record<UsageFeature, number>> = {};
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('usage_events')
            .select('feature, units')
            .eq('organization_id', organizationId)
            .eq('status', 'counted')
            .gte('created_at', from)
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('usage.countedSince', error);
          for (const row of (data ?? []) as Array<{ feature: UsageFeature; units: number }>) {
            totals[row.feature] = (totals[row.feature] ?? 0) + row.units;
          }
          if ((data ?? []).length < READ_PAGE) return totals;
        }
      },
      async summarySince(from) {
        const rows: Array<{
          feature: string;
          status: 'reserved' | 'counted' | 'released';
          units: number;
        }> = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('usage_events')
            .select('feature, status, units')
            .gte('created_at', from)
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('usage.summarySince', error);
          rows.push(...((data ?? []) as typeof rows));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    subscriptionChanges: {
      async insert(change) {
        const { error } = await db.from('subscription_changes').insert(change);
        if (error) fail('subscription_changes.insert', error);
      },
      async listSince(from) {
        const { data, error } = await db
          .from('subscription_changes')
          .select(
            'organization_id, source, from_plan, to_plan, from_status, to_status, direction, changed_by, created_at',
          )
          .gte('created_at', from)
          .order('created_at', { ascending: false })
          .limit(READ_PAGE);
        if (error) fail('subscription_changes.listSince', error);
        return (data ?? []) as Array<SubscriptionChange & { created_at: string }>;
      },
    },
    limitEvents: {
      async insert(event) {
        const { error } = await db.from('limit_events').insert(event);
        if (error) fail('limit_events.insert', error);
      },
      async insertOnce(event) {
        const { error } = await db.from('limit_events').insert(event);
        if (!error) return true;
        if (error.code === '23505') return false;
        fail('limit_events.insertOnce', error);
      },
      async listSince(from) {
        const rows: Array<LimitEvent & { created_at: string }> = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('limit_events')
            .select('organization_id, kind, limit_key, used, limit_value, period_start, created_at')
            .gte('created_at', from)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('limit_events.listSince', error);
          rows.push(...((data ?? []) as typeof rows));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    metaGrants: {
      async save(grant, at) {
        const { error } = await db.from('meta_grants').upsert(
          {
            ...grant,
            last_error: null,
            last_error_code: null,
            last_error_at: null,
            granted_at: at,
            updated_at: at,
          },
          { onConflict: 'connection_id' },
        );
        if (error) fail('meta_grants.save', error);
      },
      async find(organizationId) {
        const { data, error } = await db
          .from('meta_grants')
          .select(META_GRANT_COLUMNS)
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('meta_grants.find', error);
        return (data as MetaGrant | null) ?? null;
      },
      async findByMetaUserId(metaUserId) {
        const { data, error } = await db
          .from('meta_grants')
          .select(META_GRANT_COLUMNS)
          .eq('meta_user_id', metaUserId);
        if (error) fail('meta_grants.findByMetaUserId', error);
        return (data ?? []) as MetaGrant[];
      },
      async recordError(connectionId, failure) {
        const { error } = await db
          .from('meta_grants')
          .update({
            last_error: failure.message,
            last_error_code: failure.code,
            last_error_at: failure.at,
            updated_at: failure.at,
          })
          .eq('connection_id', connectionId);
        if (error) fail('meta_grants.recordError', error);
      },
      async clearError(connectionId, at) {
        const { error } = await db
          .from('meta_grants')
          .update({ last_error: null, last_error_code: null, last_error_at: null, updated_at: at })
          .eq('connection_id', connectionId)
          .not('last_error', 'is', null);
        if (error) fail('meta_grants.clearError', error);
      },
      async deleteByConnection(connectionId) {
        const { error } = await db.from('meta_grants').delete().eq('connection_id', connectionId);
        if (error) fail('meta_grants.delete', error);
      },
    },
    metaDataDeletions: {
      async insert(request) {
        const { error } = await db.from('meta_data_deletion_requests').insert(request);
        if (error) fail('meta_data_deletion_requests.insert', error);
      },
      async find(confirmationCode) {
        const { data, error } = await db
          .from('meta_data_deletion_requests')
          .select(META_DATA_DELETION_COLUMNS)
          .eq('confirmation_code', confirmationCode)
          .maybeSingle();
        if (error) fail('meta_data_deletion_requests.find', error);
        return (data as MetaDataDeletionRequest | null) ?? null;
      },
    },
    stripe: {
      async upsertTransactions(connection, transactions, syncedAt) {
        for (let start = 0; start < transactions.length; start += WRITE_CHUNK) {
          const { error } = await db.from('stripe_transactions').upsert(
            transactions.slice(start, start + WRITE_CHUNK).map((transaction) => ({
              ...transaction,
              organization_id: connection.organization_id,
              connection_id: connection.id,
              synced_at: syncedAt,
            })),
            { onConflict: 'organization_id,transaction_id' },
          );
          if (error) fail('stripe_transactions.upsert', error);
        }
      },
      async latestTransactionAt(organizationId) {
        const { data, error } = await db
          .from('stripe_transactions')
          .select('occurred_at')
          .eq('organization_id', organizationId)
          .order('occurred_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) fail('stripe_transactions.latest', error);
        return (data as { occurred_at: string } | null)?.occurred_at ?? null;
      },
      async upsertSubscriptions(connection, subscriptions, syncedAt) {
        for (let start = 0; start < subscriptions.length; start += WRITE_CHUNK) {
          const { error } = await db.from('stripe_subscriptions').upsert(
            subscriptions.slice(start, start + WRITE_CHUNK).map((subscription) => ({
              ...subscription,
              organization_id: connection.organization_id,
              connection_id: connection.id,
              synced_at: syncedAt,
            })),
            { onConflict: 'organization_id,subscription_id' },
          );
          if (error) fail('stripe_subscriptions.upsert', error);
        }
      },
      async deleteStaleSubscriptions(organizationId, syncedBefore) {
        const { error } = await db
          .from('stripe_subscriptions')
          .delete()
          .eq('organization_id', organizationId)
          .lt('synced_at', syncedBefore);
        if (error) fail('stripe_subscriptions.deleteStale', error);
      },
      async countActiveSubscriptions(organizationId) {
        const { count, error } = await db
          .from('stripe_subscriptions')
          .select('subscription_id', { count: 'exact', head: true })
          .eq('organization_id', organizationId)
          .eq('status', 'active');
        if (error) fail('stripe_subscriptions.countActive', error);
        return count ?? 0;
      },
      async revenue(organizationId, from, to) {
        const rows: StripeRevenueRow[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .rpc('stripe_revenue', { p_organization_id: organizationId, p_from: from, p_to: to })
            .order('day', { ascending: true, nullsFirst: true })
            .order('currency', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('stripe_revenue', error);
          for (const row of (data ?? []) as StripeRevenueRow[]) {
            // bigint columns can arrive as text.
            rows.push({
              day: row.day,
              currency: row.currency,
              payments: Number(row.payments),
              customers: Number(row.customers),
              gross_minor: Number(row.gross_minor),
              refunds_minor: Number(row.refunds_minor),
              disputes_minor: Number(row.disputes_minor),
              fees_minor: Number(row.fees_minor),
              net_minor: Number(row.net_minor),
              subscription_minor: Number(row.subscription_minor),
            });
          }
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    tiktokAccounts: {
      async saveGrant(grant, advertiserIds, at) {
        const { error } = await db.from('tiktok_grants').upsert(
          {
            ...grant,
            last_error: null,
            last_error_code: null,
            last_error_at: null,
            granted_at: at,
            updated_at: at,
          },
          { onConflict: 'connection_id' },
        );
        if (error) fail('tiktok_grants.save', error);

        // Ad accounts the new grant no longer reaches go; the rest start clean.
        const { data: existing, error: readError } = await db
          .from('tiktok_ad_accounts')
          .select('advertiser_id')
          .eq('connection_id', grant.connection_id);
        if (readError) fail('tiktok_ad_accounts.read', readError);
        const gone = ((existing ?? []) as Array<{ advertiser_id: string }>)
          .map((row) => row.advertiser_id)
          .filter((id) => !advertiserIds.includes(id));
        if (gone.length > 0) {
          const { error: deleteError } = await db
            .from('tiktok_ad_accounts')
            .delete()
            .eq('connection_id', grant.connection_id)
            .in('advertiser_id', gone);
          if (deleteError) fail('tiktok_ad_accounts.prune', deleteError);
        }
        if (advertiserIds.length === 0) return;
        // last_synced_at is left out, so an account linked again keeps its last sync.
        const { error: saveError } = await db.from('tiktok_ad_accounts').upsert(
          advertiserIds.map((advertiser_id) => ({
            connection_id: grant.connection_id,
            organization_id: grant.organization_id,
            advertiser_id,
            connected_by: grant.granted_by,
            status: 'connected',
            last_error: null,
            last_error_code: null,
            last_error_at: null,
            updated_at: at,
          })),
          { onConflict: 'connection_id,advertiser_id' },
        );
        if (saveError) fail('tiktok_ad_accounts.save', saveError);
      },
      async findGrant(organizationId) {
        const { data, error } = await db
          .from('tiktok_grants')
          .select(TIKTOK_GRANT_COLUMNS)
          .eq('organization_id', organizationId)
          .maybeSingle();
        if (error) fail('tiktok_grants.find', error);
        return (data as TikTokGrant | null) ?? null;
      },
      async listAccounts(organizationId) {
        const { data, error } = await db
          .from('tiktok_ad_accounts')
          .select(TIKTOK_AD_ACCOUNT_COLUMNS)
          .eq('organization_id', organizationId)
          .order('advertiser_id', { ascending: true })
          .limit(1000);
        if (error) fail('tiktok_ad_accounts.list', error);
        return (data ?? []) as TikTokAdAccount[];
      },
      async markSynced(connectionId, advertiserId, at) {
        const { error } = await db
          .from('tiktok_ad_accounts')
          .update({
            status: 'connected',
            last_synced_at: at,
            last_error: null,
            last_error_code: null,
            last_error_at: null,
            updated_at: at,
          })
          .eq('connection_id', connectionId)
          .eq('advertiser_id', advertiserId);
        if (error) fail('tiktok_ad_accounts.markSynced', error);
      },
      async recordAccountError(connectionId, advertiserId, failure) {
        const { error } = await db
          .from('tiktok_ad_accounts')
          .update({
            status: 'error',
            last_error: failure.message,
            last_error_code: failure.code,
            last_error_at: failure.at,
            updated_at: failure.at,
          })
          .eq('connection_id', connectionId)
          .eq('advertiser_id', advertiserId);
        if (error) fail('tiktok_ad_accounts.recordError', error);
      },
      async recordGrantError(connectionId, failure) {
        const { error } = await db
          .from('tiktok_grants')
          .update({
            last_error: failure.message,
            last_error_code: failure.code,
            last_error_at: failure.at,
            updated_at: failure.at,
          })
          .eq('connection_id', connectionId);
        if (error) fail('tiktok_grants.recordError', error);
      },
      async deleteByConnection(connectionId) {
        const accounts = await db
          .from('tiktok_ad_accounts')
          .delete()
          .eq('connection_id', connectionId);
        if (accounts.error) fail('tiktok_ad_accounts.delete', accounts.error);
        const grant = await db.from('tiktok_grants').delete().eq('connection_id', connectionId);
        if (grant.error) fail('tiktok_grants.delete', grant.error);
      },
    },
    shopifyStores: {
      async recordConnected({ organization_id, shop, connected_by, at }) {
        // Read, then update or insert. A store connected twice at the same moment hits the
        // unique pair; the second attempt then updates the row the first one added.
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const { data: existing, error: readError } = await db
            .from('shopify_store_log')
            .select('id, times_connected')
            .eq('organization_id', organization_id)
            .eq('shop', shop)
            .maybeSingle();
          if (readError) fail('shopify_store_log.read', readError);
          if (existing) {
            const row = existing as { id: string; times_connected: number };
            const { error } = await db
              .from('shopify_store_log')
              .update({
                last_connected_at: at,
                last_connected_by: connected_by,
                times_connected: row.times_connected + 1,
                disconnected_at: null,
              })
              .eq('id', row.id);
            if (error) fail('shopify_store_log.update', error);
            return;
          }
          const { error } = await db.from('shopify_store_log').insert({
            organization_id,
            shop,
            first_connected_at: at,
            last_connected_at: at,
            last_connected_by: connected_by,
          });
          if (!error) return;
          if (error.code !== '23505' || attempt > 0) fail('shopify_store_log.insert', error);
        }
      },
      async recordDisconnected(organizationId, shop, at) {
        const { error } = await db
          .from('shopify_store_log')
          .update({ disconnected_at: at })
          .eq('organization_id', organizationId)
          .eq('shop', shop);
        if (error) fail('shopify_store_log.recordDisconnected', error);
      },
      async deleteByShop(shop, keepOrganizationId) {
        let query = db.from('shopify_store_log').delete().eq('shop', shop);
        if (keepOrganizationId) query = query.neq('organization_id', keepOrganizationId);
        const { error } = await query;
        if (error) fail('shopify_store_log.deleteByShop', error);
      },
      async list({ limit, offset }) {
        const { data, error, count } = await db
          .from('shopify_store_log')
          .select(SHOPIFY_STORE_COLUMNS, { count: 'exact' })
          .order('last_connected_at', { ascending: false })
          .order('id', { ascending: true })
          .range(offset, offset + limit - 1);
        if (error) fail('shopify_store_log.list', error);
        return { data: (data ?? []) as ShopifyStoreLogRow[], total: count ?? 0 };
      },
    },
    landingPages: {
      async createMany(pages) {
        if (pages.length === 0) return [];
        const { data, error } = await db
          .from('landing_page_drafts')
          .insert(pages)
          .select(LANDING_PAGE_COLUMNS);
        if (error) fail('landing_page_drafts.createMany', error);
        return (data ?? []) as StoredLandingPage[];
      },
      async listByOrganization(organizationId, limit) {
        const { data, error } = await db
          .from('landing_page_drafts')
          .select(LANDING_PAGE_COLUMNS)
          .eq('organization_id', organizationId)
          .eq('status', 'draft')
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .limit(limit);
        if (error) fail('landing_page_drafts.list', error);
        return (data ?? []) as StoredLandingPage[];
      },
      async findById(id) {
        const { data, error } = await db
          .from('landing_page_drafts')
          .select(LANDING_PAGE_COLUMNS)
          .eq('id', id)
          .maybeSingle();
        if (error) fail('landing_page_drafts.findById', error);
        return (data as StoredLandingPage | null) ?? null;
      },
      async discard(id, discardedAt) {
        const { data, error } = await db
          .from('landing_page_drafts')
          .update({ status: 'discarded', discarded_at: discardedAt })
          .eq('id', id)
          .eq('status', 'draft')
          .select(LANDING_PAGE_COLUMNS)
          .maybeSingle();
        if (error) fail('landing_page_drafts.discard', error);
        return (data as StoredLandingPage | null) ?? null;
      },
    },
    adDrafts: {
      async createMany(drafts) {
        if (drafts.length === 0) return [];
        const { data, error } = await db.from('ad_drafts').insert(drafts).select(AD_DRAFT_COLUMNS);
        if (error) fail('ad_drafts.createMany', error);
        return (data ?? []) as StoredAdDraft[];
      },
      async listByOrganization(organizationId, { campaignId, limit }) {
        let query = db
          .from('ad_drafts')
          .select(AD_DRAFT_COLUMNS)
          .eq('organization_id', organizationId)
          .neq('status', 'discarded');
        if (campaignId) query = query.eq('campaign_id', campaignId);
        const { data, error } = await query
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .limit(limit);
        if (error) fail('ad_drafts.list', error);
        return (data ?? []) as StoredAdDraft[];
      },
      async listAutopilotSince(organizationId, since) {
        const { data, error } = await db
          .from('ad_drafts')
          .select('campaign_id, created_at')
          .eq('organization_id', organizationId)
          .is('created_by', null)
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .limit(500);
        if (error) fail('ad_drafts.listAutopilotSince', error);
        return (data ?? []) as Array<{ campaign_id: string; created_at: string }>;
      },
      async findById(id) {
        const { data, error } = await db
          .from('ad_drafts')
          .select(AD_DRAFT_COLUMNS)
          .eq('id', id)
          .maybeSingle();
        if (error) fail('ad_drafts.findById', error);
        return (data as StoredAdDraft | null) ?? null;
      },
      async discard(id, discardedAt) {
        const { data, error } = await db
          .from('ad_drafts')
          .update({ status: 'discarded', discarded_at: discardedAt })
          .eq('id', id)
          .eq('status', 'draft')
          .select(AD_DRAFT_COLUMNS)
          .maybeSingle();
        if (error) fail('ad_drafts.discard', error);
        return (data as StoredAdDraft | null) ?? null;
      },
      async setState(id, change, from) {
        const { data, error } = await db
          .from('ad_drafts')
          .update(change)
          .eq('id', id)
          .in('status', from)
          .select(AD_DRAFT_COLUMNS)
          .maybeSingle();
        if (error) fail('ad_drafts.setState', error);
        return (data as StoredAdDraft | null) ?? null;
      },
      async recentConcepts(campaignId, limit) {
        const { data, error } = await db
          .from('ad_drafts')
          .select('concept')
          .eq('campaign_id', campaignId)
          .order('created_at', { ascending: false })
          .limit(limit);
        if (error) fail('ad_drafts.recentConcepts', error);
        return ((data ?? []) as Array<{ concept: string }>).map((row) => row.concept);
      },
    },
    productMappings: {
      async replaceAll(organizationId, links, refreshedAt) {
        for (let start = 0; start < links.length; start += WRITE_CHUNK) {
          const { error } = await db.from('product_mappings').upsert(
            links.slice(start, start + WRITE_CHUNK).map((link) => ({
              ...link,
              organization_id: organizationId,
              refreshed_at: refreshedAt,
            })),
            { onConflict: 'campaign_id,product_id' },
          );
          if (error) fail('product_mappings.replaceAll', error);
        }
        // Links this refresh did not find any more.
        const { error } = await db
          .from('product_mappings')
          .delete()
          .eq('organization_id', organizationId)
          .lt('refreshed_at', refreshedAt);
        if (error) fail('product_mappings.replaceAll', error);
      },
      async listByOrganization(organizationId) {
        const rows: ProductLink[] = [];
        for (let offset = 0; ; offset += READ_PAGE) {
          const { data, error } = await db
            .from('product_mappings')
            .select('campaign_id, product_id, confidence, evidence, item_ids')
            .eq('organization_id', organizationId)
            // Alphabetical happens to be strongest first: confirmed, likely, uncertain.
            .order('confidence', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + READ_PAGE - 1);
          if (error) fail('product_mappings.list', error);
          rows.push(...((data ?? []) as ProductLink[]));
          if ((data ?? []).length < READ_PAGE) return rows;
        }
      },
    },
    changeActions: {
      async begin(action, staleBefore) {
        // An attempt that never finished (the process stopped mid-way): its outcome is
        // unknown, which the next attempt finds out by reading the platform first.
        const { error: staleError } = await db
          .from('change_actions')
          .update({
            status: 'abandoned',
            finished_at: action.started_at,
            error: 'This attempt stopped before it finished; a later attempt took over.',
          })
          .eq('approval_request_id', action.approval_request_id)
          .eq('status', 'executing')
          .lt('started_at', staleBefore);
        if (staleError) fail('change_actions.begin', staleError);

        const { data, error } = await db
          .from('change_actions')
          .insert({ ...action, status: 'executing' })
          .select('id')
          .single();
        // 23505: the one-in-flight index refused it: another attempt is running.
        if (error?.code === '23505') return null;
        if (error) fail('change_actions.begin', error);
        return (data as { id: string }).id;
      },
      async finish(id, result) {
        const { error } = await db
          .from('change_actions')
          .update(result)
          .eq('id', id)
          .eq('status', 'executing');
        if (error) fail('change_actions.finish', error);
      },
      async hasRunning(approvalRequestId, staleBefore) {
        const { data, error } = await db
          .from('change_actions')
          .select('id')
          .eq('approval_request_id', approvalRequestId)
          .eq('status', 'executing')
          .gte('started_at', staleBefore)
          .limit(1);
        if (error) fail('change_actions.hasRunning', error);
        return (data ?? []).length > 0;
      },
      async listByRequests(organizationId, approvalRequestIds) {
        if (approvalRequestIds.length === 0) return [];
        const { data, error } = await db
          .from('change_actions')
          .select(
            'approval_request_id, status, already_applied, verified, error, executed_by, started_at, finished_at',
          )
          .eq('organization_id', organizationId)
          .in('approval_request_id', approvalRequestIds)
          .order('started_at', { ascending: false })
          .limit(READ_PAGE);
        if (error) fail('change_actions.listByRequests', error);
        return (data ?? []) as Array<ChangeAttempt & { approval_request_id: string }>;
      },
    },
    avatarFiles: {
      async upload(path, bytes, contentType) {
        const { error } = await db.storage
          .from(AVATAR_BUCKET)
          .upload(path, bytes, { contentType, upsert: false, cacheControl: '31536000' });
        if (error) fail('avatars.upload', error);
      },
      async remove(path) {
        const { error } = await db.storage.from(AVATAR_BUCKET).remove([path]);
        if (error) fail('avatars.remove', error);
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
      async deleteUser(userId) {
        // A hard delete (shouldSoftDelete false): the email can be used again, and the
        // profile goes with the auth user through its foreign key.
        const { error } = await db.auth.admin.deleteUser(userId, false);
        if (error && error.code !== 'user_not_found') fail('auth.deleteUser', error);
      },
    },
  };
}
