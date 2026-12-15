import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import pino from 'pino';
import request from 'supertest';
import type { Express } from 'express';
import type {
  AiChat,
  AiChatFolder,
  AuditLogEntry,
  ApprovalRequest,
  BudgetSettings,
  BusinessProfile,
  Campaign,
  Connection,
  Product,
  NewAuditLogEntry,
  Organization,
  Profile,
  SyncRun,
  EntitlementOverride,
  Subscription,
  UsageFeature,
  AutopilotSettings,
  AutopilotRemoval,
  AutopilotWriting,
  TikTokAdAccount,
  TikTokGrant,
} from '@adnest/shared';
import { createApp, type AppDeps } from '../app';
import { createTokenVerifier } from '../lib/tokenVerifier';
import {
  EmailAlreadyRegisteredError,
  InviteEmailRateLimitedError,
  InviteEmailRejectedError,
  type ChangeActionResult,
  type DailyMetrics,
  type NewChangeAction,
  type NewOrder,
  type NewProductVariant,
  type Job,
  type LandingPageRow,
  type StoredAdDraft,
  type StoredLandingPage,
  type NewAiRun,
  type NewAiContext,
  type AiSavedChat,
  type KnowledgeEmbedding,
  type Repositories,
  type KeywordDataRepository,
  type StoredAccountStatus,
  type StoredCampaignState,
  type StoredCampaignPlan,
  type StoredConversionAction,
  type StoredRecommendation,
  type KeywordDay,
  type SearchTermDay,
  type StoredAdGroup,
  type StoredKeyword,
  type LimitEvent,
  type ShopifyStoreLogRow,
  type SubscriptionChange,
  type NewOAuthCode,
  type NewOAuthGrant,
  type NewOAuthToken,
  type NewExternalEvent,
  type StoredOAuthGrant,
  type MetaGrant,
  type MetaDataDeletionRequest,
  type NewStripeSubscription,
  type NewStripeTransaction,
  type StripeRevenueRow,
} from '../repositories/types';
import type { ProductDay, ProductLink } from '../metrics/productMapping';
import type { AiRunFacts } from '../metrics/aiUsage';

export const ISSUER = 'https://test-project.supabase.co/auth/v1';

export const ORG_A: Organization = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Org A',
  created_at: '2026-01-01T00:00:00.000Z',
};
export const ORG_B: Organization = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Org B',
  created_at: '2026-01-02T00:00:00.000Z',
};

