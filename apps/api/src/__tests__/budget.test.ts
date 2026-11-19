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
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const getBudget = async (userId: string) =>
  request(ctx.app)
    .get('/api/v1/org/budget')
    .set(await as(userId));
const putBudget = async (userId: string, body: unknown) =>
  request(ctx.app)
    .put('/api/v1/org/budget')
    .set(await as(userId))
    .send(body as object);

const VALID = {
  currency: 'USD',
  monthly_budget_micros: 3_000_000_000,
  daily_cap_micros: 150_000_000,
  alert_thresholds: [50, 90],
};
const EMPTY = {
  currency: 'USD',
  monthly_budget_micros: null,
  daily_cap_micros: null,
  alert_thresholds: [],
};

describe('GET /org/budget', () => {
  it('returns empty defaults before anything is saved', async () => {
    const res = await getBudget(CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      organization_id: ORG_A.id,
      ...EMPTY,
      updated_by: null,
      updated_at: null,
    });
  });

  it('lets a plain member read what an owner saved', async () => {
    await putBudget(CUSTOMER_A.id, VALID);
    const res = await getBudget(MEMBER_A.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ...VALID, organization_id: ORG_A.id });
  });

  it('never shows organization A’s budget to organization B', async () => {
    await putBudget(CUSTOMER_A.id, VALID);
    const res = await getBudget(CUSTOMER_B.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ...EMPTY, organization_id: ORG_B.id });
  });

  it('refuses users with no organization, admins, and missing tokens', async () => {
    for (const userId of [ORPHAN_CUSTOMER.id, ADMIN.id]) {
      expect((await getBudget(userId)).status).toBe(403);
    }
    expect((await request(ctx.app).get('/api/v1/org/budget')).status).toBe(401);
  });
});

describe('PUT /org/budget', () => {
  it('an owner can save the budget, and it is audited', async () => {
    const res = await putBudget(CUSTOMER_A.id, VALID);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ...VALID,
      organization_id: ORG_A.id,
      updated_by: CUSTOMER_A.id,
    });
    expect(res.body.updated_at).toEqual(expect.any(String));
    expect(ctx.budgets.get(ORG_A.id)).toMatchObject(VALID);
    expect(ctx.auditEntries).toEqual([
      {
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'budget.updated',
        target_type: 'budget',
        target_id: ORG_A.id,
        metadata: { from: EMPTY, to: VALID },
      },
    ]);
  });

  it('stores alert levels in ascending order', async () => {
    const res = await putBudget(CUSTOMER_A.id, { ...VALID, alert_thresholds: [100, 50, 75] });
    expect(res.body.alert_thresholds).toEqual([50, 75, 100]);
  });

  it('records the previous values when the budget changes again', async () => {
    await putBudget(CUSTOMER_A.id, VALID);
    const changed = { ...VALID, monthly_budget_micros: 5_000_000_000 };
    await putBudget(CUSTOMER_A.id, changed);

    expect(ctx.auditEntries).toHaveLength(2);
    expect(ctx.auditEntries[1]?.metadata).toEqual({ from: VALID, to: changed });
  });

  it('saving identical settings changes nothing and is not audited', async () => {
    await putBudget(CUSTOMER_A.id, VALID);
    const res = await putBudget(CUSTOMER_A.id, { ...VALID, alert_thresholds: [90, 50] });
    expect(res.status).toBe(200);
    expect(ctx.auditEntries).toHaveLength(1);
  });

  it('limits can be cleared again', async () => {
    await putBudget(CUSTOMER_A.id, VALID);
    const res = await putBudget(CUSTOMER_A.id, EMPTY);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject(EMPTY);
  });

  it('a member cannot change the budget', async () => {
    const res = await putBudget(MEMBER_A.id, VALID);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
    expect(ctx.budgets.size).toBe(0);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('an owner only ever changes their own organization', async () => {
    await putBudget(CUSTOMER_B.id, VALID);
    expect(ctx.budgets.has(ORG_A.id)).toBe(false);
    expect(ctx.budgets.get(ORG_B.id)).toMatchObject(VALID);

    // Naming another organization in the body is rejected outright.
    const res = await putBudget(CUSTOMER_B.id, { ...VALID, organization_id: ORG_A.id });
    expect(res.status).toBe(400);
    expect(ctx.budgets.has(ORG_A.id)).toBe(false);
  });

  it.each([
    ['a daily cap above the monthly budget', { ...VALID, daily_cap_micros: 4_000_000_000 }],
    ['a negative amount', { ...VALID, monthly_budget_micros: -1_000_000 }],
    ['zero', { ...VALID, daily_cap_micros: 0 }],
    ['fractions of a cent', { ...VALID, monthly_budget_micros: 1_000_001 }],
    ['an amount that is too large', { ...VALID, monthly_budget_micros: 1e15 }],
    ['an amount sent as text', { ...VALID, monthly_budget_micros: '3000' }],
    ['an unknown currency', { ...VALID, currency: 'XXX' }],
    ['an alert level above 100', { ...VALID, alert_thresholds: [101] }],
    ['an alert level of zero', { ...VALID, alert_thresholds: [0] }],
    ['a repeated alert level', { ...VALID, alert_thresholds: [50, 50] }],
    ['too many alert levels', { ...VALID, alert_thresholds: [10, 20, 30, 40, 50, 60] }],
    ['alert levels without a monthly budget', { ...EMPTY, alert_thresholds: [50] }],
    ['a missing field', { currency: 'USD' }],
    ['an extra field', { ...VALID, updated_by: ADMIN.id }],
  ])('rejects %s', async (_name, body) => {
    const res = await putBudget(CUSTOMER_A.id, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
    expect(ctx.budgets.size).toBe(0);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('refuses users with no organization, admins, and missing tokens', async () => {
    for (const userId of [ORPHAN_CUSTOMER.id, ADMIN.id]) {
      expect((await putBudget(userId, VALID)).status).toBe(403);
    }
    expect((await request(ctx.app).put('/api/v1/org/budget').send(VALID)).status).toBe(401);
    expect(ctx.budgets.size).toBe(0);
  });
});
