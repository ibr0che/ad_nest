import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Campaign, PlanId, SubscriptionStatus } from '@adnest/shared';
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
let campaignA: Campaign;

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const get = async (userId: string, path: string) =>
  request(ctx.app)
    .get(`/api/v1${path}`)
    .set(await as(userId));
const post = async (userId: string, path: string, body: unknown = {}) =>
  request(ctx.app)
    .post(`/api/v1${path}`)
    .set(await as(userId))
    .send(body as object);
const put = async (userId: string, path: string, body: unknown = {}) =>
  request(ctx.app)
    .put(`/api/v1${path}`)
    .set(await as(userId))
    .send(body as object);
const del = async (userId: string, path: string) =>
  request(ctx.app)
    .delete(`/api/v1${path}`)
    .set(await as(userId));

/** Puts an organization on a plan straight in the store, as billing would later. */
const setPlan = (organizationId: string, plan: PlanId, status: SubscriptionStatus = 'active') => {
  ctx.subscriptions.set(organizationId, {
    ...ctx.subscriptions.get(organizationId)!,
    plan_id: plan,
    status,
  });
};

const proposeBudget = async () =>
  (
    await post(CUSTOMER_A.id, '/org/approvals', {
      kind: 'campaign.set_daily_budget',
      campaign_id: campaignA.id,
      daily_budget_micros: 60_000_000,
    })
  ).body.id as string;

beforeEach(async () => {
  ctx = await createTestContext();
  await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
  campaignA = [...ctx.campaigns.values()].find(
    (c) => c.organization_id === ORG_A.id && c.name === 'Brand search',
  )!;
  ctx.auditEntries.length = 0;
});

describe('GET /org/entitlements', () => {
  it('shows the caller’s own organization’s plan, limits and usage', async () => {
    setPlan(ORG_A.id, 'growth');
    setPlan(ORG_B.id, 'agency');
    const res = await get(CUSTOMER_A.id, '/org/entitlements');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      plan: 'growth',
      plan_name: 'Growth',
      active: true,
      status: 'active',
      source: 'subscription',
      limits: { maxGoogleAdsAccounts: 2, maxMonthlyAdSpend: 25_000_000_000 },
      // The owner and a disabled member: a seat stays taken until someone is removed.
      usage: { maxTeamMembers: 2, maxAIUsage: 0 },
      ad_spend_limit_currency: 'USD',
    });
    expect(res.body.capabilities).toContain('GOOGLE_ADS_WRITE');
    expect(res.body.capabilities).not.toContain('API_ACCESS');
  });

  it('never shows another organization’s plan, whatever the request names', async () => {
    setPlan(ORG_A.id, 'starter');
    setPlan(ORG_B.id, 'agency');
    const res = await get(CUSTOMER_A.id, `/org/entitlements?organization_id=${ORG_B.id}`);
    expect(res.body.plan).toBe('starter');

    const other = await get(CUSTOMER_B.id, '/org/entitlements');
    expect(other.body.plan).toBe('agency');
  });

  it('counts usage per organization', async () => {
    ctx.usageEvents.push({
      id: crypto.randomUUID(),
      organization_id: ORG_B.id,
      feature: 'ai_question',
      units: 1,
      status: 'counted',
      expires_at: null,
      created_at: new Date().toISOString(),
    });
    expect((await get(CUSTOMER_A.id, '/org/entitlements')).body.usage.maxAIUsage).toBe(0);
    expect((await get(CUSTOMER_B.id, '/org/entitlements')).body.usage.maxAIUsage).toBe(1);
  });

  it('an organization with no subscription is on the default plan', async () => {
    ctx.subscriptions.delete(ORG_A.id);
    const res = await get(CUSTOMER_A.id, '/org/entitlements');
    expect(res.body).toMatchObject({ plan: 'starter', source: 'default', status: null });
  });

  it('refuses admins and people with no organization', async () => {
    expect((await get(ADMIN.id, '/org/entitlements')).status).toBe(403);
    expect((await get(ORPHAN_CUSTOMER.id, '/org/entitlements')).status).toBe(403);
  });
});

