import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, CUSTOMER_A, DISABLED_CUSTOMER, ORG_A, createTestContext } from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

beforeAll(async () => {
  ctx = await createTestContext();
});

describe('auth middleware', () => {
  it('lets /health through without a token', async () => {
    const res = await request(ctx.app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('rejects a request with no Authorization header', async () => {
    const res = await request(ctx.app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: 'unauthorized', message: 'Missing bearer token' } });
  });

  it.each(['Basic abc123', 'Bearer', 'Bearer a b', 'token-without-scheme'])(
    'rejects a malformed Authorization header: %s',
    async (header) => {
      const res = await request(ctx.app).get('/api/v1/me').set('Authorization', header);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('unauthorized');
    },
  );

  it('rejects a token that is not a JWT', async () => {
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', 'Bearer garbage');
    expect(res.status).toBe(401);
    expect(res.body.error).toEqual({ code: 'unauthorized', message: 'Invalid or expired token' });
  });

  it('rejects a token signed by an untrusted key', async () => {
    const auth = await ctx.bearer(CUSTOMER_A.id, { untrustedKey: true });
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', auth);
    expect(res.status).toBe(401);
  });

  it('rejects an expired token', async () => {
    const auth = await ctx.bearer(CUSTOMER_A.id, { expiresIn: '-1m' });
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', auth);
    expect(res.status).toBe(401);
  });

  it('rejects a token from another issuer', async () => {
    const auth = await ctx.bearer(CUSTOMER_A.id, {
      issuer: 'https://other-project.supabase.co/auth/v1',
    });
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', auth);
    expect(res.status).toBe(401);
  });

  it('rejects a token with the wrong audience', async () => {
    const auth = await ctx.bearer(CUSTOMER_A.id, { audience: 'anon' });
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', auth);
    expect(res.status).toBe(401);
  });

  it('rejects a valid token whose user has no profile', async () => {
    const auth = await ctx.bearer('99999999-9999-4999-8999-999999999999');
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', auth);
    expect(res.status).toBe(401);
  });

  it('rejects a disabled user even with a valid token', async () => {
    const auth = await ctx.bearer(DISABLED_CUSTOMER.id);
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', auth);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('account_disabled');
  });

  it('accepts a valid token and returns the user, role and organization', async () => {
    const auth = await ctx.bearer(CUSTOMER_A.id);
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', auth);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: CUSTOMER_A.id, role: 'customer' });
    expect(res.body.organization).toEqual(ORG_A);
  });

  it('returns a null organization for an admin', async () => {
    const auth = await ctx.bearer(ADMIN.id);
    const res = await request(ctx.app).get('/api/v1/me').set('Authorization', auth);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('admin');
    expect(res.body.organization).toBeNull();
  });
});
