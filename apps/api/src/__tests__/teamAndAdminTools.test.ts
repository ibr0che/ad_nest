import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  DISABLED_CUSTOMER,
  ORG_A,
  ORG_B,
  ORPHAN_CUSTOMER,
  createTestContext,
} from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

beforeEach(async () => {
  ctx = await createTestContext();
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });

describe('POST /admin/organizations', () => {
  it('creates an organization with its owner and records both', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/admin/organizations')
      .set(await as(ADMIN.id))
      .send({ name: '  Acme Ltd  ', owner: { email: 'Owner@Acme.test', full_name: 'Ada' } });

    expect(res.status).toBe(201);
    const { organization, owner } = res.body;
    expect(organization.name).toBe('Acme Ltd');
    expect(ctx.organizations.get(organization.id)?.name).toBe('Acme Ltd');
    expect(owner).toMatchObject({
      email: 'owner@acme.test',
      organization_id: organization.id,
      org_role: 'owner',
    });
    expect(ctx.inviteCalls).toEqual([expect.objectContaining({ email: 'owner@acme.test' })]);
    expect(ctx.auditEntries.map((entry) => entry.action)).toEqual([
      'user.invited',
      'organization.created',
    ]);
    expect(ctx.auditEntries.at(-1)).toEqual({
      organization_id: organization.id,
      actor_id: ADMIN.id,
      action: 'organization.created',
      target_type: 'organization',
      target_id: organization.id,
      metadata: { name: 'Acme Ltd', owner_id: owner.id },
    });
  });

  it('leaves no organization behind when the owner cannot be invited', async () => {
    ctx.inviteBehaviour.rateLimited = true;
    const res = await request(ctx.app)
      .post('/api/v1/admin/organizations')
      .set(await as(ADMIN.id))
      .send({ name: 'Ownerless', owner: { email: 'someone@example.com' } });

    expect(res.status).toBe(429);
    expect(ctx.organizations.size).toBe(2);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('refuses an owner whose address already has an account elsewhere', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/admin/organizations')
      .set(await as(ADMIN.id))
      .send({ name: 'Taken', owner: { email: CUSTOMER_A.email } });

    expect(res.status).toBe(409);
    expect(ctx.organizations.size).toBe(2);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it.each([
    {},
    { name: 'No owner' },
    { name: '   ', owner: { email: 'a@example.com' } },
    { name: 'x'.repeat(121), owner: { email: 'a@example.com' } },
    { name: 'Ok', owner: { email: 'not an email' } },
    { name: 'Ok', owner: { email: 'a@example.com' }, extra: true },
  ])('rejects invalid body %j', async (body) => {
    const res = await request(ctx.app)
      .post('/api/v1/admin/organizations')
      .set(await as(ADMIN.id))
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
    expect(ctx.organizations.size).toBe(2);
  });

  it('blocks a customer and creates nothing', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/admin/organizations')
      .set(await as(CUSTOMER_A.id))
      .send({ name: 'Sneaky', owner: { email: 'sneaky@example.com' } });
    expect(res.status).toBe(403);
    expect(ctx.organizations.size).toBe(2);
    expect(ctx.auditEntries).toHaveLength(0);
  });
});

describe('DELETE /admin/organizations/:id', () => {
  it('refuses to delete an organization that still has users', async () => {
    const res = await request(ctx.app)
      .delete(`/api/v1/admin/organizations/${ORG_A.id}`)
      .set(await as(ADMIN.id));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('conflict');
    expect(ctx.organizations.has(ORG_A.id)).toBe(true);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('deletes an organization once its people are gone, and records an audit entry', async () => {
    const admin = await as(ADMIN.id);
    const created = await request(ctx.app)
      .post('/api/v1/admin/organizations')
      .set(admin)
      .send({ name: 'Abandoned', owner: { email: 'leaving@example.com' } });
    const { organization, owner } = created.body;
    await request(ctx.app).delete(`/api/v1/admin/users/${owner.id}`).set(admin).expect(204);

    const res = await request(ctx.app)
      .delete(`/api/v1/admin/organizations/${organization.id}`)
      .set(await as(ADMIN.id));

    expect(res.status).toBe(204);
    expect(ctx.organizations.has(organization.id)).toBe(false);
    expect(ctx.auditEntries.at(-1)).toEqual({
      organization_id: organization.id,
      actor_id: ADMIN.id,
      action: 'organization.deleted',
      target_type: 'organization',
      target_id: organization.id,
      metadata: { name: 'Abandoned' },
    });
  });

  it('returns 404 for an unknown organization and 400 for a malformed id', async () => {
    const missing = await request(ctx.app)
      .delete('/api/v1/admin/organizations/33333333-3333-4333-8333-333333333333')
      .set(await as(ADMIN.id));
    expect(missing.status).toBe(404);

    const malformed = await request(ctx.app)
      .delete('/api/v1/admin/organizations/not-a-uuid')
      .set(await as(ADMIN.id));
    expect(malformed.status).toBe(400);
  });

  it('blocks a customer from deleting their own or any organization', async () => {
    const res = await request(ctx.app)
      .delete(`/api/v1/admin/organizations/${ORG_B.id}`)
      .set(await as(CUSTOMER_A.id));
    expect(res.status).toBe(403);
    expect(ctx.organizations.has(ORG_B.id)).toBe(true);
  });
});

describe('POST /admin/users/invite', () => {
  it('invites a user into the chosen organization', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/admin/users/invite')
      .set(await as(ADMIN.id))
      .send({
        email: 'New.Person@Example.com',
        full_name: 'New Person',
        organization_id: ORG_B.id,
      });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      email: 'new.person@example.com',
      organization_id: ORG_B.id,
      role: 'customer',
    });
    expect(ctx.inviteCalls).toEqual([
      {
        email: 'new.person@example.com',
        fullName: 'New Person',
        redirectTo: 'http://localhost:5173/reset-password',
      },
    ]);
    expect(ctx.auditEntries).toEqual([
      {
        organization_id: ORG_B.id,
        actor_id: ADMIN.id,
        action: 'user.invited',
        target_type: 'user',
        target_id: res.body.id,
        metadata: { email: 'new.person@example.com', org_role: 'member' },
      },
    ]);
  });

  it('returns 404 for an unknown organization and sends no email', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/admin/users/invite')
      .set(await as(ADMIN.id))
      .send({ email: 'x@example.com', organization_id: '33333333-3333-4333-8333-333333333333' });
    expect(res.status).toBe(404);
    expect(ctx.inviteCalls).toHaveLength(0);
  });

  it('returns 409 when the email already has an account', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/admin/users/invite')
      .set(await as(ADMIN.id))
      .send({ email: CUSTOMER_A.email, organization_id: ORG_B.id });
    expect(res.status).toBe(409);
    // The existing user was not moved into the other organization.
    expect(ctx.profiles.get(CUSTOMER_A.id)?.organization_id).toBe(ORG_A.id);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('blocks a customer', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/admin/users/invite')
      .set(await as(CUSTOMER_A.id))
      .send({ email: 'x@example.com', organization_id: ORG_B.id });
    expect(res.status).toBe(403);
    expect(ctx.inviteCalls).toHaveLength(0);
  });
});