function profile(overrides: Partial<Profile> & Pick<Profile, 'id' | 'email'>): Profile {
  return {
    organization_id: null,
    full_name: null,
    role: 'customer',
    org_role: 'member',
    disabled_at: null,
    avatar_path: null,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export const ADMIN = profile({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  email: 'admin@example.com',
  role: 'admin',
});
export const CUSTOMER_A = profile({
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  email: 'a@example.com',
  organization_id: ORG_A.id,
  org_role: 'owner',
});
/** Not in the default data set; add with `ctx.profiles.set` when a test needs a plain member. */
export const MEMBER_A = profile({
  id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  email: 'member-a@example.com',
  organization_id: ORG_A.id,
});
export const CUSTOMER_B = profile({
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  email: 'b@example.com',
  organization_id: ORG_B.id,
  org_role: 'owner',
});
export const DISABLED_CUSTOMER = profile({
  id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  email: 'disabled@example.com',
  organization_id: ORG_A.id,
  disabled_at: '2026-02-01T00:00:00.000Z',
});
export const ORPHAN_CUSTOMER = profile({
  id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  email: 'orphan@example.com',
});

/** The categories the stripe_revenue function counts. */
const STRIPE_REVENUE_CATEGORIES = [
  'charge',
  'partial_capture_reversal',
  'refund',
  'refund_failure',
  'charge_failure',
  'dispute',
  'dispute_reversal',
  'fee',
  'network_cost',
  'tax',
];

/** In-memory stand-in for the Supabase repositories. */
export function createFakeRepos() {
  const profiles = new Map(
    [ADMIN, CUSTOMER_A, CUSTOMER_B, DISABLED_CUSTOMER, ORPHAN_CUSTOMER].map((p) => [
      p.id,
      { ...p },
    ]),
  );
  const organizations = new Map([ORG_A, ORG_B].map((o) => [o.id, o]));
  const auditEntries: NewAuditLogEntry[] = [];
  const budgets = new Map<string, BudgetSettings>();
  const businessProfiles = new Map<string, BusinessProfile>();
  const campaigns = new Map<string, Campaign>();
  const approvals = new Map<string, ApprovalRequest>();
  const connections: Connection[] = [];
  /** Stored (encrypted) credentials by connection id. */
  const connectionCredentials = new Map<string, string>();
  /** Products, with the handle the database keeps beside the shared Product fields. */
  const products = new Map<
    string,
    Product & {
      handle?: string | null;
      description?: string | null;
      online_store_url?: string | null;
    }
  >();
  /** As recorded; `created_at` is set by the database (here: the fake clock). */
  const aiRuns: Array<NewAiRun & { created_at?: string }> = [];
  /** Recorded AI contexts, and the organizations an admin opted out. */
  const aiContexts: Array<NewAiContext & { created_at: string }> = [];
  const aiContextOptOuts = new Set<string>();
  const knowledgeEmbeddings: KnowledgeEmbedding[] = [];
  /** Saved AI chats, oldest first, and when each organization's chat was last cleared. */
  const aiSavedChats: AiSavedChat[] = [];
  const aiChatFolders: Array<AiChatFolder & { organization_id: string }> = [];
  const aiChats: Array<AiChat & { organization_id: string }> = [];
  const aiChatCleared = new Map<string, string>();
  const aiSeparateFolders = new Map<string, boolean>();
  /**
   * Subscriptions by organization. Both test organizations start on Agency, so tests of
   * other features are not limited by a plan; plan tests set or delete rows themselves.
   */
  const subscriptions = new Map<string, Subscription>(
    [ORG_A, ORG_B].map((o) => [
      o.id,
      {
        organization_id: o.id,
        plan_id: 'agency',
        status: 'active',
        current_period_start: '2026-01-01T00:00:00.000Z',
        current_period_end: null,
        scheduled_plan_id: null,
        scheduled_change_at: null,
        updated_by: null,
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ]),
  );
  const entitlementOverrides: EntitlementOverride[] = [];
  /** The usage ledger, oldest first. */
  const usageEvents: Array<{
    id: string;
    organization_id: string;
    feature: UsageFeature;
    units: number;
    status: 'reserved' | 'counted' | 'released';
    expires_at: string | null;
    created_at: string;
  }> = [];
  const subscriptionChanges: Array<SubscriptionChange & { created_at: string }> = [];
  const limitEvents: Array<LimitEvent & { created_at: string }> = [];
  const autopilotSettings = new Map<string, AutopilotSettings>();
  const autopilotWriting = new Map<string, AutopilotWriting>();
  const autopilotRemoval = new Map<string, AutopilotRemoval>();
  const approvalEmails = new Map<string, { enabled: boolean; last_sent_at: string | null }>();
  const shopifyStoreLog: ShopifyStoreLogRow[] = [];
  /** TikTok grants and ad accounts, each with its organization (not part of the API shape). */
  const tiktokGrants: Array<TikTokGrant & { organization_id: string }> = [];
  const tiktokAdAccounts: Array<TikTokAdAccount & { organization_id: string }> = [];
  /** Meta sign-ins (the token is in the connection). */
  const metaGrants: MetaGrant[] = [];
  const metaDataDeletions: MetaDataDeletionRequest[] = [];
  /** Copied Stripe data, keyed by `${organization_id}|${its own id}`, as the database does. */
  type StripeOwner = { organization_id: string; connection_id: string; synced_at: string };
  const stripeTransactions = new Map<string, NewStripeTransaction & StripeOwner>();
  const stripeSubscriptions = new Map<string, NewStripeSubscription & StripeOwner>();
  /** As the foreign key: rows for a connection that is gone are refused. */
  const requireConnection = (id: string) => {
    if (!connections.some((c) => c.id === id)) {
      throw new Error('Database error during stripe upsert: violates foreign key constraint');
    }
  };
  /** Every subscription read, by organization, to check caching. */
  const subscriptionReads: string[] = [];
  /** The job queue, with the lock the database keeps. */
  const jobs: Array<Job & { locked_until: string | null }> = [];
  /** The time the fake job queue uses to decide what is due; tests move it. */
  const clock = { now: () => Date.now() };
  const syncRuns: Array<SyncRun & { id: string; organization_id: string }> = [];
  /** Daily figures, keyed by `${campaign_id}|${date}`. */
  const metricsDaily = new Map<
    string,
    DailyMetrics & { organization_id: string; synced_at: string }
  >();
  /** Every attempt to apply an approved change, as the database keeps them. */
  const changeActions: Array<
    NewChangeAction & Partial<Omit<ChangeActionResult, 'status'>> & { id: string; status: string }
  > = [];
  /** Variants by external id, and orders by external id (each with its lines). */
  const productVariants = new Map<
    string,
    NewProductVariant & { organization_id: string; synced_at: string }
  >();
  /** As the database: a variant goes with its product (on delete cascade). */
  const dropOrphanVariants = () => {
    for (const [key, variant] of [...productVariants]) {
      if (!products.has(variant.product_id)) productVariants.delete(key);
    }
  };
  const orders = new Map<
    string,
    NewOrder & { id: string; organization_id: string; synced_at: string }
  >();
  /** Product figures, keyed by `${campaign_id}|${item_id}|${date}`. */
  const productMetricsDaily = new Map<
    string,
    ProductDay & { organization_id: string; synced_at: string }
  >();
  const landingPages: Array<LandingPageRow & { organization_id: string }> = [];
  /** Campaign plans, newest last. */
  const campaignPlans: StoredCampaignPlan[] = [];
  /** What Google says about the account beyond figures, as the sync stores it. */
  const signalStore = {
    campaignStates: [] as Array<StoredCampaignState & { organization_id: string }>,
    conversionActions: [] as Array<
      StoredConversionAction & { organization_id: string; synced_at: string }
    >,
    recommendations: [] as Array<StoredRecommendation & { organization_id: string }>,
    /** By organization. */
    accountStatus: new Map<string, StoredAccountStatus>(),
  };
  /** Copied ad groups, keywords and their daily figures, as the sync stores them. */
  const keywordStore = {
    adGroups: [] as Array<StoredAdGroup & { organization_id: string; synced_at: string }>,
    keywords: [] as Array<StoredKeyword & { organization_id: string; synced_at: string }>,
    keywordDays: [] as Array<KeywordDay & { organization_id: string; synced_at: string }>,
    searchTermDays: [] as Array<SearchTermDay & { organization_id: string; synced_at: string }>,
  };
  const productMappings: Array<ProductLink & { organization_id: string }> = [];
  const landingPageDrafts: Array<StoredLandingPage & { discarded_at: string | null }> = [];
  /** Ad drafts as the database keeps them, with when each was discarded. */
  const adDrafts: Array<StoredAdDraft & { discarded_at: string | null }> = [];
  /** As the database: links, figures and pages go with their campaign or product. */
  const dropOrphanLinks = () => {
    for (let i = productMappings.length - 1; i >= 0; i -= 1) {
      const link = productMappings[i]!;
      if (!campaigns.has(link.campaign_id) || !products.has(link.product_id)) {
        productMappings.splice(i, 1);
      }
    }
  };
  const inviteCalls: Array<{ email: string; fullName?: string; redirectTo: string }> = [];
  /** Set to make the next invite fail the way the email provider would. */
  const inviteBehaviour: { rateLimited: boolean; rejected: 'invalid' | 'not_authorized' | null } = {
    rateLimited: false,
    rejected: null,
  };
  let nextId = 1;
  const newId = () => `99999999-9999-4999-8999-${String(nextId++).padStart(12, '0')}`;
  const toEntry = (entry: NewAuditLogEntry, index: number): AuditLogEntry => ({
    ...entry,
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    created_at: '2026-03-01T00:00:00.000Z',
  });
  const banCalls: Array<{ userId: string; banned: boolean }> = [];
  const deletedUsers: string[] = [];
  /** Stored profile pictures, by path. */
  const avatarFiles = new Map<string, { contentType: string; size: number }>();
  const avatarFileBehaviour = { failUpload: false };
  /** Every organization id the API asked the database for. */
  const organizationReads: string[] = [];

  const page = <T>(items: T[], { limit, offset }: { limit: number; offset: number }) => ({
    data: items.slice(offset, offset + limit),
    total: items.length,
  });

  /** OAuth connections as the database keeps them: kept once ended. */
  const oauthGrants: Array<
    NewOAuthGrant & {
      created_at: string;
      last_used_at: string | null;
      revoked_at: string | null;
      revoked_by: string | null;
    }
  > = [];
  /** One-time authorization codes: only their hashes. */
  const oauthCodes: Array<NewOAuthCode & { used_at: string | null; grant_id: string | null }> = [];
  /** Access and refresh tokens: only their hashes. */
  const oauthTokens: Array<NewOAuthToken & { id: string; superseded_at: string | null }> = [];
  /** Events from other tools, oldest first. */
  const externalEvents: Array<NewExternalEvent & { id: string; received_at: string }> = [];
  const listedGrant = (row: (typeof oauthGrants)[number]): StoredOAuthGrant => ({
    id: row.id,
    organization_id: row.organization_id,
    client_id: row.client_id,
    authorized_by: row.authorized_by,
    scopes: row.scopes,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    revoked_at: row.revoked_at,
  });
  const listedExternalEvent = (row: (typeof externalEvents)[number]) => ({
    id: row.id,
    type: row.type,
    source_app: row.source_app,
    external_id: row.external_id,
    occurred_at: row.occurred_at,
    received_at: row.received_at,
    amount_micros: row.amount_micros,
    currency: row.currency,
    quantity: row.quantity,
    sku: row.sku,
    title: row.title,
    has_customer: row.customer_hash !== null,
    attribution: row.attribution,
    campaign_id: row.campaign_id,
    utm_source: row.utm_source,
    utm_medium: row.utm_medium,
    utm_campaign: row.utm_campaign,
  });

  const repos: Repositories = {
    oauthGrants: {
      create: async (grant) => {
        const row = {
          ...grant,
          created_at: new Date(clock.now()).toISOString(),
          last_used_at: null,
          revoked_at: null,
          revoked_by: null,
        };
        oauthGrants.push(row);
        return listedGrant(row);
      },
      findById: async (id) => {
        const row = oauthGrants.find((g) => g.id === id);
        return row ? listedGrant(row) : null;
      },
      listActive: async (organizationId) =>
        oauthGrants
          .filter((g) => g.organization_id === organizationId && g.revoked_at === null)
          .map(listedGrant)
          .reverse(),
      revoke: async (organizationId, id, revokedBy, at) => {
        const row = oauthGrants.find(
          (g) => g.organization_id === organizationId && g.id === id && g.revoked_at === null,
        );
        if (!row) return false;
        row.revoked_at = at;
        row.revoked_by = revokedBy;
        return true;
      },
      revokeAll: async (organizationId, revokedBy, at) => {
        const rows = oauthGrants.filter(
          (g) => g.organization_id === organizationId && g.revoked_at === null,
        );
        for (const row of rows) {
          row.revoked_at = at;
          row.revoked_by = revokedBy;
        }
        return rows.map((row) => row.id);
      },
      touch: async (id, at) => {
        const row = oauthGrants.find((g) => g.id === id);
        if (row) row.last_used_at = at;
      },
    },
    oauthCodes: {
      create: async (code) => {
        oauthCodes.push({ ...code, used_at: null, grant_id: null });
      },
      findByHash: async (codeHash) => {
        const row = oauthCodes.find((c) => c.code_hash === codeHash);
        if (!row) return null;
        const { code_hash: _hash, ...rest } = row;
        return { ...rest };
      },
      consume: async (codeHash, grantId, now) => {
        const row = oauthCodes.find(
          (c) => c.code_hash === codeHash && c.used_at === null && c.expires_at > now,
        );
        if (!row) return false;
        row.used_at = now;
        row.grant_id = grantId;
        return true;
      },
      deleteExpired: async (before) => {
        for (let i = oauthCodes.length - 1; i >= 0; i -= 1) {
          if (oauthCodes[i]!.expires_at < before) oauthCodes.splice(i, 1);
        }
      },
    },
    oauthTokens: {
      create: async (tokens) => {
        for (const token of tokens) {
          oauthTokens.push({ ...token, id: crypto.randomUUID(), superseded_at: null });
        }
      },
      findByHash: async (tokenHash) => {
        const row = oauthTokens.find((t) => t.token_hash === tokenHash);
        if (!row) return null;
        const { token_hash: _hash, ...rest } = row;
        return { ...rest };
      },
      supersede: async (id, at) => {
        const row = oauthTokens.find(
          (t) => t.id === id && t.kind === 'refresh' && t.superseded_at === null,
        );
        if (!row) return false;
        row.superseded_at = at;
        return true;
      },
      deleteByGrants: async (grantIds) => {
        for (let i = oauthTokens.length - 1; i >= 0; i -= 1) {
          if (grantIds.includes(oauthTokens[i]!.grant_id)) oauthTokens.splice(i, 1);
        }
      },
      deleteExpired: async (grantId, before) => {
        for (let i = oauthTokens.length - 1; i >= 0; i -= 1) {
          const token = oauthTokens[i]!;
          if (
            token.grant_id === grantId &&
            token.kind === 'access' &&
            token.expires_at !== null &&
            token.expires_at < before
          ) {
            oauthTokens.splice(i, 1);
          }
        }
      },
    },
    externalEvents: {
      insert: async (event) => {
        const existing = externalEvents.find(
          (e) =>
            e.organization_id === event.organization_id &&
            e.source_app === event.source_app &&
            e.external_id === event.external_id,
        );
        if (existing) return { event: listedExternalEvent(existing), duplicate: true };
        const row = {
          ...event,
          id: crypto.randomUUID(),
          received_at: new Date(clock.now()).toISOString(),
        };
        externalEvents.push(row);
        return { event: listedExternalEvent(row), duplicate: false };
      },
      listByOrganization: async (organizationId, query) =>
        page(
          externalEvents
            .filter((e) => e.organization_id === organizationId)
            .map(listedExternalEvent)
            .reverse(),
          query,
        ),
      latestReceivedAt: async (organizationId) =>
        externalEvents.filter((e) => e.organization_id === organizationId).at(-1)?.received_at ??
        null,
      listSince: async (organizationId, since) =>
        externalEvents
          .filter((e) => e.organization_id === organizationId && e.received_at >= since)
          .map(({ type, currency, amount_micros, attribution }) => ({
            type,
            currency,
            amount_micros,
            attribution,
          })),
    },
    profiles: {
      findById: async (id) => profiles.get(id) ?? null,
      findByEmail: async (email) => [...profiles.values()].find((p) => p.email === email) ?? null,
      list: async (query) => page([...profiles.values()], query),
      listByOrganization: async (organizationId, query) =>
        page(
          [...profiles.values()].filter((p) => p.organization_id === organizationId),
          query,
        ),
      countByOrganization: async (organizationId) =>
        [...profiles.values()].filter((p) => p.organization_id === organizationId).length,
      countOwners: async (organizationId) =>
        [...profiles.values()].filter(
          (p) => p.organization_id === organizationId && p.org_role === 'owner' && !p.disabled_at,
        ).length,
      listOwners: async (organizationId) =>
        [...profiles.values()].filter(
          (p) => p.organization_id === organizationId && p.org_role === 'owner' && !p.disabled_at,
        ),
      update: async (id, patch) => {
        const existing = profiles.get(id);
        if (!existing) throw new Error('profile not found');
        const updated = { ...existing, ...patch };
        profiles.set(id, updated);
        return updated;
      },
    },
    organizations: {
      findById: async (id) => {
        organizationReads.push(id);
        return organizations.get(id) ?? null;
      },
      list: async (query) => page([...organizations.values()], query),
      create: async (name) => {
        const organization: Organization = {
          id: newId(),
          name,
          created_at: '2026-04-01T00:00:00.000Z',
        };
        organizations.set(organization.id, organization);
        return organization;
      },
      rename: async (id, name) => {
        const existing = organizations.get(id);
        if (!existing) throw new Error('organization not found');
        const updated = { ...existing, name };
        organizations.set(id, updated);
        return updated;
      },
      delete: async (id) => {
        organizations.delete(id);
      },
    },
    auditLog: {
      insert: async (entry) => {
        auditEntries.push(entry);
      },
      list: async (query) => page(auditEntries.map(toEntry), query),
      listByOrganization: async (organizationId, query) =>
        page(
          auditEntries.map(toEntry).filter((entry) => entry.organization_id === organizationId),
          query,
        ),
    },
    campaigns: {
      listByOrganization: async (organizationId, query) =>
        page(
          [...campaigns.values()].filter((c) => c.organization_id === organizationId),
          query,
        ),
      findById: async (id) => campaigns.get(id) ?? null,
      deleteBySource: async (organizationId, source) => {
        for (const campaign of [...campaigns.values()]) {
          if (campaign.organization_id === organizationId && campaign.source === source) {
            campaigns.delete(campaign.id);
          }
        }
      },
      deleteStale: async (organizationId, source, syncedBefore) => {
        for (const campaign of [...campaigns.values()]) {
          if (
            campaign.organization_id === organizationId &&
            campaign.source === source &&
            campaign.synced_at < syncedBefore
          ) {
            campaigns.delete(campaign.id);
          }
        }
      },
      upsertMany: async (organizationId, rows, syncedAt) => {
        for (const row of rows) {
          const existing = [...campaigns.values()].find(
            (c) =>
              c.organization_id === organizationId &&
              c.source === row.source &&
              c.external_id === row.external_id,
          );
          const campaign: Campaign = {
            id: existing?.id ?? newId(),
            organization_id: organizationId,
            created_at: existing?.created_at ?? '2026-06-01T00:00:00.000Z',
            synced_at: syncedAt ?? '2026-06-02T00:00:00.000Z',
            ...row,
          };
          campaigns.set(campaign.id, campaign);
        }
        return rows.length;
      },
      update: async (id, patch) => {
        const existing = campaigns.get(id);
        if (!existing) throw new Error('campaign not found');
        const updated = { ...existing, ...patch };
        campaigns.set(id, updated);
        return updated;
      },
      listExternalIds: async (organizationId, source) =>
        [...campaigns.values()]
          .filter((c) => c.organization_id === organizationId && c.source === source)
          .map((c) => ({ id: c.id, external_id: c.external_id })),
    },
    approvals: {
      listByOrganization: async (organizationId, { state, ...query }) =>
        page(
          [...approvals.values()]
            .filter((a) => a.organization_id === organizationId)
            .filter(
              (a) => state === undefined || (state === 'pending') === (a.status === 'pending'),
            )
            .reverse(),
          query,
        ),
      findById: async (id) => approvals.get(id) ?? null,
      create: async (request) => {
        const created: ApprovalRequest = {
          ...request,
          id: newId(),
          status: 'pending',
          decided_by: null,
          decided_at: null,
          decision_note: null,
          created_at: '2026-06-03T00:00:00.000Z',
        };
        approvals.set(created.id, created);
        return created;
      },
      listMachineProposalsSince: async (from) =>
        [...approvals.values()]
          .filter(
            (a): a is ApprovalRequest & { source: 'ai' | 'rule' } =>
              a.source !== 'person' && a.created_at >= from,
          )
          .map((a) => ({ source: a.source, status: a.status })),
      pendingByOrganization: async () => {
        const byOrganization = new Map<string, { count: number; newest: string }>();
        for (const a of approvals.values()) {
          if (a.status !== 'pending') continue;
          const entry = byOrganization.get(a.organization_id);
          byOrganization.set(a.organization_id, {
            count: (entry?.count ?? 0) + 1,
            newest: entry && entry.newest > a.created_at ? entry.newest : a.created_at,
          });
        }
        return [...byOrganization].map(([organization_id, entry]) => ({
          organization_id,
          count: entry.count,
          newest_created_at: entry.newest,
        }));
      },
      decide: async (id, decision) => {
        const existing = approvals.get(id);
        if (!existing || existing.status !== 'pending') return null;
        const decided = { ...existing, ...decision, decided_at: '2026-06-04T00:00:00.000Z' };
        approvals.set(id, decided);
        return decided;
      },
      deleteByCampaigns: async (organizationId, campaignIds) => {
        let removed = 0;
        for (const request of [...approvals.values()]) {
          if (
            request.organization_id === organizationId &&
            request.campaign_id !== null &&
            campaignIds.includes(request.campaign_id)
          ) {
            approvals.delete(request.id);
            removed += 1;
          }
        }
        return removed;
      },
    },
    connections: {
      listByOrganization: async (organizationId) =>
        connections.filter((c) => c.organization_id === organizationId),
      listByProvider: async (provider) => connections.filter((c) => c.provider === provider),
      listByExternalAccount: async (provider, externalAccountId) =>
        connections.filter(
          (c) => c.provider === provider && c.external_account_id === externalAccountId,
        ),
      findByProvider: async (organizationId, provider) =>
        connections.find((c) => c.organization_id === organizationId && c.provider === provider) ??
        null,
      upsert: async (organizationId, { credentials_encrypted, ...row }) => {
        const index = connections.findIndex(
          (c) => c.organization_id === organizationId && c.provider === row.provider,
        );
        const connection: Connection = {
          id: index >= 0 ? connections[index]!.id : newId(),
          organization_id: organizationId,
          last_synced_at: index >= 0 ? connections[index]!.last_synced_at : null,
          connected_at: '2026-07-01T00:00:00.000Z',
          updated_at: '2026-07-01T00:00:00.000Z',
          ...row,
        };
        if (index >= 0) connections[index] = connection;
        else connections.push(connection);
        connectionCredentials.set(connection.id, credentials_encrypted);
        return connection;
      },
      setAccount: async (id, account) => {
        const index = connections.findIndex((c) => c.id === id);
        if (index < 0) throw new Error('connection not found');
        connections[index] = { ...connections[index]!, ...account };
        return connections[index]!;
      },
      getCredentials: async (id) => connectionCredentials.get(id) ?? null,
      delete: async (id) => {
        const index = connections.findIndex((c) => c.id === id);
        if (index >= 0) connections.splice(index, 1);
        connectionCredentials.delete(id);
        // As the database: copied Stripe data goes with its connection (on delete cascade).
        for (const rows of [stripeTransactions, stripeSubscriptions]) {
          for (const [key, row] of [...rows]) if (row.connection_id === id) rows.delete(key);
        }
      },
      setCredentials: async (id, credentialsEncrypted) => {
        connectionCredentials.set(id, credentialsEncrypted);
      },
      setStatus: async (id, status) => {
        const index = connections.findIndex((c) => c.id === id);
        if (index >= 0) connections[index] = { ...connections[index]!, status };
      },
      markSynced: async (id, syncedAt) => {
        const index = connections.findIndex((c) => c.id === id);
        if (index >= 0) {
          connections[index] = {
            ...connections[index]!,
            status: 'connected',
            last_synced_at: syncedAt,
          };
        }
      },
    },
    products: {
      listByOrganization: async (organizationId, query) =>
        page(
          [...products.values()]
            .filter((p) => p.organization_id === organizationId)
            .sort((a, b) => a.title.localeCompare(b.title)),
          query,
        ),
      listAll: async (organizationId) =>
        [...products.values()]
          .filter((p) => p.organization_id === organizationId)
          .sort((a, b) => a.title.localeCompare(b.title))
          .map((p) => ({ ...p, handle: (p as { handle?: string | null }).handle ?? null })),
      upsertMany: async (organizationId, rows, syncedAt) => {
        for (const row of rows) {
          const existing = [...products.values()].find(
            (p) =>
              p.organization_id === organizationId &&
              p.source === row.source &&
              p.external_id === row.external_id,
          );
          const product: Product = {
            id: existing?.id ?? newId(),
            organization_id: organizationId,
            created_at: existing?.created_at ?? syncedAt,
            synced_at: syncedAt,
            ...row,
          };
          products.set(product.id, product);
        }
      },
      deleteStale: async (organizationId, source, syncedBefore) => {
        for (const product of [...products.values()]) {
          if (
            product.organization_id === organizationId &&
            product.source === source &&
            product.synced_at < syncedBefore
          ) {
            products.delete(product.id);
          }
        }
        dropOrphanVariants();
      },
      deleteBySource: async (organizationId, source) => {
        for (const product of [...products.values()]) {
          if (product.organization_id === organizationId && product.source === source) {
            products.delete(product.id);
          }
        }
        dropOrphanVariants();
      },
      listExternalIds: async (organizationId, source) =>
        [...products.values()]
          .filter((p) => p.organization_id === organizationId && p.source === source)
          .map((p) => ({ id: p.id, external_id: p.external_id })),
      findDetails: async (organizationId, id) => {
        const p = products.get(id);
        if (!p || p.organization_id !== organizationId) return null;
        return {
          id: p.id,
          title: p.title,
          handle: p.handle ?? null,
          description: p.description ?? null,
          online_store_url: p.online_store_url ?? null,
        };
      },
      listCatalog: async (organizationId, source) =>
        [...products.values()]
          .filter((p) => p.organization_id === organizationId && p.source === source)
          .map((p) => ({
            id: p.id,
            external_id: p.external_id,
            title: p.title,
            handle: p.handle ?? null,
          })),
    },
    productVariants: {
      upsertMany: async (organizationId, rows, syncedAt) => {
        for (const row of rows) {
          productVariants.set(`${organizationId}|${row.external_id}`, {
            ...row,
            organization_id: organizationId,
            synced_at: syncedAt,
          });
        }
      },
      deleteStale: async (organizationId, syncedBefore) => {
        for (const [key, row] of [...productVariants]) {
          if (row.organization_id === organizationId && row.synced_at < syncedBefore) {
            productVariants.delete(key);
          }
        }
      },
      listByProducts: async (organizationId, productIds) =>
        [...productVariants.values()]
          .filter((v) => v.organization_id === organizationId && productIds.includes(v.product_id))
          .sort((a, b) => a.title.localeCompare(b.title))
          .map(({ organization_id: _org, synced_at: _at, ...variant }) => variant),
      listWithProducts: async (organizationId) =>
        [...productVariants.values()]
          .filter((v) => v.organization_id === organizationId)
          .map((v) => ({
            external_id: v.external_id,
            product_id: v.product_id,
            product_title: products.get(v.product_id)?.title ?? 'Untitled product',
            title: v.title,
            sku: v.sku,
            unit_cost_micros: v.unit_cost_micros,
            inventory_tracked: v.inventory_tracked,
            inventory_quantity: v.inventory_quantity,
          })),
    },
    orders: {
      oldestSyncedSince: async (organizationId, source, placedFrom) =>
        [...orders.values()]
          .filter(
            (o) =>
              o.organization_id === organizationId &&
              o.source === source &&
              o.placed_at >= placedFrom,
          )
          .map((o) => o.synced_at)
          .sort()
          .at(0) ?? null,
      latestSourceUpdate: async (organizationId, source) =>
        [...orders.values()]
          .filter((o) => o.organization_id === organizationId && o.source === source)
          .map((o) => o.source_updated_at)
          .sort()
          .at(-1) ?? null,
      upsertMany: async (organizationId, rows, syncedAt) => {
        for (const row of rows) {
          const key = `${organizationId}|${row.source}|${row.external_id}`;
          orders.set(key, {
            ...row,
            id: orders.get(key)?.id ?? newId(),
            organization_id: organizationId,
            synced_at: syncedAt,
          });
        }
      },
      deleteBySource: async (organizationId, source) => {
        for (const [key, row] of [...orders]) {
          if (row.organization_id === organizationId && row.source === source) orders.delete(key);
        }
      },
      deleteOne: async (organizationId, source, externalId) => {
        orders.delete(`${organizationId}|${source}|${externalId}`);
      },
      listPlacedSince: async (organizationId, source, placedFrom) =>
        [...orders.values()]
          .filter(
            (o) =>
              o.organization_id === organizationId &&
              o.source === source &&
              o.placed_at >= placedFrom,
          )
          .sort((a, b) => a.placed_at.localeCompare(b.placed_at))
          .map((o) => ({
            placed_at: o.placed_at,
            cancelled_at: o.cancelled_at,
            test: o.test,
            currency: o.currency,
            refunded_micros: o.refunded_micros,
            lines: o.lines.map((line) => ({
              variant_external_id: line.variant_external_id,
              quantity: line.quantity,
              current_quantity: line.current_quantity,
              discounted_total_micros: line.discounted_total_micros,
            })),
          })),
    },
    aiRuns: {
      insert: async ({ context: _context, ...run }) => {
        aiRuns.push({ ...run, created_at: new Date(clock.now()).toISOString() });
      },
      listSince: async (from) =>
        aiRuns
          .filter((run) => (run.created_at ?? '') >= from)
          .map((run): AiRunFacts => ({
            organization_id: run.organization_id,
            model: run.model,
            status: run.status,
            input_tokens: run.input_tokens,
            output_tokens: run.output_tokens,
            proposals_skipped: run.proposals_skipped,
            error: run.error,
            duration_ms: run.duration_ms ?? null,
          })),
      costSince: async (from) =>
        aiRuns
          .filter((run) => (run.created_at ?? '') >= from)
          .map((run) => ({
            organization_id: run.organization_id,
            provider: run.provider ?? null,
            model: run.model,
            feature: run.feature ?? null,
            status: run.status,
            failure: run.failure ?? null,
            input_tokens: run.input_tokens,
            output_tokens: run.output_tokens,
            estimated_cost_micros: run.estimated_cost_micros ?? null,
            duration_ms: run.duration_ms ?? null,
          })),
      countSucceededSince: async (organizationId, from, purposes) =>
        aiRuns.filter(
          (run) =>
            run.organization_id === organizationId &&
            run.status === 'succeeded' &&
            (run.created_at ?? '') >= from &&
            (purposes === null || purposes.includes(run.purpose)),
        ).length,
      listExchanges: async (organizationId, chatId, purposes, limit) =>
        [...aiRuns]
          .reverse()
          .filter(
            (candidate) =>
              candidate.organization_id === organizationId &&
              candidate.chat_id === chatId &&
              purposes.includes(candidate.purpose) &&
              candidate.status === 'succeeded',
          )
          .slice(0, limit)
          .map((run) => ({
            created_at: run.created_at ?? '',
            model: run.model,
            request: run.request ?? null,
            answer: run.summary,
            skipped: run.skipped,
            proposals_created: run.proposals_created,
          })),
      listChat: async (organizationId, purposes, since, limit, chatIds) =>
        [...aiRuns]
          .reverse()
          .filter(
            (candidate) =>
              candidate.organization_id === organizationId &&
              purposes.includes(candidate.purpose) &&
              candidate.status === 'succeeded' &&
              (!chatIds || chatIds.includes(candidate.chat_id ?? null)) &&
              (!since || (candidate.created_at ?? '') > since),
          )
          .slice(0, limit)
          .map((run) => ({
            created_at: run.created_at ?? '',
            request: run.request ?? null,
            answer: run.summary,
            chat_id: run.chat_id ?? null,
          })),
    },
    subscriptions: {
      findByOrganization: async (organizationId) => {
        subscriptionReads.push(organizationId);
        return subscriptions.get(organizationId) ?? null;
      },
      listAll: async () => [...subscriptions.values()],
      upsert: async (organizationId, row) => {
        const stored: Subscription = {
          ...row,
          organization_id: organizationId,
          updated_at: new Date(clock.now()).toISOString(),
        };
        subscriptions.set(organizationId, stored);
        return stored;
      },
      listOverrides: async (organizationId) =>
        entitlementOverrides.filter((o) => o.organization_id === organizationId),
      createOverride: async (override) => {
        const created: EntitlementOverride = {
          ...override,
          id: newId(),
          created_at: new Date(clock.now()).toISOString(),
        };
        entitlementOverrides.push(created);
        return created;
      },
      deleteOverride: async (organizationId, id) => {
        const index = entitlementOverrides.findIndex(
          (o) => o.id === id && o.organization_id === organizationId,
        );
        if (index < 0) return false;
        entitlementOverrides.splice(index, 1);
        return true;
      },
    },
    metaGrants: {
      save: async (grant, at) => {
        const index = metaGrants.findIndex((g) => g.connection_id === grant.connection_id);
        if (index >= 0) metaGrants.splice(index, 1);
        metaGrants.push({
          ...grant,
          last_error: null,
          last_error_code: null,
          last_error_at: null,
          granted_at: at,
          updated_at: at,
        });
      },
      find: async (organizationId) =>
        metaGrants.find((g) => g.organization_id === organizationId) ?? null,
      findByMetaUserId: async (metaUserId) =>
        metaGrants.filter((g) => g.meta_user_id === metaUserId),
      recordError: async (connectionId, failure) => {
        const row = metaGrants.find((g) => g.connection_id === connectionId);
        if (!row) return;
        Object.assign(row, {
          last_error: failure.message,
          last_error_code: failure.code,
          last_error_at: failure.at,
          updated_at: failure.at,
        });
      },
      clearError: async (connectionId, at) => {
        const row = metaGrants.find((g) => g.connection_id === connectionId);
        if (!row || row.last_error === null) return;
        Object.assign(row, {
          last_error: null,
          last_error_code: null,
          last_error_at: null,
          updated_at: at,
        });
      },
      deleteByConnection: async (connectionId) => {
        for (let i = metaGrants.length - 1; i >= 0; i -= 1) {
          if (metaGrants[i]!.connection_id === connectionId) metaGrants.splice(i, 1);
        }
      },
    },
    metaDataDeletions: {
      insert: async (request) => {
        metaDataDeletions.push({ ...request });
      },
      find: async (confirmationCode) =>
        metaDataDeletions.find((r) => r.confirmation_code === confirmationCode) ?? null,
    },
    stripe: {
      upsertTransactions: async (connection, rows, syncedAt) => {
        if (rows.length > 0) requireConnection(connection.id);
        for (const row of rows) {
          const key = `${connection.organization_id}|${row.transaction_id}`;
          stripeTransactions.set(key, {
            // A column left out of the write keeps what is stored.
            ...stripeTransactions.get(key),
            ...row,
            organization_id: connection.organization_id,
            connection_id: connection.id,
            synced_at: syncedAt,
          });
        }
      },
      latestTransactionAt: async (organizationId) =>
        [...stripeTransactions.values()]
          .filter((t) => t.organization_id === organizationId)
          .map((t) => t.occurred_at)
          .sort()
          .at(-1) ?? null,
      upsertSubscriptions: async (connection, rows, syncedAt) => {
        if (rows.length > 0) requireConnection(connection.id);
        for (const row of rows) {
          stripeSubscriptions.set(`${connection.organization_id}|${row.subscription_id}`, {
            ...row,
            organization_id: connection.organization_id,
            connection_id: connection.id,
            synced_at: syncedAt,
          });
        }
      },
      deleteStaleSubscriptions: async (organizationId, syncedBefore) => {
        for (const [key, row] of [...stripeSubscriptions]) {
          if (row.organization_id === organizationId && row.synced_at < syncedBefore) {
            stripeSubscriptions.delete(key);
          }
        }
      },
      countActiveSubscriptions: async (organizationId) =>
        [...stripeSubscriptions.values()].filter(
          (s) => s.organization_id === organizationId && s.status === 'active',
        ).length,
      // The stripe_revenue function (migration 20270107000001), in JavaScript.
      revenue: async (organizationId, from, to) => {
        const groups = new Map<string, NewStripeTransaction[]>();
        for (const t of stripeTransactions.values()) {
          if (t.organization_id !== organizationId || t.occurred_at < from || t.occurred_at >= to) {
            continue;
          }
          if (!STRIPE_REVENUE_CATEGORIES.includes(t.category)) continue;
          for (const day of ['', t.occurred_at.slice(0, 10)]) {
            const key = `${day}|${t.currency}`;
            groups.set(key, [...(groups.get(key) ?? []), t]);
          }
        }
        return [...groups.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, rows]): StripeRevenueRow => {
            const [day, currency] = key.split('|');
            const amount = (...categories: string[]) =>
              rows
                .filter((t) => categories.includes(t.category))
                .reduce((sum, t) => sum + t.amount_minor, 0);
            const charges = rows.filter((t) => t.category === 'charge');
            const gross = amount('charge', 'partial_capture_reversal');
            const refunds = 0 - amount('refund', 'refund_failure', 'charge_failure');
            const disputes = 0 - amount('dispute', 'dispute_reversal');
            const fees =
              rows.reduce((sum, t) => sum + t.fee_minor, 0) - amount('fee', 'network_cost', 'tax');
            return {
              day: day || null,
              currency: currency!,
              payments: charges.length,
              customers: new Set(charges.map((t) => t.customer_id).filter(Boolean)).size,
              gross_minor: gross,
              refunds_minor: refunds,
              disputes_minor: disputes,
              fees_minor: fees,
              net_minor: gross - refunds - disputes - fees,
              subscription_minor: charges
                .filter((t) => t.subscription_id)
                .reduce((sum, t) => sum + t.amount_minor, 0),
            };
          });
      },
    },
    tiktokAccounts: {
      saveGrant: async (grant, advertiserIds, at) => {
        const index = tiktokGrants.findIndex((g) => g.connection_id === grant.connection_id);
        if (index >= 0) tiktokGrants.splice(index, 1);
        tiktokGrants.push({
          ...grant,
          last_error: null,
          last_error_code: null,
          last_error_at: null,
          granted_at: at,
          updated_at: at,
        });
        for (let i = tiktokAdAccounts.length - 1; i >= 0; i -= 1) {
          const row = tiktokAdAccounts[i]!;
          if (
            row.connection_id === grant.connection_id &&
            !advertiserIds.includes(row.advertiser_id)
          ) {
            tiktokAdAccounts.splice(i, 1);
          }
        }
        for (const advertiserId of advertiserIds) {
          const row = tiktokAdAccounts.find(
            (a) => a.connection_id === grant.connection_id && a.advertiser_id === advertiserId,
          );
          const clean = {
            connected_by: grant.granted_by,
            status: 'connected' as const,
            last_error: null,
            last_error_code: null,
            last_error_at: null,
            updated_at: at,
          };
          if (row) Object.assign(row, clean);
          else {
            tiktokAdAccounts.push({
              id: newId(),
              connection_id: grant.connection_id,
              organization_id: grant.organization_id,
              advertiser_id: advertiserId,
              last_synced_at: null,
              created_at: at,
              ...clean,
            });
          }
        }
      },
      findGrant: async (organizationId) => {
        const row = tiktokGrants.find((g) => g.organization_id === organizationId);
        if (!row) return null;
        const { organization_id: _organization, ...grant } = row;
        return grant;
      },
      listAccounts: async (organizationId) =>
        tiktokAdAccounts
          .filter((a) => a.organization_id === organizationId)
          .sort((a, b) => a.advertiser_id.localeCompare(b.advertiser_id))
          .map(({ organization_id: _organization, ...account }) => account),
      markSynced: async (connectionId, advertiserId, at) => {
        const row = tiktokAdAccounts.find(
          (a) => a.connection_id === connectionId && a.advertiser_id === advertiserId,
        );
        if (!row) return;
        Object.assign(row, {
          status: 'connected',
          last_synced_at: at,
          last_error: null,
          last_error_code: null,
          last_error_at: null,
          updated_at: at,
        });
      },
      recordAccountError: async (connectionId, advertiserId, failure) => {
        const row = tiktokAdAccounts.find(
          (a) => a.connection_id === connectionId && a.advertiser_id === advertiserId,
        );
        if (!row) return;
        Object.assign(row, {
          status: 'error',
          last_error: failure.message,
          last_error_code: failure.code,
          last_error_at: failure.at,
          updated_at: failure.at,
        });
      },
      recordGrantError: async (connectionId, failure) => {
        const row = tiktokGrants.find((g) => g.connection_id === connectionId);
        if (!row) return;
        Object.assign(row, {
          last_error: failure.message,
          last_error_code: failure.code,
          last_error_at: failure.at,
          updated_at: failure.at,
        });
      },
      deleteByConnection: async (connectionId) => {
        for (const rows of [tiktokGrants, tiktokAdAccounts]) {
          for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (rows[i]!.connection_id === connectionId) rows.splice(i, 1);
          }
        }
      },
    },
    shopifyStores: {
      recordConnected: async ({ organization_id, shop, connected_by, at }) => {
        const row = shopifyStoreLog.find(
          (r) => r.organization_id === organization_id && r.shop === shop,
        );
        if (row) {
          row.last_connected_at = at;
          row.last_connected_by = connected_by;
          row.times_connected += 1;
          row.disconnected_at = null;
          return;
        }
        shopifyStoreLog.push({
          id: newId(),
          organization_id,
          shop,
          first_connected_at: at,
          last_connected_at: at,
          times_connected: 1,
          last_connected_by: connected_by,
          disconnected_at: null,
        });
      },
      recordDisconnected: async (organizationId, shop, at) => {
        for (const row of shopifyStoreLog) {
          if (row.organization_id === organizationId && row.shop === shop) {
            row.disconnected_at = at;
          }
        }
      },
      deleteByShop: async (shop, keepOrganizationId) => {
        for (let i = shopifyStoreLog.length - 1; i >= 0; i -= 1) {
          const row = shopifyStoreLog[i]!;
          if (row.shop === shop && row.organization_id !== keepOrganizationId) {
            shopifyStoreLog.splice(i, 1);
          }
        }
      },
      list: async (query) =>
        page(
          [...shopifyStoreLog].sort((a, b) =>
            b.last_connected_at.localeCompare(a.last_connected_at),
          ),
          query,
        ),
    },
    approvalEmails: {
      find: async (organizationId) => approvalEmails.get(organizationId) ?? null,
      setEnabled: async (organizationId, enabled) => {
        const stored = {
          enabled,
          last_sent_at: approvalEmails.get(organizationId)?.last_sent_at ?? null,
        };
        approvalEmails.set(organizationId, stored);
        return stored;
      },
      // No await between the check and the write: atomic, like the database's update.
      claim: async (organizationId, olderThan, at) => {
        const existing = approvalEmails.get(organizationId) ?? {
          enabled: true,
          last_sent_at: null,
        };
        if (!existing.enabled) return false;
        if (existing.last_sent_at !== null && existing.last_sent_at >= olderThan) return false;
        approvalEmails.set(organizationId, { ...existing, last_sent_at: at });
        return true;
      },
      restore: async (organizationId, lastSentAt) => {
        const existing = approvalEmails.get(organizationId);
        if (existing) approvalEmails.set(organizationId, { ...existing, last_sent_at: lastSentAt });
      },
    },
    autopilotRemoval: {
      find: async (organizationId) => autopilotRemoval.get(organizationId) ?? null,
      upsert: async (organizationId, settings) => {
        autopilotRemoval.set(organizationId, { ...settings });
        return { ...settings };
      },
    },
    autopilotWriting: {
      find: async (organizationId) => autopilotWriting.get(organizationId) ?? null,
      upsert: async (organizationId, settings) => {
        autopilotWriting.set(organizationId, { ...settings });
        return { ...settings };
      },
    },
    autopilotSettings: {
      find: async (organizationId) => autopilotSettings.get(organizationId) ?? null,
      upsert: async (organizationId, settings) => {
        const stored = { ...settings, updated_at: new Date(clock.now()).toISOString() };
        autopilotSettings.set(organizationId, stored);
        return stored;
      },
    },
    usage: {
      // No await between the check and the insert: atomic, like the database function.
      reserve: async (input) => {
        const nowIso = new Date(clock.now()).toISOString();
        for (const check of input.checks) {
          const used = usageEvents
            .filter(
              (e) =>
                e.organization_id === input.organization_id &&
                e.created_at >= input.period_start &&
                (e.status === 'counted' ||
                  (e.status === 'reserved' && (e.expires_at ?? '') > nowIso)) &&
                (check.features === null || check.features.includes(e.feature)),
            )
            .reduce((sum, e) => sum + e.units, 0);
          if (used + input.units > check.limit) {
            return { refused: check.key, used, limit: check.limit };
          }
        }
        const id = newId();
        usageEvents.push({
          id,
          organization_id: input.organization_id,
          feature: input.feature,
          units: input.units,
          status: 'reserved',
          expires_at: input.expires_at,
          created_at: nowIso,
        });
        return { id };
      },
      settle: async (id, status) => {
        const event = usageEvents.find((e) => e.id === id && e.status === 'reserved');
        if (event) event.status = status;
      },
      countedSince: async (organizationId, from) => {
        const totals: Partial<Record<UsageFeature, number>> = {};
        for (const e of usageEvents) {
          if (
            e.organization_id === organizationId &&
            e.status === 'counted' &&
            e.created_at >= from
          ) {
            totals[e.feature] = (totals[e.feature] ?? 0) + e.units;
          }
        }
        return totals;
      },
      summarySince: async (from) =>
        usageEvents
          .filter((e) => e.created_at >= from)
          .map((e) => ({ feature: e.feature, status: e.status, units: e.units })),
    },
    subscriptionChanges: {
      insert: async (change) => {
        subscriptionChanges.push({ ...change, created_at: new Date(clock.now()).toISOString() });
      },
      listSince: async (from) => subscriptionChanges.filter((c) => c.created_at >= from).reverse(),
    },
    limitEvents: {
      insert: async (event) => {
        limitEvents.push({ ...event, created_at: new Date(clock.now()).toISOString() });
      },
      insertOnce: async (event) => {
        const exists = limitEvents.some(
          (e) =>
            e.kind === event.kind &&
            e.organization_id === event.organization_id &&
            e.limit_key === event.limit_key &&
            e.period_start === event.period_start,
        );
        if (exists) return false;
        limitEvents.push({ ...event, created_at: new Date(clock.now()).toISOString() });
        return true;
      },
      listSince: async (from) => limitEvents.filter((e) => e.created_at >= from).reverse(),
    },
    jobs: {
      runBy: async (kind, organizationId, runAt) => {
        const job = jobs.find((j) => j.kind === kind && j.organization_id === organizationId);
        if (!job) {
          jobs.push({
            id: newId(),
            kind,
            organization_id: organizationId,
            run_at: runAt,
            attempts: 0,
            locked_by: null,
            locked_until: null,
            last_error: null,
          });
        } else if (job.run_at > runAt) job.run_at = runAt;
      },
      ensure: async (kind, organizationId, runAt, pullIfAfter) => {
        const existing = jobs.find((j) => j.kind === kind && j.organization_id === organizationId);
        if (existing) {
          if (
            pullIfAfter !== undefined &&
            existing.attempts === 0 &&
            existing.run_at > pullIfAfter &&
            existing.run_at > runAt
          ) {
            existing.run_at = runAt;
          }
          return;
        }
        jobs.push({
          id: newId(),
          kind,
          organization_id: organizationId,
          run_at: runAt,
          attempts: 0,
          locked_by: null,
          locked_until: null,
          last_error: null,
        });
      },
      // As claim_jobs: due, unlocked (or the lock has expired), oldest first.
      claim: async (workerId, limit, lockSeconds) => {
        const now = clock.now();
        const due = jobs
          .filter(
            (j) =>
              Date.parse(j.run_at) <= now &&
              (j.locked_until === null || Date.parse(j.locked_until) < now),
          )
          .sort((a, b) => a.run_at.localeCompare(b.run_at))
          .slice(0, limit);
        for (const job of due) {
          job.locked_by = workerId;
          job.locked_until = new Date(now + lockSeconds * 1000).toISOString();
          job.attempts += 1;
        }
        return due.map(({ locked_until: _locked, ...job }) => ({ ...job }));
      },
      release: async (id, workerId, { runAt, error, resetAttempts }) => {
        const job = jobs.find((j) => j.id === id && j.locked_by === workerId);
        if (!job) return false;
        Object.assign(job, {
          run_at: runAt,
          last_error: error,
          locked_by: null,
          locked_until: null,
          ...(resetAttempts ? { attempts: 0 } : {}),
        });
        return true;
      },
      delete: async (id) => {
        const index = jobs.findIndex((j) => j.id === id);
        if (index >= 0) jobs.splice(index, 1);
      },
    },
    aiContexts: {
      insert: async (context) => {
        if (!aiRuns.some((run) => run.id === context.ai_run_id)) {
          throw new Error('ai_contexts.ai_run_id must name a recorded run');
        }
        aiContexts.push({ ...context, created_at: new Date(clock.now()).toISOString() });
      },
      isOptedOut: async (organizationId) => aiContextOptOuts.has(organizationId),
      setOptedOut: async (organizationId, optedOut) => {
        if (optedOut) aiContextOptOuts.add(organizationId);
        else aiContextOptOuts.delete(organizationId);
      },
      deleteOld: async (before) => {
        const kept = aiContexts.filter((row) => row.created_at >= before);
        const removed = aiContexts.length - kept.length;
        aiContexts.splice(0, aiContexts.length, ...kept);
        return removed;
      },
    },
    aiChat: {
      listFolders: async (organizationId) =>
        aiChatFolders
          .filter((folder) => folder.organization_id === organizationId)
          .sort((a, b) => a.name.localeCompare(b.name)),
      findFolder: async (organizationId, id) =>
        aiChatFolders.find((f) => f.id === id && f.organization_id === organizationId) ?? null,
      createFolder: async (folder) => {
        const created = { ...folder, id: newId(), created_at: new Date(clock.now()).toISOString() };
        aiChatFolders.push(created);
        return created;
      },
      renameFolder: async (organizationId, id, name) => {
        const found = aiChatFolders.find(
          (f) => f.id === id && f.organization_id === organizationId,
        );
        return found ? Object.assign(found, { name }) : null;
      },
      deleteFolder: async (organizationId, id) => {
        const index = aiChatFolders.findIndex(
          (f) => f.id === id && f.organization_id === organizationId,
        );
        if (index < 0) return;
        aiChatFolders.splice(index, 1);
        for (const chat of aiChats) if (chat.folder_id === id) chat.folder_id = null;
      },
      listChats: async (organizationId, limit, folderId) =>
        aiChats
          .filter(
            (chat) =>
              chat.organization_id === organizationId &&
              (folderId === undefined || chat.folder_id === folderId),
          )
          .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
          .slice(0, limit),
      findChat: async (organizationId, id) =>
        aiChats.find((c) => c.id === id && c.organization_id === organizationId) ?? null,
      createChat: async (chat) => {
        const at = new Date(clock.now()).toISOString();
        const created = {
          ...chat,
          id: newId(),
          archived_at: null,
          last_message_at: at,
          created_at: at,
        };
        aiChats.push(created);
        return created;
      },
      updateChat: async (organizationId, id, change) => {
        const found = aiChats.find((c) => c.id === id && c.organization_id === organizationId);
        return found ? Object.assign(found, change) : null;
      },
      clearedAt: async (organizationId) => aiChatCleared.get(organizationId) ?? null,
      setClearedAt: async (organizationId, clearedAt) => {
        aiChatCleared.set(organizationId, clearedAt);
      },
      separateFolders: async (organizationId) => aiSeparateFolders.get(organizationId) ?? false,
      setSeparateFolders: async (organizationId, on) => {
        aiSeparateFolders.set(organizationId, on);
      },
      listSaved: async (organizationId, limit) =>
        [...aiSavedChats]
          .reverse()
          .filter((chat) => chat.organization_id === organizationId)
          .slice(0, limit),
      deleteSaved: async (organizationId) => {
        const kept = aiSavedChats.filter((chat) => chat.organization_id !== organizationId);
        const removed = aiSavedChats.length - kept.length;
        aiSavedChats.splice(0, aiSavedChats.length, ...kept);
        return removed;
      },
    },
    knowledgeEmbeddings: {
      hashes: async (model) =>
        new Map(
          knowledgeEmbeddings
            .filter((row) => row.model === model)
            .map((row) => [row.entry_id, row.content_hash]),
        ),
      upsert: async (rows) => {
        for (const row of rows) {
          const at = knowledgeEmbeddings.findIndex(
            (stored) => stored.model === row.model && stored.entry_id === row.entry_id,
          );
          if (at >= 0) knowledgeEmbeddings[at] = row;
          else knowledgeEmbeddings.push(row);
        }
      },
      match: async ({ model, embedding, entryIds, limit }) => {
        const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);
        return knowledgeEmbeddings
          .filter((row) => row.model === model && entryIds.includes(row.entry_id))
          .map((row) => ({
            entry_id: row.entry_id,
            similarity:
              dot(row.embedding, embedding) /
              Math.sqrt(dot(row.embedding, row.embedding) * dot(embedding, embedding)),
          }))
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, limit);
      },
    },
    syncRuns: {
      deleteOld: async (before) => {
        const latest = new Map<string, string>();
        for (const run of syncRuns) {
          const current = syncRuns.find((r) => r.id === latest.get(run.connection_id));
          if (!current || run.started_at > current.started_at)
            latest.set(run.connection_id, run.id);
        }
        const keep = new Set(latest.values());
        let removed = 0;
        for (let i = syncRuns.length - 1; i >= 0; i -= 1) {
          const run = syncRuns[i]!;
          if (run.started_at < before && run.status !== 'running' && !keep.has(run.id)) {
            syncRuns.splice(i, 1);
            removed += 1;
          }
        }
        return removed;
      },
      start: async (run) => {
        const id = newId();
        syncRuns.push({
          ...run,
          id,
          status: 'running',
          records: null,
          error: null,
          finished_at: null,
        });
        return id;
      },
      finish: async (id, result) => {
        const run = syncRuns.find((r) => r.id === id);
        if (run) Object.assign(run, result);
      },
      latestByConnections: async (connectionIds) =>
        connectionIds.flatMap((connectionId) => {
          const latest = syncRuns
            .filter((r) => r.connection_id === connectionId)
            .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
          if (!latest) return [];
          const { id: _id, organization_id: _org, ...run } = latest;
          return [run];
        }),
    },
    metricsDaily: {
      hasAny: async (organizationId) =>
        [...metricsDaily.values()].some((row) => row.organization_id === organizationId),
      replaceRange: async (organizationId, from, to, rows, syncedAt) => {
        for (const row of rows) {
          metricsDaily.set(`${row.campaign_id}|${row.date}`, {
            ...row,
            organization_id: organizationId,
            synced_at: syncedAt,
          });
        }
        for (const [key, row] of [...metricsDaily]) {
          if (
            row.organization_id === organizationId &&
            row.date >= from &&
            row.date <= to &&
            row.synced_at < syncedAt
          ) {
            metricsDaily.delete(key);
          }
        }
      },
      listSince: async (organizationId, from) =>
        [...metricsDaily.values()]
          .filter((row) => row.organization_id === organizationId && row.date >= from)
          .sort(
            (a, b) => a.date.localeCompare(b.date) || a.campaign_id.localeCompare(b.campaign_id),
          )
          .map(({ organization_id: _org, synced_at: _at, ...row }) => row),
    },
    productMetricsDaily: {
      hasAny: async (organizationId) =>
        [...productMetricsDaily.values()].some((row) => row.organization_id === organizationId),
      replaceRange: async (organizationId, from, to, rows, syncedAt) => {
        for (const row of rows) {
          productMetricsDaily.set(`${row.campaign_id}|${row.item_id}|${row.date}`, {
            ...row,
            organization_id: organizationId,
            synced_at: syncedAt,
          });
        }
        for (const [key, row] of [...productMetricsDaily]) {
          if (
            row.organization_id === organizationId &&
            row.date >= from &&
            row.date <= to &&
            row.synced_at < syncedAt
          ) {
            productMetricsDaily.delete(key);
          }
        }
      },
      listSince: async (organizationId, from) =>
        [...productMetricsDaily.values()]
          .filter((row) => row.organization_id === organizationId && row.date >= from)
          .sort((a, b) => a.date.localeCompare(b.date))
          .map(({ organization_id: _org, synced_at: _at, ...row }) => row),
    },
    campaignPlans: {
      create: async (plan) => {
        const stored: StoredCampaignPlan = {
          ...plan,
          id: `aaaaaaaa-0000-4000-8000-${String(campaignPlans.length + 1).padStart(12, '0')}`,
          status: 'draft',
          created_at: new Date(Date.UTC(2026, 10, 28, 0, campaignPlans.length)).toISOString(),
          edited_at: null,
          edited_by: null,
          approval_request_id: null,
          google_resource_name: null,
        };
        campaignPlans.push(stored);
        return stored;
      },
      findById: async (id) => campaignPlans.find((plan) => plan.id === id) ?? null,
      listByOrganization: async (organizationId, limit) =>
        campaignPlans
          .filter((plan) => plan.organization_id === organizationId && plan.status !== 'discarded')
          .reverse()
          .slice(0, limit),
      listAutopilotSince: async (organizationId, since) =>
        campaignPlans
          .filter(
            (plan) =>
              plan.organization_id === organizationId &&
              plan.created_by === null &&
              plan.created_at >= since,
          )
          .map((plan) => ({
            product_id: plan.product_id,
            status: plan.status,
            created_at: plan.created_at,
          })),
      discard: async (id) => {
        const plan = campaignPlans.find((p) => p.id === id);
        if (!plan || plan.status !== 'draft') return false;
        plan.status = 'discarded';
        return true;
      },
      setState: async (id, state, from) => {
        const plan = campaignPlans.find((p) => p.id === id);
        if (!plan || !from.includes(plan.status)) return null;
        Object.assign(plan, state);
        return plan;
      },
      saveEdit: async (id, edit) => {
        const plan = campaignPlans.find((p) => p.id === id);
        if (!plan || plan.status !== 'draft') return null;
        const stored = plan as StoredCampaignPlan & { original_plan?: unknown };
        stored.original_plan ??= edit.originalPlan;
        plan.plan = edit.plan;
        plan.checks = edit.checks;
        plan.edited_at = edit.editedAt;
        plan.edited_by = edit.editedBy;
        return plan;
      },
    },
    accountSignals: {
      saveAccountStatus: async (organizationId, _connectionId, status, syncedAt) => {
        signalStore.accountStatus.set(organizationId, { ...status, synced_at: syncedAt });
      },
      accountStatus: async (organizationId) =>
        signalStore.accountStatus.get(organizationId) ?? null,
      replaceCampaignStates: async (organizationId, rows) => {
        signalStore.campaignStates = [
          ...signalStore.campaignStates.filter((row) => row.organization_id !== organizationId),
          ...rows.map((row) => ({ ...row, organization_id: organizationId })),
        ];
      },
      replaceConversionActions: async (organizationId, _connectionId, rows, syncedAt) => {
        signalStore.conversionActions = [
          ...signalStore.conversionActions.filter((row) => row.organization_id !== organizationId),
          ...rows.map((row) => ({ ...row, organization_id: organizationId, synced_at: syncedAt })),
        ];
      },
      replaceRecommendations: async (organizationId, _connectionId, rows) => {
        signalStore.recommendations = [
          ...signalStore.recommendations.filter((row) => row.organization_id !== organizationId),
          ...rows.map((row) => ({ ...row, organization_id: organizationId })),
        ];
      },
      list: async (organizationId) => {
        const mine = <T extends { organization_id: string }>(rows: T[]) =>
          rows
            .filter((row) => row.organization_id === organizationId)
            .map(({ organization_id: _org, ...row }) => row);
        const actions = signalStore.conversionActions.filter(
          (row) => row.organization_id === organizationId,
        );
        return {
          campaignStates: mine(signalStore.campaignStates),
          conversionActions: actions.map(
            ({ organization_id: _org, synced_at: _at, ...row }) => row,
          ),
          recommendations: mine(signalStore.recommendations),
          conversionActionsSyncedAt:
            actions
              .map((row) => row.synced_at)
              .sort()
              .at(-1) ?? null,
        };
      },
    },
    keywordData: (() => {
      const strip = <T extends { organization_id: string; synced_at: string }>({
        organization_id: _org,
        synced_at: _at,
        ...row
      }: T) => row;
      const replaceDays = <T extends { date: string }>(
        list: Array<T & { organization_id: string; synced_at: string }>,
        key: (row: T) => string,
        organizationId: string,
        range: { from: string; to: string; keepFrom: string },
        rows: T[],
        syncedAt: string,
      ) => {
        for (const row of rows) {
          const at = list.findIndex(
            (existing) => existing.organization_id === organizationId && key(existing) === key(row),
          );
          const stored = { ...row, organization_id: organizationId, synced_at: syncedAt };
          if (at >= 0) list[at] = stored;
          else list.push(stored);
        }
        for (let i = list.length - 1; i >= 0; i -= 1) {
          const row = list[i]!;
          if (row.organization_id !== organizationId) continue;
          const stale = row.date >= range.from && row.date <= range.to && row.synced_at < syncedAt;
          if (stale || row.date < range.keepFrom) list.splice(i, 1);
        }
      };
      const repo: KeywordDataRepository = {
        replaceSnapshot: async (organizationId, { adGroups, keywords }, syncedAt) => {
          keywordStore.adGroups = [
            ...keywordStore.adGroups.filter((row) => row.organization_id !== organizationId),
            ...adGroups.map((row) => ({
              ...row,
              organization_id: organizationId,
              synced_at: syncedAt,
            })),
          ];
          keywordStore.keywords = [
            ...keywordStore.keywords.filter((row) => row.organization_id !== organizationId),
            ...keywords.map((row) => ({
              ...row,
              organization_id: organizationId,
              synced_at: syncedAt,
            })),
          ];
        },
        snapshot: async (organizationId) => {
          const keywords = keywordStore.keywords.filter(
            (row) => row.organization_id === organizationId,
          );
          return {
            adGroups: keywordStore.adGroups
              .filter((row) => row.organization_id === organizationId)
              .map(strip),
            keywords: keywords.map(strip),
            syncedAt:
              keywords
                .map((row) => row.synced_at)
                .sort()
                .at(-1) ?? null,
          };
        },
        hasKeywordDays: async (organizationId) =>
          keywordStore.keywordDays.some((row) => row.organization_id === organizationId),
        replaceKeywordDays: async (organizationId, range, rows, syncedAt) =>
          replaceDays(
            keywordStore.keywordDays,
            (row) =>
              `${row.campaign_id}|${row.ad_group_external_id}|${row.criterion_id}|${row.date}`,
            organizationId,
            range,
            rows,
            syncedAt,
          ),
        listKeywordDaysSince: async (organizationId, from) =>
          keywordStore.keywordDays
            .filter((row) => row.organization_id === organizationId && row.date >= from)
            .map(strip),
        hasSearchTermDays: async (organizationId) =>
          keywordStore.searchTermDays.some((row) => row.organization_id === organizationId),
        replaceSearchTermDays: async (organizationId, range, rows, syncedAt) =>
          replaceDays(
            keywordStore.searchTermDays,
            (row) =>
              `${row.campaign_id}|${row.ad_group_external_id}|${row.search_term}|${row.date}`,
            organizationId,
            range,
            rows,
            syncedAt,
          ),
        listSearchTermDaysSince: async (organizationId, from) =>
          keywordStore.searchTermDays
            .filter((row) => row.organization_id === organizationId && row.date >= from)
            .map(strip),
      };
      return repo;
    })(),
    campaignLandingPages: {
      replaceAll: async (organizationId, rows) => {
        for (let i = landingPages.length - 1; i >= 0; i -= 1) {
          if (landingPages[i]!.organization_id === organizationId) landingPages.splice(i, 1);
        }
        landingPages.push(...rows.map((row) => ({ ...row, organization_id: organizationId })));
      },
      listByOrganization: async (organizationId) =>
        landingPages
          .filter((row) => row.organization_id === organizationId && campaigns.has(row.campaign_id))
          .map(({ organization_id: _org, ...row }) => row),
    },
    landingPages: {
      createMany: async (rows) =>
        rows.map((row, index) => {
          const stored = {
            ...row,
            id: newId(),
            status: 'draft' as StoredLandingPage['status'],
            created_at: new Date(clock.now() + index).toISOString(),
            discarded_at: null,
          };
          landingPageDrafts.push(stored);
          const { discarded_at: _at, ...page } = stored;
          return page;
        }),
      listByOrganization: async (organizationId, limit) =>
        landingPageDrafts
          .filter((p) => p.organization_id === organizationId && p.status === 'draft')
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit)
          .map(({ discarded_at: _at, ...page }) => page),
      findById: async (id) => {
        const found = landingPageDrafts.find((p) => p.id === id);
        if (!found) return null;
        const { discarded_at: _at, ...page } = found;
        return page;
      },
      discard: async (id, discardedAt) => {
        const found = landingPageDrafts.find((p) => p.id === id && p.status === 'draft');
        if (!found) return null;
        Object.assign(found, { status: 'discarded', discarded_at: discardedAt });
        const { discarded_at: _at, ...page } = found;
        return page;
      },
    },
    adDrafts: {
      createMany: async (rows) =>
        rows.map((row, index) => {
          const stored = {
            ...row,
            id: newId(),
            status: 'draft' as StoredAdDraft['status'],
            approval_request_id: null,
            google_resource_name: null,
            // Later drafts of one call sort after earlier ones, as the database's clock would.
            created_at: new Date(clock.now() + index).toISOString(),
            discarded_at: null,
          };
          adDrafts.push(stored);
          const { discarded_at: _at, ...draft } = stored;
          return draft;
        }),
      listAutopilotSince: async (organizationId, since) =>
        adDrafts
          .filter(
            (d) =>
              d.organization_id === organizationId &&
              d.created_by === null &&
              d.created_at >= since,
          )
          .map((d) => ({ campaign_id: d.campaign_id, created_at: d.created_at })),
      listByOrganization: async (organizationId, { campaignId, limit }) =>
        adDrafts
          .filter(
            (d) =>
              d.organization_id === organizationId &&
              d.status !== 'discarded' &&
              (!campaignId || d.campaign_id === campaignId),
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit)
          .map(({ discarded_at: _at, ...draft }) => draft),
      findById: async (id) => {
        const found = adDrafts.find((d) => d.id === id);
        if (!found) return null;
        const { discarded_at: _at, ...draft } = found;
        return draft;
      },
      discard: async (id, discardedAt) => {
        const found = adDrafts.find((d) => d.id === id && d.status === 'draft');
        if (!found) return null;
        Object.assign(found, { status: 'discarded', discarded_at: discardedAt });
        const { discarded_at: _at, ...draft } = found;
        return draft;
      },
      setState: async (id, change, from) => {
        const found = adDrafts.find((d) => d.id === id && from.includes(d.status));
        if (!found) return null;
        Object.assign(found, change);
        const { discarded_at: _at, ...draft } = found;
        return draft;
      },
      recentConcepts: async (campaignId, limit) =>
        adDrafts
          .filter((d) => d.campaign_id === campaignId)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit)
          .map((d) => d.concept),
    },
    productMappings: {
      replaceAll: async (organizationId, links) => {
        for (let i = productMappings.length - 1; i >= 0; i -= 1) {
          if (productMappings[i]!.organization_id === organizationId) productMappings.splice(i, 1);
        }
        productMappings.push(
          ...links.map((link) => ({ ...link, organization_id: organizationId })),
        );
      },
      listByOrganization: async (organizationId) => {
        dropOrphanLinks();
        return productMappings
          .filter((link) => link.organization_id === organizationId)
          .sort((a, b) => a.confidence.localeCompare(b.confidence))
          .map(({ organization_id: _org, ...link }) => link);
      },
    },
    changeActions: {
      // As the database: one attempt per request may be running; a stale one is abandoned.
      begin: async (action, staleBefore) => {
        for (const running of changeActions) {
          if (
            running.approval_request_id === action.approval_request_id &&
            running.status === 'executing' &&
            running.started_at < staleBefore
          ) {
            Object.assign(running, { status: 'abandoned', finished_at: action.started_at });
          }
        }
        if (
          changeActions.some(
            (a) => a.approval_request_id === action.approval_request_id && a.status === 'executing',
          )
        ) {
          return null;
        }
        const id = newId();
        changeActions.push({ ...action, id, status: 'executing' });
        return id;
      },
      finish: async (id, result) => {
        const action = changeActions.find((a) => a.id === id && a.status === 'executing');
        if (action) Object.assign(action, result);
      },
      listByRequests: async (organizationId, approvalRequestIds) =>
        changeActions
          .filter(
            (a) =>
              a.organization_id === organizationId &&
              approvalRequestIds.includes(a.approval_request_id),
          )
          .sort((a, b) => b.started_at.localeCompare(a.started_at))
          .map((a) => ({
            approval_request_id: a.approval_request_id,
            status: a.status as 'executing' | 'succeeded' | 'failed' | 'abandoned',
            already_applied: a.already_applied ?? null,
            verified: a.verified ?? false,
            error: a.error ?? null,
            executed_by: a.executed_by,
            started_at: a.started_at,
            finished_at: a.finished_at ?? null,
          })),
      hasRunning: async (approvalRequestId, staleBefore) =>
        changeActions.some(
          (a) =>
            a.approval_request_id === approvalRequestId &&
            a.status === 'executing' &&
            a.started_at >= staleBefore,
        ),
    },
    businessProfiles: {
      findByOrganization: async (organizationId) => businessProfiles.get(organizationId) ?? null,
      upsert: async (organizationId, profile, updatedBy) => {
        const before = businessProfiles.get(organizationId);
        const saved: BusinessProfile = {
          organization_id: organizationId,
          website_text: before?.website_text ?? null,
          website_read_at: before?.website_read_at ?? null,
          ...profile,
          updated_by: updatedBy,
          updated_at: '2026-05-01T00:00:00.000Z',
        };
        businessProfiles.set(organizationId, saved);
        return saved;
      },
      saveWebsiteText: async (organizationId, text, readAt) => {
        const saved = {
          ...businessProfiles.get(organizationId)!,
          website_text: text,
          website_read_at: readAt,
        };
        businessProfiles.set(organizationId, saved);
        return saved;
      },
    },
    budgets: {
      findByOrganization: async (organizationId) => budgets.get(organizationId) ?? null,
      upsert: async (organizationId, settings, updatedBy) => {
        const saved: BudgetSettings = {
          organization_id: organizationId,
          ...settings,
          updated_by: updatedBy,
          updated_at: '2026-05-01T00:00:00.000Z',
        };
        budgets.set(organizationId, saved);
        return saved;
      },
    },
    avatarFiles: {
      upload: async (path, bytes, contentType) => {
        if (avatarFileBehaviour.failUpload) throw new Error('storage is down');
        if (avatarFiles.has(path)) throw new Error(`avatars: ${path} already exists`);
        avatarFiles.set(path, { contentType, size: bytes.byteLength });
      },
      remove: async (path) => {
        avatarFiles.delete(path);
      },
    },
    authAdmin: {
      setBanned: async (userId, banned) => {
        banCalls.push({ userId, banned });
      },
      inviteUser: async (input) => {
        if (inviteBehaviour.rateLimited) throw new InviteEmailRateLimitedError();
        if (inviteBehaviour.rejected) throw new InviteEmailRejectedError(inviteBehaviour.rejected);
        if ([...profiles.values()].some((p) => p.email === input.email)) {
          throw new EmailAlreadyRegisteredError();
        }
        inviteCalls.push(input);
        // Mirrors the sign-up trigger: a customer profile with no organization.
        const created = profile({
          id: newId(),
          email: input.email,
          full_name: input.fullName ?? null,
        });
        profiles.set(created.id, created);
        return created.id;
      },
      deleteUser: async (userId) => {
        deletedUsers.push(userId);
        // Mirrors the foreign key: the profile goes with the auth user.
        profiles.delete(userId);
      },
    },
  };

  return {
    repos,
    avatarFiles,
    avatarFileBehaviour,
    profiles,
    organizations,
    auditEntries,
    budgets,
    businessProfiles,
    campaigns,
    approvals,
    connections,
    connectionCredentials,
    products,
    aiRuns,
    aiContexts,
    aiContextOptOuts,
    aiSavedChats,
    knowledgeEmbeddings,
    aiChatCleared,
    subscriptions,
    entitlementOverrides,
    usageEvents,
    subscriptionChanges,
    limitEvents,
    autopilotSettings,
    autopilotWriting,
    autopilotRemoval,
    approvalEmails,
    oauthGrants,
    oauthCodes,
    oauthTokens,
    externalEvents,
    shopifyStoreLog,
    tiktokGrants,
    tiktokAdAccounts,
    metaGrants,
    metaDataDeletions,
    stripeTransactions,
    stripeSubscriptions,
    subscriptionReads,
    jobs,
    clock,
    syncRuns,
    metricsDaily,
    changeActions,
    productVariants,
    orders,
    productMetricsDaily,
    keywordStore,
    signalStore,
    campaignPlans,
    landingPages,
    productMappings,
    adDrafts,
    landingPageDrafts,
    banCalls,
    deletedUsers,
    inviteCalls,
    inviteBehaviour,
    organizationReads,
  };
}