describe('features a plan controls', () => {
  it('Starter is refused landing pages, applying ads and campaign creation', async () => {
    setPlan(ORG_A.id, 'starter');
    const refusals = await Promise.all([
      post(CUSTOMER_A.id, '/org/landing-pages/generate', {}),
      post(CUSTOMER_A.id, '/org/campaign-plans/99999999-9999-4999-8999-000000000001/propose'),
      post(CUSTOMER_A.id, '/org/ad-drafts/99999999-9999-4999-8999-000000000001/propose'),
    ]);
    for (const res of refusals) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('not_entitled');
    }
    expect(refusals[0]!.body.error.message).toBe(
      'Your plan (Starter) does not include landing pages.',
    );
  });

  it('Starter keeps the AI advisor, analysis and recommendations', async () => {
    setPlan(ORG_A.id, 'starter');
    expect((await get(CUSTOMER_A.id, '/org/audit')).status).toBe(200);
    expect((await get(CUSTOMER_A.id, '/org/attention')).status).toBe(200);
    expect((await get(CUSTOMER_A.id, '/org/business')).status).toBe(200);
    const ask = await post(CUSTOMER_A.id, '/org/approvals/ask', { message: 'hello' });
    expect(ask.body.error?.code).not.toBe('not_entitled');
  });

  it('Growth may write ad ideas but not landing pages', async () => {
    setPlan(ORG_A.id, 'growth');
    const ideas = await post(CUSTOMER_A.id, '/org/ad-drafts/generate', {});
    expect(ideas.body.error?.code).not.toBe('not_entitled');
    const pages = await post(CUSTOMER_A.id, '/org/landing-pages/generate', {});
    expect(pages.body.error.code).toBe('not_entitled');
  });

  it('Pro may build landing pages', async () => {
    setPlan(ORG_A.id, 'pro');
    const pages = await post(CUSTOMER_A.id, '/org/landing-pages/generate', {});
    expect(pages.body.error?.code).not.toBe('not_entitled');
  });

  it('ignores any plan or capability the request claims', async () => {
    setPlan(ORG_A.id, 'starter');
    const res = await post(CUSTOMER_A.id, '/org/landing-pages/generate', {
      plan: 'agency',
      capabilities: ['LANDING_PAGE_BUILDER'],
    });
    expect(res.body.error.code).toBe('not_entitled');
  });

  it('a suspended organization keeps reading its data but loses every feature', async () => {
    setPlan(ORG_A.id, 'agency', 'suspended');
    expect((await get(CUSTOMER_A.id, '/org/campaigns')).status).toBe(200);
    const audit = await get(CUSTOMER_A.id, '/org/audit');
    expect(audit.status).toBe(403);
    expect(audit.body.error.message).toMatch(/subscription is not active/);
  });

  it('one organization’s plan never applies to another', async () => {
    setPlan(ORG_A.id, 'starter');
    setPlan(ORG_B.id, 'pro');
    const b = await post(CUSTOMER_B.id, '/org/landing-pages/generate', {});
    expect(b.body.error?.code).not.toBe('not_entitled');
    const a = await post(CUSTOMER_A.id, '/org/landing-pages/generate', {});
    expect(a.body.error.code).toBe('not_entitled');
  });
});