describe('POST /org/members/invite', () => {
  it('invites a colleague into the caller’s own organization', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(CUSTOMER_A.id))
      .send({ email: 'colleague@example.com' });

    expect(res.status).toBe(201);
    expect(res.body.organization_id).toBe(ORG_A.id);
    expect(res.body.role).toBe('customer');
    expect(ctx.auditEntries[0]).toMatchObject({
      organization_id: ORG_A.id,
      actor_id: CUSTOMER_A.id,
      action: 'user.invited',
    });
  });

  it('customer A cannot invite into org B by naming it in the request', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(CUSTOMER_A.id))
      .send({ email: 'colleague@example.com', organization_id: ORG_B.id });

    // Unknown fields are rejected outright rather than silently ignored.
    expect(res.status).toBe(400);
    expect(ctx.inviteCalls).toHaveLength(0);
  });

  it('cannot be used to grant the admin role', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(CUSTOMER_A.id))
      .send({ email: 'colleague@example.com', role: 'admin' });
    expect(res.status).toBe(400);
    expect(ctx.inviteCalls).toHaveLength(0);
  });

  it('rejects an invalid email', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(CUSTOMER_A.id))
      .send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
  });

  it('returns 429 when the email provider limit is reached', async () => {
    ctx.inviteBehaviour.rateLimited = true;
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(CUSTOMER_A.id))
      .send({ email: 'colleague@example.com' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('rate_limited');
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it.each(['invalid', 'not_authorized'] as const)(
    'returns a clear 400, not a 500, when the email provider refuses the address (%s)',
    async (reason) => {
      ctx.inviteBehaviour.rejected = reason;
      const before = ctx.profiles.size;
      const res = await request(ctx.app)
        .post('/api/v1/org/members/invite')
        .set(await as(CUSTOMER_A.id))
        .send({ email: 'colleague@example.com' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('validation_error');
      expect(res.body.error.message).toMatch(reason === 'invalid' ? /typos/ : /SMTP/);
      expect(ctx.profiles.size).toBe(before);
      expect(ctx.auditEntries).toHaveLength(0);
    },
  );

  it('a user with no organization cannot invite anyone', async () => {
    for (const userId of [ORPHAN_CUSTOMER.id, ADMIN.id]) {
      const res = await request(ctx.app)
        .post('/api/v1/org/members/invite')
        .set(await as(userId))
        .send({ email: 'colleague@example.com' });
      expect(res.status).toBe(403);
    }
    expect(ctx.inviteCalls).toHaveLength(0);
  });

  it('requires a token', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .send({ email: 'colleague@example.com' });
    expect(res.status).toBe(401);
  });
});

describe('GET /org/members', () => {
  it('lists only the caller’s organization', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org/members')
      .set(await as(CUSTOMER_A.id));

    expect(res.status).toBe(200);
    const ids = (res.body.data as Array<{ id: string }>).map((member) => member.id).sort();
    expect(ids).toEqual([CUSTOMER_A.id, DISABLED_CUSTOMER.id].sort());
    expect(res.body.total).toBe(2);
    expect(JSON.stringify(res.body)).not.toContain(CUSTOMER_B.email);
    expect(JSON.stringify(res.body)).not.toContain(ADMIN.email);
  });

  it('ignores an organization id supplied in the request', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org/members')
      .query({ organization_id: ORG_B.id })
      .set(await as(CUSTOMER_A.id));
    expect(JSON.stringify(res.body)).not.toContain(CUSTOMER_B.email);
  });

  it('returns 403 for a user with no organization', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org/members')
      .set(await as(ORPHAN_CUSTOMER.id));
    expect(res.status).toBe(403);
  });
});

