import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import pino from 'pino';
import type { AuditLogEntry, NewAuditLogEntry, Organization, Profile } from '@adnest/shared';
import { createApp } from '../app';
import { createTokenVerifier } from '../lib/tokenVerifier';
import type { Repositories } from '../repositories/types';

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
});
export const CUSTOMER_B = profile({
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  email: 'b@example.com',
  organization_id: ORG_B.id,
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
    },
    auditLog: {
      insert: async (entry) => {
        auditEntries.push(entry);
      },
      list: async (query) =>
        page(
          auditEntries.map((entry, index): AuditLogEntry => ({
            ...entry,
            id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
            created_at: '2026-03-01T00:00:00.000Z',
          })),
          query,
        ),
    },
    authAdmin: {
      setBanned: async (userId, banned) => {
        banCalls.push({ userId, banned });
      },
    },
  };

  return { repos, profiles, auditEntries, banCalls, organizationReads };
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
