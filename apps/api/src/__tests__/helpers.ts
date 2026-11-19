import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import pino from 'pino';
import type {
  AuditLogEntry,
  BudgetSettings,
  NewAuditLogEntry,
  Organization,
  Profile,
} from '@adnest/shared';
import { createApp } from '../app';
import { createTokenVerifier } from '../lib/tokenVerifier';
import {
  EmailAlreadyRegisteredError,
  InviteEmailRateLimitedError,
  InviteEmailRejectedError,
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
export async function createTestContext(options: { rateLimit?: { limit: number } } = {}) {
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
