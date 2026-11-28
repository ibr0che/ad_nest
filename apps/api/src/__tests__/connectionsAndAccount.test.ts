import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '@adnest/shared';
import { EnvValidationError, parseEnv } from '../config/env';
import { createSecretBox, decodeEncryptionKey } from '../lib/secretBox';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  ORPHAN_CUSTOMER,
  createTestContext,
} from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

beforeEach(async () => {
  ctx = await createTestContext();
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const call = async (
  method: 'get' | 'patch' | 'delete',
  userId: string,
  path: string,
  body?: object,
) => {
  const req = request(ctx.app)
    [method](`/api/v1${path}`)
    .set(await as(userId));
  return body ? req.send(body) : req;
};

describe('secretBox', () => {
  const key = randomBytes(32).toString('base64');

  it('round-trips a secret, and never stores it readable', () => {
    const box = createSecretBox(key);
    const secret = JSON.stringify({ refresh_token: 'abc-123', expires: 1 });
    const stored = box.encrypt(secret);

    expect(stored.startsWith('v1.')).toBe(true);
    expect(stored).not.toContain('abc-123');
    expect(box.decrypt(stored)).toBe(secret);
    // A fresh random IV each time: the same secret never encrypts to the same value.
    expect(box.encrypt(secret)).not.toBe(stored);
  });

  it('refuses a value that was altered, truncated, or encrypted with another key', () => {
    const box = createSecretBox(key);
    const stored = box.encrypt('top secret');
    const [version, iv, tag, ciphertext] = stored.split('.');
    const flipped = ciphertext!.startsWith('A')
      ? `B${ciphertext!.slice(1)}`
      : `A${ciphertext!.slice(1)}`;

    expect(() => box.decrypt([version, iv, tag, flipped].join('.'))).toThrow();
    expect(() => box.decrypt([version, iv, tag].join('.'))).toThrow();
    expect(() => box.decrypt('plain text')).toThrow();
    expect(() => createSecretBox(randomBytes(32).toString('base64')).decrypt(stored)).toThrow();
  });

  it('only accepts a 32-byte base64 key', () => {
    expect(decodeEncryptionKey(key)).toHaveLength(32);
    expect(decodeEncryptionKey(randomBytes(16).toString('base64'))).toBeNull();
    expect(decodeEncryptionKey('not base64 at all!')).toBeNull();
    expect(() => createSecretBox('short')).toThrow();
  });
});

describe('CONNECTIONS_ENCRYPTION_KEY', () => {
  const base = {
    SUPABASE_URL: 'https://abc.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    CORS_ORIGIN: 'http://localhost:5173',
  };

  it('is optional, and an empty value counts as not set', () => {
    expect(parseEnv(base).CONNECTIONS_ENCRYPTION_KEY).toBeUndefined();
    expect(
      parseEnv({ ...base, CONNECTIONS_ENCRYPTION_KEY: '' }).CONNECTIONS_ENCRYPTION_KEY,
    ).toBeUndefined();
  });

  it('accepts a valid key and names the variable when it is not one', () => {
    const key = randomBytes(32).toString('base64');
    expect(parseEnv({ ...base, CONNECTIONS_ENCRYPTION_KEY: key }).CONNECTIONS_ENCRYPTION_KEY).toBe(
      key,
    );
    try {
      parseEnv({ ...base, CONNECTIONS_ENCRYPTION_KEY: 'too-short' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as EnvValidationError).problems).toEqual([
        'CONNECTIONS_ENCRYPTION_KEY must be 32 random bytes, base64-encoded',
      ]);
    }
  });
});

describe('GET /org/connections', () => {
  const connection = (organizationId: string, provider: Connection['provider']): Connection => ({
    id: `77777777-7777-4777-8777-${organizationId.slice(0, 12)}`,
    organization_id: organizationId,
    provider,
    status: 'connected',
    external_account_id: '123-456-7890',
    account_name: 'Main account',
    pending_account_ids: ['1234567890'],
    connected_by: CUSTOMER_A.id,
    account_options: [],
    login_account_id: null,
    last_synced_at: null,
    connected_at: '2026-07-01T00:00:00.000Z',
    updated_at: '2026-07-01T00:00:00.000Z',
  });

  it('is empty until something is connected', async () => {
    const res = await call('get', MEMBER_A.id, '/org/connections');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], total: 0, connectable: [], latest_runs: [] });
  });

  it('shows each connection’s latest sync, for the caller’s organization only', async () => {
    const own = connection(ORG_A.id, 'google_ads');
    const other = connection(ORG_B.id, 'google_ads');
    ctx.connections.push(own, other);
    const run = (connectionId: string, organizationId: string, startedAt: string) => ({
      connection_id: connectionId,
      organization_id: organizationId,
      provider: 'google_ads' as const,
      automatic: true,
      started_at: startedAt,
    });
    await ctx.repos.syncRuns.start(run(own.id, ORG_A.id, '2026-11-20T10:00:00.000Z'));
    const latest = await ctx.repos.syncRuns.start(
      run(own.id, ORG_A.id, '2026-11-21T10:00:00.000Z'),
    );
    await ctx.repos.syncRuns.finish(latest, {
      status: 'failed',
      records: null,
      error: 'Google Ads could not be reached.',
      finished_at: '2026-11-21T10:00:05.000Z',
    });
    await ctx.repos.syncRuns.start(run(other.id, ORG_B.id, '2026-11-22T10:00:00.000Z'));

    const res = await call('get', CUSTOMER_A.id, '/org/connections');

    expect(res.body.latest_runs).toEqual([
      {
        connection_id: own.id,
        provider: 'google_ads',
        automatic: true,
        status: 'failed',
        records: null,
        error: 'Google Ads could not be reached.',
        started_at: '2026-11-21T10:00:00.000Z',
        finished_at: '2026-11-21T10:00:05.000Z',
      },
    ]);
  });

  it('still lists connections when the sync history cannot be read', async () => {
    ctx.connections.push(connection(ORG_A.id, 'google_ads'));
    vi.spyOn(ctx.repos.syncRuns, 'latestByConnections').mockRejectedValue(
      new Error('relation "sync_runs" does not exist'),
    );
    const res = await call('get', CUSTOMER_A.id, '/org/connections');

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.latest_runs).toEqual([]);
  });

  it('shows only the caller’s organization, and never any credentials', async () => {
    ctx.connections.push(connection(ORG_A.id, 'google_ads'), connection(ORG_B.id, 'shopify'));
    const res = await call('get', CUSTOMER_A.id, '/org/connections');

    expect(res.body.total).toBe(1);
    expect(res.body.data[0]).toMatchObject({ organization_id: ORG_A.id, provider: 'google_ads' });
    expect(JSON.stringify(res.body)).not.toMatch(/credential|token|secret/i);
  });

  it('refuses users with no organization, admins, and missing tokens', async () => {
    for (const userId of [ORPHAN_CUSTOMER.id, ADMIN.id]) {
      expect((await call('get', userId, '/org/connections')).status).toBe(403);
    }
    expect((await request(ctx.app).get('/api/v1/org/connections')).status).toBe(401);
  });
});

