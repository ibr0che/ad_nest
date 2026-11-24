import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  ORG_A,
  ORPHAN_CUSTOMER,
  createTestContext,
} from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

beforeEach(async () => {
  ctx = await createTestContext();
});

const ADMIN_GETS = ['/admin/organizations', '/admin/users', '/admin/audit-log'];

describe('requireRole("admin")', () => {
  it.each(ADMIN_GETS)('blocks a customer from GET %s', async (path) => {
    const res = await request(ctx.app)
      .get(`/api/v1${path}`)
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it.each(ADMIN_GETS)('requires a token for GET %s', async (path) => {
    const res = await request(ctx.app).get(`/api/v1${path}`);
    expect(res.status).toBe(401);
  });

  it.each(ADMIN_GETS)('allows an admin to GET %s', async (path) => {
    const res = await request(ctx.app)
      .get(`/api/v1${path}`)
      .set('Authorization', await ctx.bearer(ADMIN.id));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(typeof res.body.total).toBe('number');
  });

  it('blocks a customer from changing a user, and changes nothing', async () => {
    const res = await request(ctx.app)
      .patch(`/api/v1/admin/users/${CUSTOMER_A.id}`)
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id))
      .send({ role: 'admin' });
    expect(res.status).toBe(403);
    expect(ctx.profiles.get(CUSTOMER_A.id)?.role).toBe('customer');
    expect(ctx.auditEntries).toHaveLength(0);
  });
});

describe('PATCH /admin/users/:id', () => {
  it('changes a role and records an audit entry', async () => {
    const res = await request(ctx.app)
      .patch(`/api/v1/admin/users/${ORPHAN_CUSTOMER.id}`)
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({ role: 'admin' });

    expect(res.status).toBe(200);
    expect(res.body.role).toBe('admin');
    expect(ctx.auditEntries).toEqual([
      {
        organization_id: null,
        actor_id: ADMIN.id,
        action: 'user.role_changed',
        target_type: 'user',
        target_id: ORPHAN_CUSTOMER.id,
        metadata: { from: 'customer', to: 'admin' },
      },
    ]);
  });

  it('disables a user: bans them in auth, flags the profile, records an audit entry', async () => {
    const res = await request(ctx.app)
      .patch(`/api/v1/admin/users/${CUSTOMER_B.id}`)
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({ disabled: true });

    expect(res.status).toBe(200);
    expect(res.body.disabled_at).toEqual(expect.any(String));
    expect(ctx.banCalls).toEqual([{ userId: CUSTOMER_B.id, banned: true }]);
    expect(ctx.auditEntries.map((e) => e.action)).toEqual(['user.disabled']);

    // The disabled user's still-valid token stops working immediately.
    const blocked = await request(ctx.app)
      .get('/api/v1/me')
      .set('Authorization', await ctx.bearer(CUSTOMER_B.id));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('account_disabled');
  });

  it('does not write an audit entry when nothing changes', async () => {
    const res = await request(ctx.app)
      .patch(`/api/v1/admin/users/${CUSTOMER_A.id}`)
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({ role: 'customer', disabled: false });
    expect(res.status).toBe(200);
    expect(ctx.auditEntries).toHaveLength(0);
    expect(ctx.banCalls).toHaveLength(0);
  });

  it('stops an admin from changing their own role or access', async () => {
    const res = await request(ctx.app)
      .patch(`/api/v1/admin/users/${ADMIN.id}`)
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({ role: 'customer' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('conflict');
    expect(ctx.profiles.get(ADMIN.id)?.role).toBe('admin');
  });

  it.each([
    ['an empty body', {}],
    ['an unknown role', { role: 'superuser' }],
    ['an unknown field', { role: 'admin', organization_id: ORG_A.id }],
    ['a non-boolean disabled', { disabled: 'yes' }],
  ])('rejects %s with a validation error', async (_label, body) => {
    const res = await request(ctx.app)
      .patch(`/api/v1/admin/users/${CUSTOMER_A.id}`)
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('rejects a user id that is not a UUID', async () => {
    const res = await request(ctx.app)
      .patch('/api/v1/admin/users/not-a-uuid')
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({ role: 'admin' });
    expect(res.status).toBe(400);
  });

  it('returns 404 for a user that does not exist', async () => {
    const res = await request(ctx.app)
      .patch('/api/v1/admin/users/99999999-9999-4999-8999-999999999999')
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({ role: 'admin' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });
});
