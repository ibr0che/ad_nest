import request from 'supertest';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { ADMIN, CUSTOMER_A, createFakeRepos, createTestContext } from './helpers';

describe('error handling', () => {
  it('returns the standard error shape for an unknown route', async () => {
    const ctx = await createTestContext();
    const res = await request(ctx.app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'not_found', message: 'No route for GET /nope' } });
  });

  it('returns a validation error for malformed JSON', async () => {
    const ctx = await createTestContext();
    const res = await request(ctx.app)
      .patch(`/api/v1/admin/users/${CUSTOMER_A.id}`)
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .set('Content-Type', 'application/json')
      .send('{not json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
  });

  it('rejects out-of-range pagination', async () => {
    const ctx = await createTestContext();
    const res = await request(ctx.app)
      .get('/api/v1/admin/users?limit=5000')
      .set('Authorization', await ctx.bearer(ADMIN.id));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
  });

  it.each(['production', 'development'] as const)(
    'hides internal error details and stack traces in %s',
    async (NODE_ENV) => {
      const { repos } = createFakeRepos();
      repos.profiles.findById = async () => {
        throw new Error('connection to db.internal:5432 refused (password=hunter2)');
      };
      const app = createApp({
        env: { NODE_ENV, CORS_ORIGIN: ['http://localhost:5173'] },
        logger: pino({ level: 'silent' }),
        repos,
        verifyToken: async () => ({ userId: CUSTOMER_A.id }),
      });

      const res = await request(app).get('/api/v1/me').set('Authorization', 'Bearer anything');
      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: { code: 'internal_error', message: 'Something went wrong' },
      });
      expect(res.text).not.toMatch(/hunter2|db\.internal|at .*\.ts/);
    },
  );

  it('rate limits with the standard error shape', async () => {
    const ctx = await createTestContext({ rateLimit: { limit: 2 } });
    await request(ctx.app).get('/api/v1/health');
    await request(ctx.app).get('/api/v1/health');
    const res = await request(ctx.app).get('/api/v1/health');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('rate_limited');
  });

  describe('behind a proxy', () => {
    function appWith(trustProxy: number | undefined) {
      return createApp({
        env: {
          NODE_ENV: 'production',
          CORS_ORIGIN: ['http://localhost:5173'],
          TRUST_PROXY: trustProxy,
        },
        logger: pino({ level: 'silent' }),
        repos: createFakeRepos().repos,
        verifyToken: async () => ({ userId: CUSTOMER_A.id }),
        rateLimit: { limit: 1 },
      });
    }
    const from = (app: ReturnType<typeof appWith>, address: string) =>
      request(app).get('/api/v1/health').set('X-Forwarded-For', address);

    it('counts each visitor separately when the proxy is trusted', async () => {
      const app = appWith(1);
      expect((await from(app, '203.0.113.1')).status).toBe(200);
      expect((await from(app, '203.0.113.2')).status).toBe(200);
      expect((await from(app, '203.0.113.1')).status).toBe(429);
    });

    it('ignores the forwarded address when no proxy is trusted', async () => {
      const app = appWith(undefined);
      expect((await from(app, '203.0.113.1')).status).toBe(200);
      // A different claimed address does not get a fresh limit.
      expect((await from(app, '203.0.113.2')).status).toBe(429);
    });
  });

  it('only allows configured CORS origins', async () => {
    const ctx = await createTestContext();
    const allowed = await request(ctx.app)
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const denied = await request(ctx.app).get('/api/v1/health').set('Origin', 'https://evil.test');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
