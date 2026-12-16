import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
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
  // Org A: CUSTOMER_A is the owner, MEMBER_A a plain member.
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const patchMember = async (actorId: string, memberId: string, body: unknown) =>
  request(ctx.app)
    .patch(`/api/v1/org/members/${memberId}`)
    .set(await as(actorId))
    .send(body as object);

describe('inviting is for owners', () => {
  it('a member cannot invite, and no email is sent', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(MEMBER_A.id))
      .send({ email: 'colleague@example.com' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
    expect(ctx.inviteCalls).toHaveLength(0);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('an owner’s invitee joins as a member', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(CUSTOMER_A.id))
      .send({ email: 'colleague@example.com' });

    expect(res.status).toBe(201);
    expect(res.body.org_role).toBe('member');
    expect(ctx.auditEntries[0]?.metadata).toEqual({
      email: 'colleague@example.com',
      org_role: 'member',
    });
  });

  it('the first person an admin invites into an ownerless organization becomes its owner', async () => {
    const admin = await as(ADMIN.id);
    const created = await request(ctx.app)
      .post('/api/v1/admin/organizations')
      .set(admin)
      .send({ name: 'Fresh Co' });

    const first = await request(ctx.app)
      .post('/api/v1/admin/users/invite')
      .set(admin)
      .send({ email: 'first@example.com', organization_id: created.body.id });
    const second = await request(ctx.app)
      .post('/api/v1/admin/users/invite')
      .set(admin)
      .send({ email: 'second@example.com', organization_id: created.body.id });

    expect(first.body.org_role).toBe('owner');
    expect(second.body.org_role).toBe('member');
  });

  it('an invitation cannot set the role inside the organization', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/members/invite')
      .set(await as(CUSTOMER_A.id))
      .send({ email: 'colleague@example.com', org_role: 'owner' });
    expect(res.status).toBe(400);
    expect(ctx.inviteCalls).toHaveLength(0);
  });
});