describe('PATCH /me', () => {
  it('changes the caller’s own name and records it', async () => {
    const res = await call('patch', MEMBER_A.id, '/me', { full_name: '  Mia Member  ' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: MEMBER_A.id, full_name: 'Mia Member' });
    expect(ctx.auditEntries).toEqual([
      {
        organization_id: ORG_A.id,
        actor_id: MEMBER_A.id,
        action: 'user.profile_updated',
        target_type: 'user',
        target_id: MEMBER_A.id,
        metadata: { email: MEMBER_A.email, from: null, to: 'Mia Member' },
      },
    ]);
  });

  it('works for an admin, who has no organization', async () => {
    const res = await call('patch', ADMIN.id, '/me', { full_name: 'Ada Admin' });
    expect(res.status).toBe(200);
    expect(ctx.auditEntries[0]?.organization_id).toBeNull();
  });

  it('cannot change anything except the name', async () => {
    for (const body of [
      { full_name: 'X', role: 'admin' },
      { full_name: 'X', org_role: 'owner' },
      { full_name: 'X', organization_id: ORG_B.id },
      { full_name: '   ' },
      { email: 'new@example.com' },
      {},
    ]) {
      expect((await call('patch', MEMBER_A.id, '/me', body)).status).toBe(400);
    }
    expect(ctx.profiles.get(MEMBER_A.id)).toEqual(MEMBER_A);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('saving the same name is not audited', async () => {
    await call('patch', MEMBER_A.id, '/me', { full_name: 'Mia' });
    await call('patch', MEMBER_A.id, '/me', { full_name: 'Mia' });
    expect(ctx.auditEntries).toHaveLength(1);
  });
});

describe('PATCH /org', () => {
  it('an owner can rename their organization, and it is recorded', async () => {
    const res = await call('patch', CUSTOMER_A.id, '/org', { name: ' Acme Ltd ' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: ORG_A.id, name: 'Acme Ltd' });
    expect(ctx.organizations.get(ORG_B.id)?.name).toBe('Org B');
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'organization.renamed',
        metadata: { name: 'Acme Ltd', from: 'Org A', to: 'Acme Ltd' },
      }),
    ]);
  });

  it('a member, an admin and a user with no organization cannot', async () => {
    for (const userId of [MEMBER_A.id, ADMIN.id, ORPHAN_CUSTOMER.id]) {
      expect((await call('patch', userId, '/org', { name: 'Hijacked' })).status).toBe(403);
    }
    expect(ctx.organizations.get(ORG_A.id)?.name).toBe('Org A');
  });

  it('rejects an empty name, a long name and extra fields', async () => {
    for (const body of [{ name: ' ' }, { name: 'x'.repeat(121) }, { name: 'Ok', id: ORG_B.id }]) {
      expect((await call('patch', CUSTOMER_A.id, '/org', body)).status).toBe(400);
    }
  });
});