describe('GET /org/activity', () => {
  it('shows a customer only their own organization’s history', async () => {
    const admin = await as(ADMIN.id);
    await request(ctx.app)
      .patch(`/api/v1/admin/users/${DISABLED_CUSTOMER.id}`)
      .set(admin)
      .send({ disabled: false });
    await request(ctx.app)
      .patch(`/api/v1/admin/users/${CUSTOMER_B.id}`)
      .set(admin)
      .send({ disabled: true });
    expect(ctx.auditEntries).toHaveLength(2);

    const res = await request(ctx.app)
      .get('/api/v1/org/activity')
      .set(await as(CUSTOMER_A.id));

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.data[0]).toMatchObject({
      organization_id: ORG_A.id,
      action: 'user.enabled',
      target_id: DISABLED_CUSTOMER.id,
      // The admin is not on the team: the entry says it was AdNest staff, and no more.
      actor_kind: 'admin',
    });
    expect(JSON.stringify(res.body)).not.toContain(CUSTOMER_B.id);
    expect(JSON.stringify(res.body)).not.toContain(ADMIN.email);
  });

  it('marks who acted when they are no longer on the team: a former member, or no one extra for a teammate', async () => {
    const write = (actor: string, id: string) =>
      ctx.repos.auditLog.insert({
        organization_id: ORG_A.id,
        actor_id: actor,
        action: 'organization.renamed',
        target_type: 'organization',
        target_id: ORG_A.id,
        metadata: { id },
      });
    // CUSTOMER_B now belongs to another organization: from ORG_A's side, a former member.
    await write(CUSTOMER_B.id, 'former');
    await write(CUSTOMER_A.id, 'teammate');

    const res = await request(ctx.app)
      .get('/api/v1/org/activity')
      .set(await as(CUSTOMER_A.id));

    const kindOf = (id: string) =>
      (res.body.data as Array<{ metadata: { id: string }; actor_kind: unknown }>).find(
        (entry) => entry.metadata.id === id,
      )?.actor_kind;
    expect(kindOf('former')).toBe('former_member');
    expect(kindOf('teammate')).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(CUSTOMER_B.email);
  });

  it('returns 403 for a user with no organization and 401 without a token', async () => {
    const orphan = await request(ctx.app)
      .get('/api/v1/org/activity')
      .set(await as(ORPHAN_CUSTOMER.id));
    expect(orphan.status).toBe(403);

    const anonymous = await request(ctx.app).get('/api/v1/org/activity');
    expect(anonymous.status).toBe(401);
  });
});