describe('PATCH /org/members/:id', () => {
  it('an owner can make a member an owner, and it is audited', async () => {
    const res = await patchMember(CUSTOMER_A.id, MEMBER_A.id, { org_role: 'owner' });

    expect(res.status).toBe(200);
    expect(res.body.org_role).toBe('owner');
    expect(ctx.profiles.get(MEMBER_A.id)?.org_role).toBe('owner');
    expect(ctx.auditEntries).toEqual([
      {
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'user.org_role_changed',
        target_type: 'user',
        target_id: MEMBER_A.id,
        metadata: { from: 'member', to: 'owner' },
      },
    ]);
  });

  it('a member cannot promote themselves or anyone else', async () => {
    for (const targetId of [MEMBER_A.id, CUSTOMER_A.id]) {
      const res = await patchMember(MEMBER_A.id, targetId, { org_role: 'owner' });
      expect(res.status).toBe(403);
    }
    const demote = await patchMember(MEMBER_A.id, CUSTOMER_A.id, { org_role: 'member' });
    expect(demote.status).toBe(403);

    expect(ctx.profiles.get(MEMBER_A.id)?.org_role).toBe('member');
    expect(ctx.profiles.get(CUSTOMER_A.id)?.org_role).toBe('owner');
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('the last owner cannot be demoted, including by themselves', async () => {
    const res = await patchMember(CUSTOMER_A.id, CUSTOMER_A.id, { org_role: 'member' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('conflict');
    expect(ctx.profiles.get(CUSTOMER_A.id)?.org_role).toBe('owner');
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('an owner can step down once there is another owner', async () => {
    await patchMember(CUSTOMER_A.id, MEMBER_A.id, { org_role: 'owner' });
    const res = await patchMember(CUSTOMER_A.id, CUSTOMER_A.id, { org_role: 'member' });

    expect(res.status).toBe(200);
    expect(ctx.profiles.get(CUSTOMER_A.id)?.org_role).toBe('member');
    // Having stepped down, they can no longer manage the team.
    const after = await patchMember(CUSTOMER_A.id, MEMBER_A.id, { org_role: 'member' });
    expect(after.status).toBe(403);
  });

  it('owner A cannot change a user in organization B, and learns nothing about them', async () => {
    const other = await patchMember(CUSTOMER_A.id, CUSTOMER_B.id, { org_role: 'member' });
    const missing = await patchMember(CUSTOMER_A.id, '33333333-3333-4333-8333-333333333333', {
      org_role: 'member',
    });

    expect(other.status).toBe(404);
    expect(other.body).toEqual(missing.body);
    expect(ctx.profiles.get(CUSTOMER_B.id)?.org_role).toBe('owner');
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('cannot be used to change the platform role or anything else', async () => {
    for (const body of [{ role: 'admin' }, { org_role: 'owner', role: 'admin' }, {}]) {
      const res = await patchMember(CUSTOMER_A.id, MEMBER_A.id, body);
      expect(res.status).toBe(400);
    }
    expect(ctx.profiles.get(MEMBER_A.id)?.role).toBe('customer');
  });

  it('refuses users with no organization, admins, and missing tokens', async () => {
    for (const actorId of [ORPHAN_CUSTOMER.id, ADMIN.id]) {
      const res = await patchMember(actorId, MEMBER_A.id, { org_role: 'owner' });
      expect(res.status).toBe(403);
    }
    const anonymous = await request(ctx.app)
      .patch(`/api/v1/org/members/${MEMBER_A.id}`)
      .send({ org_role: 'owner' });
    expect(anonymous.status).toBe(401);
  });
});

describe('PATCH /admin/users/:id with org_role', () => {
  const patchUser = async (userId: string, body: object) =>
    request(ctx.app)
      .patch(`/api/v1/admin/users/${userId}`)
      .set(await as(ADMIN.id))
      .send(body);

  it('an admin can make a member an owner', async () => {
    const res = await patchUser(MEMBER_A.id, { org_role: 'owner' });
    expect(res.status).toBe(200);
    expect(res.body.org_role).toBe('owner');
    expect(ctx.auditEntries[0]).toMatchObject({
      organization_id: ORG_A.id,
      actor_id: ADMIN.id,
      action: 'user.org_role_changed',
    });
  });

  it('an admin cannot remove an organization’s last owner', async () => {
    const res = await patchUser(CUSTOMER_B.id, { org_role: 'member' });
    expect(res.status).toBe(409);
    expect(ctx.profiles.get(CUSTOMER_B.id)?.org_role).toBe('owner');
    expect(ctx.profiles.get(CUSTOMER_B.id)?.organization_id).toBe(ORG_B.id);
  });

  it('a refused team-role change also leaves the other fields untouched', async () => {
    const res = await patchUser(CUSTOMER_B.id, { org_role: 'member', disabled: true });
    expect(res.status).toBe(409);
    expect(ctx.profiles.get(CUSTOMER_B.id)?.disabled_at).toBeNull();
    expect(ctx.banCalls).toHaveLength(0);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('rejects a team role for a user with no organization', async () => {
    const res = await patchUser(ORPHAN_CUSTOMER.id, { org_role: 'owner' });
    expect(res.status).toBe(409);
    expect(ctx.profiles.get(ORPHAN_CUSTOMER.id)?.org_role).toBe('member');
  });
});

describe('promoting a customer to admin', () => {
  const promote = async (userId: string) =>
    request(ctx.app)
      .patch(`/api/v1/admin/users/${userId}`)
      .set(await as(ADMIN.id))
      .send({ role: 'admin' });

  it('takes them out of their organization, and records both changes', async () => {
    const res = await promote(MEMBER_A.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ role: 'admin', organization_id: null, org_role: 'member' });
    expect(ctx.auditEntries.map((entry) => entry.action)).toEqual([
      'user.role_changed',
      'user.removed_from_org',
    ]);
    expect(ctx.auditEntries.every((entry) => entry.organization_id === ORG_A.id)).toBe(true);
  });

  it('is refused for the only owner of an organization', async () => {
    const res = await promote(CUSTOMER_A.id);
    expect(res.status).toBe(409);
    expect(ctx.profiles.get(CUSTOMER_A.id)).toMatchObject({
      role: 'customer',
      organization_id: ORG_A.id,
      org_role: 'owner',
    });
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('an admin whose profile still names an organization has no powers inside it', async () => {
    // Data written before this rule existed, or directly in the database.
    ctx.profiles.set(CUSTOMER_A.id, { ...CUSTOMER_A, role: 'admin' });
    const admin = await as(CUSTOMER_A.id);

    const budget = await request(ctx.app).put('/api/v1/org/budget').set(admin).send({
      currency: 'USD',
      monthly_budget_micros: 1_000_000,
      daily_cap_micros: null,
      alert_thresholds: [],
    });
    const remove = await request(ctx.app).delete(`/api/v1/org/members/${MEMBER_A.id}`).set(admin);
    const read = await request(ctx.app).get('/api/v1/org/campaigns').set(admin);

    expect([budget.status, remove.status, read.status]).toEqual([403, 403, 403]);
    expect(ctx.budgets.size).toBe(0);
    expect(ctx.profiles.get(MEMBER_A.id)?.organization_id).toBe(ORG_A.id);
  });
});

describe('POST /org/business-setup/complete', () => {
  const complete = async (userId: string) =>
    request(ctx.app)
      .post('/api/v1/org/business-setup/complete')
      .set(await as(userId));

  it('an owner finishes setup, and it is audited', async () => {
    const res = await complete(CUSTOMER_A.id);

    expect(res.status).toBe(200);
    expect(typeof res.body.business_setup_completed_at).toBe('string');
    expect(ctx.auditEntries).toHaveLength(1);
    expect(ctx.auditEntries[0]).toMatchObject({
      action: 'organization.business_setup_completed',
      target_type: 'organization',
      target_id: ORG_A.id,
    });
  });

  it('calling it twice keeps the first time and one audit entry', async () => {
    const first = await complete(CUSTOMER_A.id);
    const second = await complete(CUSTOMER_A.id);

    expect(second.status).toBe(200);
    expect(second.body.business_setup_completed_at).toBe(first.body.business_setup_completed_at);
    expect(ctx.auditEntries).toHaveLength(1);
  });

  it('a member and an admin are refused', async () => {
    for (const actorId of [MEMBER_A.id, ADMIN.id]) {
      expect((await complete(actorId)).status).toBe(403);
    }
    expect(ctx.auditEntries).toHaveLength(0);
  });
});