describe('approving changes that write to Google Ads', () => {
  it('Starter may propose and reject, but not approve', async () => {
    setPlan(ORG_A.id, 'starter');
    const id = await proposeBudget();
    expect(id).toEqual(expect.any(String));

    const approve = await post(CUSTOMER_A.id, `/org/approvals/${id}/decision`, {
      decision: 'approve',
    });
    expect(approve.status).toBe(403);
    expect(approve.body.error.code).toBe('not_entitled');
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect(ctx.campaigns.get(campaignA.id)?.daily_budget_micros).toBe(50_000_000);

    const reject = await post(CUSTOMER_A.id, `/org/approvals/${id}/decision`, {
      decision: 'reject',
    });
    expect(reject.status).toBe(200);
  });

  it('Growth may approve', async () => {
    setPlan(ORG_A.id, 'growth');
    const id = await proposeBudget();
    const res = await post(CUSTOMER_A.id, `/org/approvals/${id}/decision`, {
      decision: 'approve',
    });
    expect(res.status).toBe(200);
    expect(ctx.campaigns.get(campaignA.id)?.daily_budget_micros).toBe(60_000_000);
  });

  it('a change queued before a downgrade cannot be approved after it', async () => {
    setPlan(ORG_A.id, 'growth');
    const id = await proposeBudget();
    const downgrade = await put(ADMIN.id, `/admin/organizations/${ORG_A.id}/subscription`, {
      plan_id: 'starter',
      status: 'active',
    });
    expect(downgrade.status).toBe(200);

    const res = await post(CUSTOMER_A.id, `/org/approvals/${id}/decision`, {
      decision: 'approve',
    });
    expect(res.status).toBe(403);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('another organization’s request is still a 404, whatever the plan', async () => {
    setPlan(ORG_A.id, 'agency');
    const id = await proposeBudget();
    setPlan(ORG_B.id, 'agency');
    const res = await post(CUSTOMER_B.id, `/org/approvals/${id}/decision`, {
      decision: 'approve',
    });
    expect(res.status).toBe(404);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });
});

describe('numeric limits', () => {
  it('refuses AI requests once the period’s allowance is used', async () => {
    ctx.entitlementOverrides.push({
      id: '99999999-9999-4999-8999-000000000500',
      organization_id: ORG_A.id,
      kind: 'set_limit',
      capability: null,
      limit_key: 'maxAIUsage',
      limit_value: 1,
      starts_at: '2026-01-01T00:00:00.000Z',
      ends_at: null,
      reason: 'test',
      created_by: ADMIN.id,
      created_at: '2026-01-01T00:00:00.000Z',
    });
    ctx.usageEvents.push({
      id: crypto.randomUUID(),
      organization_id: ORG_A.id,
      feature: 'ai_question',
      units: 1,
      status: 'counted',
      expires_at: null,
      created_at: new Date().toISOString(),
    });
    const res = await post(CUSTOMER_A.id, '/org/approvals/ask', { message: 'hello' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('limit_reached');
    expect(res.body.error.message).toBe(
      'Your plan (Agency) allows 1 AI requests this period, and 1 is used.',
    );
    // Another organization's allowance is its own.
    const b = await post(CUSTOMER_B.id, '/org/approvals/ask', { message: 'hello' });
    expect(b.body.error?.code).not.toBe('limit_reached');
  });

  it('refuses an invitation past the team limit', async () => {
    setPlan(ORG_A.id, 'starter');
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    const res = await post(CUSTOMER_A.id, '/org/members/invite', { email: 'new@example.com' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('limit_reached');
    expect(ctx.inviteCalls).toEqual([]);
  });

  it('allows an invitation within the team limit', async () => {
    setPlan(ORG_A.id, 'growth');
    const res = await post(CUSTOMER_A.id, '/org/members/invite', { email: 'new@example.com' });
    expect(res.status).toBe(201);
  });

  it('refuses connecting a store when the limit is zero', async () => {
    setPlan(ORG_A.id, 'agency', 'suspended');
    const res = await post(CUSTOMER_A.id, '/org/connections/shopify/start', {
      shop: 'x.myshopify.com',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('limit_reached');
  });
});

describe('admin plans and overrides', () => {
  it('only admins may read or change plans', async () => {
    const path = `/admin/organizations/${ORG_A.id}`;
    expect((await get(CUSTOMER_A.id, `${path}/entitlements`)).status).toBe(403);
    expect(
      (await put(CUSTOMER_A.id, `${path}/subscription`, { plan_id: 'agency', status: 'active' }))
        .status,
    ).toBe(403);
    expect(
      (
        await post(CUSTOMER_A.id, `${path}/entitlement-overrides`, {
          kind: 'grant_capability',
          capability: 'API_ACCESS',
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    expect(ctx.subscriptions.get(ORG_A.id)?.plan_id).toBe('agency');
  });

  it('sets a plan for one organization only, and records it', async () => {
    const res = await put(ADMIN.id, `/admin/organizations/${ORG_B.id}/subscription`, {
      plan_id: 'starter',
      status: 'trialing',
    });
    expect(res.status).toBe(200);
    expect(res.body.entitlements).toMatchObject({ plan: 'starter', status: 'trialing' });
    expect(ctx.subscriptions.get(ORG_A.id)?.plan_id).toBe('agency');
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_B.id,
        actor_id: ADMIN.id,
        action: 'subscription.updated',
        metadata: {
          from: { plan: 'agency', status: 'active' },
          to: { plan: 'starter', status: 'trialing' },
          scheduled: null,
        },
      }),
    ]);
  });

  it('refuses a scheduled plan without a date, and an unknown organization', async () => {
    const half = await put(ADMIN.id, `/admin/organizations/${ORG_A.id}/subscription`, {
      plan_id: 'pro',
      status: 'active',
      scheduled_plan_id: 'starter',
    });
    expect(half.status).toBe(400);
    const unknown = await put(
      ADMIN.id,
      '/admin/organizations/33333333-3333-4333-8333-333333333333/subscription',
      { plan_id: 'pro', status: 'active' },
    );
    expect(unknown.status).toBe(404);
  });

  it('a granted capability and a raised limit apply to the next request; removing them undoes it', async () => {
    setPlan(ORG_A.id, 'starter');
    const base = `/admin/organizations/${ORG_A.id}/entitlement-overrides`;
    const grant = await post(ADMIN.id, base, {
      kind: 'grant_capability',
      capability: 'LANDING_PAGE_BUILDER',
      reason: 'Pilot customer',
    });
    expect(grant.status).toBe(201);
    const limit = await post(ADMIN.id, base, {
      kind: 'set_limit',
      limit_key: 'maxLandingPageBuilds',
      limit_value: 5,
      reason: 'Pilot customer',
    });
    expect(limit.status).toBe(201);

    const allowed = await post(CUSTOMER_A.id, '/org/landing-pages/generate', {});
    expect(allowed.body.error?.code).not.toBe('not_entitled');
    expect(allowed.body.error?.code).not.toBe('limit_reached');
    // The reason is an internal note: not in the activity log members read.
    expect(ctx.auditEntries.map((e) => e.metadata)).not.toContainEqual(
      expect.objectContaining({ reason: expect.anything() }),
    );

    expect((await del(ADMIN.id, `${base}/${grant.body.id}`)).status).toBe(204);
    const refused = await post(CUSTOMER_A.id, '/org/landing-pages/generate', {});
    expect(refused.body.error.code).toBe('not_entitled');
  });

  it('cannot remove one organization’s override through another', async () => {
    const created = await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/entitlement-overrides`, {
      kind: 'revoke_capability',
      capability: 'AI_ADVISOR',
      reason: 'x',
    });
    const res = await del(
      ADMIN.id,
      `/admin/organizations/${ORG_B.id}/entitlement-overrides/${created.body.id}`,
    );
    expect(res.status).toBe(404);
    expect(ctx.entitlementOverrides).toHaveLength(1);
  });

  it('a revoked capability is refused even on the biggest plan', async () => {
    await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/entitlement-overrides`, {
      kind: 'revoke_capability',
      capability: 'AI_ADVISOR',
      reason: 'Abuse review',
    });
    const res = await post(CUSTOMER_A.id, '/org/approvals/ask', { message: 'hello' });
    expect(res.body.error.code).toBe('not_entitled');
  });
});

describe('caching', () => {
  it('reuses a plan for a few seconds, then reads it again', async () => {
    let now = Date.parse('2026-06-15T12:00:00.000Z');
    ctx = await createTestContext({ entitlementCacheMs: 5000, now: () => now });
    ctx.subscriptionReads.length = 0;

    await get(CUSTOMER_A.id, '/org/audit');
    await get(CUSTOMER_A.id, '/org/audit');
    expect(ctx.subscriptionReads).toEqual([ORG_A.id]);

    // Changed outside this process: applies once the few seconds pass.
    setPlan(ORG_A.id, 'agency', 'suspended');
    expect((await get(CUSTOMER_A.id, '/org/audit')).status).toBe(200);
    now += 5001;
    expect((await get(CUSTOMER_A.id, '/org/audit')).status).toBe(403);
  });

  it('an admin change through the API applies at once', async () => {
    const now = Date.parse('2026-06-15T12:00:00.000Z');
    ctx = await createTestContext({ entitlementCacheMs: 5000, now: () => now });
    expect((await get(CUSTOMER_A.id, '/org/audit')).status).toBe(200);
    await put(ADMIN.id, `/admin/organizations/${ORG_A.id}/subscription`, {
      plan_id: 'agency',
      status: 'suspended',
    });
    expect((await get(CUSTOMER_A.id, '/org/audit')).status).toBe(403);
  });
});
