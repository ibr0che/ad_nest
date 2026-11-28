import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import pino from 'pino';
import type {
  AuditLogEntry,
  ApprovalRequest,
  BudgetSettings,
  Campaign,
  Connection,
  Product,
  NewAuditLogEntry,
  Organization,
  Profile,
} from '@adnest/shared';
import { createApp, type AppDeps } from '../app';
import { createTokenVerifier } from '../lib/tokenVerifier';
import {
  EmailAlreadyRegisteredError,
  InviteEmailRateLimitedError,
  InviteEmailRejectedError,
  type NewAiRun,
  type Repositories,
} from '../repositories/types';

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
  const campaigns = new Map<string, Campaign>();
  const approvals = new Map<string, ApprovalRequest>();
  const connections: Connection[] = [];
  /** Stored (encrypted) credentials by connection id. */
  const connectionCredentials = new Map<string, string>();
  const products = new Map<string, Product>();
  const aiRuns: NewAiRun[] = [];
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
  /** Every organization id the API asked the database for. */
  const organizationReads: string[] = [];

  const page = <T>(items: T[], { limit, offset }: { limit: number; offset: number }) => ({
    data: items.slice(offset, offset + limit),
    total: items.length,
  });

  const repos: Repositories = {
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
      decide: async (id, decision) => {
        const existing = approvals.get(id);
        if (!existing || existing.status !== 'pending') return null;
        const decided = { ...existing, ...decision, decided_at: '2026-06-04T00:00:00.000Z' };
        approvals.set(id, decided);
        return decided;
      },
    },
    connections: {
      listByOrganization: async (organizationId) =>
        connections.filter((c) => c.organization_id === organizationId),
      listByProvider: async (provider) => connections.filter((c) => c.provider === provider),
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
      },
      deleteBySource: async (organizationId, source) => {
        for (const product of [...products.values()]) {
          if (product.organization_id === organizationId && product.source === source) {
            products.delete(product.id);
          }
        }
      },
    },
    aiRuns: {
      insert: async (run) => {
        aiRuns.push(run);
      },
      listRequests: async (organizationId, purpose, limit) =>
        [...aiRuns]
          .reverse()
          .filter(
            (candidate) =>
              candidate.organization_id === organizationId &&
              candidate.purpose === purpose &&
              candidate.status === 'succeeded' &&
              candidate.request !== undefined,
          )
          .slice(0, limit)
          .map((run) => ({
            created_at: '2026-06-20T12:00:00.000Z',
            model: run.model,
            request: run.request!,
            answer: run.summary,
            skipped: run.skipped,
            proposals_created: run.proposals_created,
          })),
      findLatestReview: async (organizationId, purpose) => {
        const run = [...aiRuns]
          .reverse()
          .find(
            (candidate) =>
              candidate.organization_id === organizationId &&
              candidate.purpose === purpose &&
              candidate.status === 'succeeded',
          );
        return run
          ? {
              created_at: '2026-06-20T12:00:00.000Z',
              model: run.model,
              summary: run.summary,
              skipped: run.skipped,
              proposals_created: run.proposals_created,
            }
          : null;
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
    },
  };

  return {
    repos,
    profiles,
    organizations,
    auditEntries,
    budgets,
    campaigns,
    approvals,
    connections,
    connectionCredentials,
    products,
    aiRuns,
    banCalls,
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
    now?: () => number;
    googleAds?: AppDeps['googleAds'];
    shopify?: AppDeps['shopify'];
    ai?: AppDeps['ai'];
  } = {},
) {
  const trusted = await generateKeyPair('ES256');
  const untrusted = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(trusted.publicKey)), kid: 'test-key', alg: 'ES256' };

  const fakes = createFakeRepos();
  const app = createApp({
    env: { NODE_ENV: 'test', CORS_ORIGIN: ['http://localhost:5173'] },
    logger: pino({ level: 'silent' }),
    repos: fakes.repos,
    verifyToken: createTokenVerifier({ issuer: ISSUER, keys: createLocalJWKSet({ keys: [jwk] }) }),
    rateLimit: options.rateLimit,
    profileCacheMs: options.profileCacheMs,
    now: options.now,
    googleAds: options.googleAds,
    shopify: options.shopify,
    ai: options.ai,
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