type TokenOptions = {
  issuer?: string;
  audience?: string;
  expiresIn?: string;
  /** Sign with a key the API does not trust. */
  untrustedKey?: boolean;
};

/**
 * Builds the real app with real token verification against a locally generated key pair,
 * and in-memory repositories.
 */
export async function createTestContext(
  options: {
    rateLimit?: { limit: number };
    profileCacheMs?: number;
    entitlementCacheMs?: number;
    now?: () => number;
    googleAds?: AppDeps['googleAds'];
    shopify?: AppDeps['shopify'];
    tiktok?: AppDeps['tiktok'];
    meta?: AppDeps['meta'];
    stripe?: AppDeps['stripe'];
    email?: AppDeps['email'];
    ai?: AppDeps['ai'];
    aiPrices?: AppDeps['aiPrices'];
    aiContextRecording?: boolean;
    sandboxes?: AppDeps['sandboxes'];
    /** Requests one Zapier connection may make a minute (the app's default when absent). */
    zapierRateLimitPerMinute?: number;
    /** The OAuth client Zapier connects as; absent, OAuth is not set up. */
    zapierOAuth?: AppDeps['zapierOAuth'];
    /** A logger to read the log lines from; silent when absent. */
    logger?: AppDeps['logger'];
  } = {},
) {
  const trusted = await generateKeyPair('ES256');
  const untrusted = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(trusted.publicKey)), kid: 'test-key', alg: 'ES256' };

  const fakes = createFakeRepos();
  const app = createApp({
    env: { NODE_ENV: 'test', CORS_ORIGIN: ['http://localhost:5173'] },
    logger: options.logger ?? pino({ level: 'silent' }),
    repos: fakes.repos,
    verifyToken: createTokenVerifier({ issuer: ISSUER, keys: createLocalJWKSet({ keys: [jwk] }) }),
    rateLimit: options.rateLimit,
    zapierRateLimitPerMinute: options.zapierRateLimitPerMinute,
    zapierOAuth: options.zapierOAuth,
    profileCacheMs: options.profileCacheMs,
    entitlementCacheMs: options.entitlementCacheMs,
    now: options.now,
    googleAds: options.googleAds,
    shopify: options.shopify,
    tiktok: options.tiktok,
    meta: options.meta,
    stripe: options.stripe,
    email: options.email,
    ai: options.ai,
    aiPrices: options.aiPrices,
    aiContextRecording: options.aiContextRecording,
    sandboxes: options.sandboxes,
  });

  async function tokenFor(userId: string, token: TokenOptions = {}): Promise<string> {
    return new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
      .setSubject(userId)
      .setIssuer(token.issuer ?? ISSUER)
      .setAudience(token.audience ?? 'authenticated')
      .setIssuedAt()
      .setExpirationTime(token.expiresIn ?? '1h')
      .sign(token.untrustedKey ? untrusted.privateKey : trusted.privateKey);
  }

  const bearer = async (userId: string, token?: TokenOptions) =>
    `Bearer ${await tokenFor(userId, token)}`;

  return { app, tokenFor, bearer, ...fakes };
}

/**
 * A provider's callback stores nothing: it hands the web app a ticket. This does what the
 * web app then does, signed in as `userId`: sends the ticket to the finish route. It answers
 * the callback's own status and the Connections address with the outcome, so a test reads
 * the whole round trip at once. A callback that redirected without a ticket is passed on.
 */
export async function followConnectCallback(
  ctx: { app: Express; bearer: (userId: string) => Promise<string> },
  userId: string,
  res: { status: number; headers: Record<string, string> },
): Promise<{ status: number; headers: Record<string, string>; ticket: string | null }> {
  const location = res.headers.location ?? '';
  const ticket = location ? new URL(location).searchParams.get('finish') : null;
  if (!ticket) return { status: res.status, headers: { ...res.headers, location }, ticket: null };
  const finished = await request(ctx.app)
    .post('/api/v1/org/connections/finish')
    .set('Authorization', await ctx.bearer(userId))
    .send({ ticket });
  const page = location.split('?')[0];
  const body = finished.body as { provider?: string; outcome?: string };
  return {
    status: res.status,
    headers: {
      ...res.headers,
      location:
        finished.status === 200
          ? `${page}?${body.provider}=${body.outcome}`
          : `${page}?finish_refused=${finished.status}`,
    },
    ticket,
  };
}