describe('adding back someone who already has an account', () => {
  const invite = async (userId: string, email: string) =>
    request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(userId))
      .send({ email });

  it('an owner can re-add a member they removed, with no invitation email', async () => {
    await call('delete', CUSTOMER_A.id, `/org/members/${MEMBER_A.id}`);
    ctx.auditEntries.length = 0;
    const res = await invite(CUSTOMER_A.id, MEMBER_A.email);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      id: MEMBER_A.id,
      organization_id: ORG_A.id,
      org_role: 'member',
    });
    expect(ctx.inviteCalls).toHaveLength(0);
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'user.invited',
        target_id: MEMBER_A.id,
        metadata: { email: MEMBER_A.email, org_role: 'member', rejoined: true },
      }),
    ]);
    // They can use the organization again.
    expect((await call('get', MEMBER_A.id, '/org')).status).toBe(200);
  });

  it('adds someone who signed up but never had an organization', async () => {
    const res = await invite(CUSTOMER_A.id, ORPHAN_CUSTOMER.email);
    expect(res.status).toBe(201);
    expect(ctx.profiles.get(ORPHAN_CUSTOMER.id)?.organization_id).toBe(ORG_A.id);
  });

  it('never takes someone from another organization, an admin, or a disabled account', async () => {
    ctx.profiles.set(ORPHAN_CUSTOMER.id, {
      ...ORPHAN_CUSTOMER,
      disabled_at: '2026-02-01T00:00:00.000Z',
    });
    for (const email of [CUSTOMER_B.email, ADMIN.email, ORPHAN_CUSTOMER.email]) {
      const res = await invite(CUSTOMER_A.id, email);
      expect(res.status).toBe(409);
    }
    expect(ctx.profiles.get(CUSTOMER_B.id)?.organization_id).toBe(ORG_B.id);
    expect(ctx.profiles.get(ADMIN.id)?.organization_id).toBeNull();
    expect(ctx.profiles.get(ORPHAN_CUSTOMER.id)?.organization_id).toBeNull();
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('a member still cannot add anyone', async () => {
    expect((await invite(MEMBER_A.id, ORPHAN_CUSTOMER.email)).status).toBe(403);
    expect(ctx.profiles.get(ORPHAN_CUSTOMER.id)?.organization_id).toBeNull();
  });
});

describe('DELETE /org/members/:id', () => {
  it('an owner can remove a member, who keeps their account but loses the organization', async () => {
    const res = await call('delete', CUSTOMER_A.id, `/org/members/${MEMBER_A.id}`);

    expect(res.status).toBe(204);
    expect(ctx.profiles.get(MEMBER_A.id)).toMatchObject({
      organization_id: null,
      org_role: 'member',
      disabled_at: null,
    });
    expect(ctx.auditEntries).toEqual([
      {
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'user.removed_from_org',
        target_type: 'user',
        target_id: MEMBER_A.id,
        metadata: { email: MEMBER_A.email },
      },
    ]);
    // They can no longer read anything of the organization.
    expect((await call('get', MEMBER_A.id, '/org')).status).toBe(403);
  });

  it('an owner can remove another owner, who also loses the owner role', async () => {
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A, org_role: 'owner' });
    await call('delete', CUSTOMER_A.id, `/org/members/${MEMBER_A.id}`);
    expect(ctx.profiles.get(MEMBER_A.id)?.org_role).toBe('member');
  });

  it('nobody can remove themselves, so an organization always keeps an owner', async () => {
    const res = await call('delete', CUSTOMER_A.id, `/org/members/${CUSTOMER_A.id}`);
    expect(res.status).toBe(409);
    expect(ctx.profiles.get(CUSTOMER_A.id)?.organization_id).toBe(ORG_A.id);
  });

  it('a member cannot remove anyone', async () => {
    const res = await call('delete', MEMBER_A.id, `/org/members/${CUSTOMER_A.id}`);
    expect(res.status).toBe(403);
    expect(ctx.profiles.get(CUSTOMER_A.id)?.organization_id).toBe(ORG_A.id);
  });

  it('an owner cannot remove, or learn about, someone in another organization', async () => {
    const other = await call('delete', CUSTOMER_A.id, `/org/members/${CUSTOMER_B.id}`);
    const missing = await call(
      'delete',
      CUSTOMER_A.id,
      '/org/members/33333333-3333-4333-8333-333333333333',
    );
    expect(other.status).toBe(404);
    expect(other.body).toEqual(missing.body);
    expect(ctx.profiles.get(CUSTOMER_B.id)?.organization_id).toBe(ORG_B.id);
    expect(ctx.auditEntries).toHaveLength(0);
  });
});
