import { createHmac } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Campaign, EntitlementOverride, LimitKey, PlanId } from '@adnest/shared';
import { estimateCostMicros, meteredAiRuns } from '../billing/aiMetering';
import { checkAdSpendThreshold, overPlan } from '../billing/adSpend';
import { EnvValidationError, parseEnv } from '../config/env';
import { createEntitlementService } from '../entitlements/service';
import { AiError, type AiClient } from '../lib/ai';
import { createStripeClient } from '../lib/stripe';
import type { NewAiRun } from '../repositories/types';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createFakeRepos,
  createTestContext,
} from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

const generate = vi.fn<AiClient['generate']>();
const ai = {
  provider: 'openrouter',
  local: false,
  model: 'test-model',
  generate,
} as unknown as AiClient;
const PRICES = new Map([['test-model-1', { input: 0.1, output: 0.5 }]]);

const bearer = (userId: string) => ctx.bearer(userId);
const get = async (userId: string, path: string) =>
  request(ctx.app)
    .get(`/api/v1${path}`)
    .set({ Authorization: await bearer(userId) });
const post = async (userId: string, path: string, body: unknown = {}) =>
  request(ctx.app)
    .post(`/api/v1${path}`)
    .set({ Authorization: await bearer(userId) })
    .send(body as object);
const ask = (userId = CUSTOMER_A.id, message: unknown = 'how are my campaigns doing?') =>
  post(userId, '/org/approvals/ask', { message });

let overrideSeq = 0;
function setLimit(organizationId: string, key: LimitKey, value: number | null) {
  const override: EntitlementOverride = {
    id: `99999999-9999-4999-8999-${String(++overrideSeq).padStart(12, '0')}`,
    organization_id: organizationId,
    kind: 'set_limit',
    capability: null,
    limit_key: key,
    limit_value: value,
    starts_at: '2026-01-01T00:00:00.000Z',
    ends_at: null,
    reason: 'test',
    created_by: ADMIN.id,
    created_at: new Date(Date.now() + overrideSeq).toISOString(),
  };
  ctx.entitlementOverrides.push(override);
}

function setPlan(organizationId: string, plan: PlanId, status: 'active' | 'canceled' = 'active') {
  ctx.subscriptions.set(organizationId, {
    organization_id: organizationId,
    plan_id: plan,
    status,
    current_period_start: '2026-01-01T00:00:00.000Z',
    current_period_end: status === 'canceled' ? '2026-01-02T00:00:00.000Z' : null,
    scheduled_plan_id: null,
    scheduled_change_at: null,
    updated_by: null,
    updated_at: '2026-01-01T00:00:00.000Z',
  });
}

const counted = (organizationId: string) =>
  ctx.usageEvents
    .filter((e) => e.organization_id === organizationId && e.status === 'counted')
    .reduce((sum, e) => sum + e.units, 0);
const settledAll = () =>
  vi.waitFor(() => expect(ctx.usageEvents.filter((e) => e.status === 'reserved')).toEqual([]));

beforeEach(async () => {
  generate.mockReset();
  generate.mockImplementation(async () => ({
    output: { answer: 'All good.', proposals: [] } as never,
    model: 'test-model-1',
    usage: { input_tokens: 1000, output_tokens: 200 },
  }));
  ctx = await createTestContext({ ai: { ai }, aiPrices: PRICES });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  // The AI needs campaigns to talk about.
  await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
  await post(ADMIN.id, `/admin/organizations/${ORG_B.id}/sample-campaigns`);
});

describe('AI usage metering', () => {
  it('counts a delivered AI answer once, by feature, and records its cost', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    await settledAll();
    expect(counted(ORG_A.id)).toBe(1);
    expect(ctx.usageEvents[0]).toMatchObject({ feature: 'ai_question', status: 'counted' });
    expect(ctx.aiRuns.at(-1)).toMatchObject({
      provider: 'openrouter',
      feature: 'ai_question',
      status: 'succeeded',
      failure: null,
      // 1,000 × $0.10 + 200 × $0.50 per million tokens = $0.0002 = 200 micros.
      estimated_cost_micros: 200,
    });
    const plan = await get(CUSTOMER_A.id, '/org/entitlements');
    expect(plan.body.usage.maxAIUsage).toBe(1);
    expect(plan.body.usage_by_feature.ai_question).toBe(1);
    // The estimated cost is never in what customers are shown.
    expect(JSON.stringify(plan.body)).not.toContain('cost');
  });

  it('allows use below the limit and refuses at the limit, recording the attempt', async () => {
    setLimit(ORG_A.id, 'maxAIUsage', 2);
    expect((await ask()).status).toBe(200);
    await settledAll();
    expect((await ask()).status).toBe(200);
    await settledAll();
    const refused = await ask();
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('limit_reached');
    expect(refused.body.error.message).toMatch(/allows 2 AI requests this period, and 2 are used/);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(ctx.limitEvents).toContainEqual(
      expect.objectContaining({
        kind: 'limit_refused',
        limit_key: 'maxAIUsage',
        used: 2,
        limit_value: 2,
      }),
    );
  });

  it('refuses when already above the limit (a lowered limit)', async () => {
    for (let i = 0; i < 3; i++) await ask();
    await settledAll();
    setLimit(ORG_A.id, 'maxAIUsage', 1);
    expect((await ask()).status).toBe(403);
    expect(counted(ORG_A.id)).toBe(3);
  });

  it('lets simultaneous requests through only up to the limit', async () => {
    setLimit(ORG_A.id, 'maxAIUsage', 3);
    generate.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return {
        output: { answer: 'ok', proposals: [] } as never,
        model: 'test-model-1',
        usage: { input_tokens: 1, output_tokens: 1 },
      };
    });
    const tokens = await bearer(CUSTOMER_A.id);
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(ctx.app)
          .post('/api/v1/org/approvals/ask')
          .set({ Authorization: tokens })
          .send({ message: 'hello' }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 200)).toHaveLength(3);
    expect(statuses.filter((s) => s === 403)).toHaveLength(5);
    expect(generate).toHaveBeenCalledTimes(3);
    await settledAll();
    expect(counted(ORG_A.id)).toBe(3);
  });

  it('does not charge an AI provider failure, but records the failed run', async () => {
    generate.mockRejectedValue(new AiError('rate_limited', 'Too many requests'));
    const res = await ask();
    // The provider's rate limit is passed on as 429; any error response releases usage.
    expect(res.status).toBe(429);
    await settledAll();
    expect(counted(ORG_A.id)).toBe(0);
    expect(ctx.usageEvents[0]?.status).toBe('released');
    expect(ctx.aiRuns.at(-1)).toMatchObject({ status: 'failed', failure: 'rate_limited' });
  });

  it('does not charge a request refused before the AI runs', async () => {
    const res = await ask(CUSTOMER_A.id, '');
    expect(res.status).toBe(400);
    await settledAll();
    expect(counted(ORG_A.id)).toBe(0);
    expect(generate).not.toHaveBeenCalled();
  });

  it('keeps each organization’s usage apart', async () => {
    setLimit(ORG_A.id, 'maxAIUsage', 1);
    await ask(CUSTOMER_A.id);
    await settledAll();
    expect((await ask(CUSTOMER_A.id)).status).toBe(403);
    expect((await ask(CUSTOMER_B.id)).status).toBe(200);
    await settledAll();
    expect(counted(ORG_B.id)).toBe(1);
  });

  it('refuses metered features when the subscription has ended', async () => {
    setPlan(ORG_A.id, 'pro', 'canceled');
    const res = await ask();
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('not_entitled');
    expect(ctx.usageEvents).toEqual([]);
  });

  it('meters several units at once against every limit a feature uses (credits)', async () => {
    const fakes = createFakeRepos();
    const service = createEntitlementService(fakes.repos);
    fakes.entitlementOverrides.push({
      id: '99999999-9999-4999-8999-000000000900',
      organization_id: ORG_A.id,
      kind: 'set_limit',
      capability: null,
      limit_key: 'maxCreativeGenerations',
      limit_value: 4,
      starts_at: '2026-01-01T00:00:00.000Z',
      ends_at: null,
      reason: 'test',
      created_by: null,
      created_at: '2026-01-01T00:00:00.000Z',
    });
    const user = {
      id: CUSTOMER_A.id,
      role: 'customer',
      organizationId: ORG_A.id,
      orgRole: 'owner',
    } as never;
    const first = await service.reserve(user, 'creative_generation', 3);
    first.settle('counted');
    await vi.waitFor(() => expect(fakes.usageEvents[0]?.status).toBe('counted'));
    await expect(service.reserve(user, 'creative_generation', 3)).rejects.toMatchObject({
      status: 403,
    });
    // An AI question still fits: it uses only the AI limit.
    await expect(service.reserve(user, 'ai_question')).resolves.toBeDefined();
  });
});

describe('AI cost estimate', () => {
  it('prices tokens per million, and leaves an unpriced model unknown', () => {
    expect(estimateCostMicros(PRICES, 'test-model-1', 1_000_000, 0)).toBe(100_000);
    expect(estimateCostMicros(PRICES, 'other', 10, 10)).toBeNull();
  });

  it('fills in provider, feature and failure for every run', async () => {
    const runs: NewAiRun[] = [];
    const metered = meteredAiRuns(
      { insert: async (run: NewAiRun) => void runs.push(run) } as never,
      { provider: 'ollama', prices: new Map() },
    );
    const base = {
      organization_id: ORG_A.id,
      requested_by: null,
      model: 'qwen2.5:7b',
      input_tokens: 0,
      output_tokens: 0,
      proposals_created: 0,
      proposals_skipped: 0,
      summary: null,
      skipped: [],
    };
    await metered.insert({
      ...base,
      purpose: 'campaign_plan',
      status: 'failed',
      error: 'no_ad_groups',
    });
    await metered.insert({
      ...base,
      purpose: 'ad_drafts',
      status: 'failed',
      error: 'Something odd',
    });
    expect(runs[0]).toMatchObject({
      provider: 'ollama',
      feature: 'campaign_plan_generation',
      failure: 'no_ad_groups',
      estimated_cost_micros: null,
    });
    expect(runs[1]).toMatchObject({ feature: 'creative_generation', failure: 'unknown' });
  });

  it('reads AI_PRICES, allowing model names with : and /', () => {
    const base = {
      SUPABASE_URL: 'https://abc.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'k',
      CORS_ORIGIN: 'http://localhost:5173',
    };
    const env = parseEnv({ ...base, AI_PRICES: 'openai/gpt-oss-120b=0.1:0.5, qwen2.5:7b=0:0' });
    expect(env.AI_PRICES?.get('openai/gpt-oss-120b')).toEqual({ input: 0.1, output: 0.5 });
    expect(env.AI_PRICES?.get('qwen2.5:7b')).toEqual({ input: 0, output: 0 });
    expect(() => parseEnv({ ...base, AI_PRICES: 'model=abc' })).toThrow(EnvValidationError);
  });
});

describe('downgrades and resource limits', () => {
  it('marks an organization over a limit, keeps everything, and refuses adding more', async () => {
    // ORG_A has two team members (one disabled); the plan now allows one.
    setLimit(ORG_A.id, 'maxTeamMembers', 1);
    const plan = await get(CUSTOMER_A.id, '/org/entitlements');
    expect(plan.body.over_limit).toEqual(['maxTeamMembers']);
    const members = [...ctx.profiles.values()].filter((p) => p.organization_id === ORG_A.id);
    const invite = await post(CUSTOMER_A.id, '/org/members/invite', {
      email: 'new@example.com',
      full_name: 'New',
    });
    expect(invite.status).toBe(403);
    expect(invite.body.error.code).toBe('limit_reached');
    // Nobody was removed.
    expect([...ctx.profiles.values()].filter((p) => p.organization_id === ORG_A.id)).toHaveLength(
      members.length,
    );
  });

  it('never disconnects an account when the plan allows none', async () => {
    setPlan(ORG_A.id, 'pro', 'canceled');
    const before = await ctx.repos.connections.listByOrganization(ORG_A.id);
    await get(CUSTOMER_A.id, '/org/entitlements');
    expect(await ctx.repos.connections.listByOrganization(ORG_A.id)).toEqual(before);
  });
});

describe('ad spend thresholds', () => {
  const today = new Date().toISOString().slice(0, 10);

  async function spend(organizationId: string, micros: number, currency = 'USD') {
    const campaign: Campaign = {
      id: crypto.randomUUID(),
      organization_id: organizationId,
      source: 'google_ads',
      external_id: '123',
      name: 'Search',
      status: 'enabled',
      currency,
      daily_budget_micros: 50_000_000,
      spend_month_micros: micros,
      clicks_month: 0,
      conversions_month: 0,
      synced_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    ctx.campaigns.set(campaign.id, campaign);
    await ctx.repos.metricsDaily.replaceRange(
      organizationId,
      today,
      today,
      [
        {
          campaign_id: campaign.id,
          date: today,
          impressions: 10,
          clicks: 1,
          cost_micros: micros,
          conversions: 0,
          conversion_value_micros: 0,
        },
      ],
      new Date().toISOString(),
    );
    return campaign;
  }

  it('tells the customer and records it once, without touching the campaign', async () => {
    setPlan(ORG_A.id, 'starter'); // covers up to $5,000 a month
    const campaign = await spend(ORG_A.id, 6_000_000_000);
    const plan = await get(CUSTOMER_A.id, '/org/entitlements');
    expect(plan.body.ad_spend).toEqual({ micros: 6_000_000_000, currency: 'USD', over_plan: true });
    const attention = await get(CUSTOMER_A.id, '/org/attention');
    const item = attention.body.items.find(
      (i: { kind: string }) => i.kind === 'ad_spend_over_plan',
    );
    expect(item).toMatchObject({ review: 'plan', severity: 'warning' });
    expect(item.detail).toMatch(/never pauses/);

    const logger = { warn: vi.fn() };
    await checkAdSpendThreshold(ctx.repos, ORG_A.id, logger);
    await checkAdSpendThreshold(ctx.repos, ORG_A.id, logger);
    expect(ctx.limitEvents.filter((e) => e.kind === 'ad_spend_over_plan')).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(ctx.campaigns.get(campaign.id)!.status).toBe('enabled');
  });

  it('does not compare spend in another currency', async () => {
    setPlan(ORG_A.id, 'starter');
    await spend(ORG_A.id, 9_000_000_000, 'EUR');
    const plan = await get(CUSTOMER_A.id, '/org/entitlements');
    expect(plan.body.ad_spend.over_plan).toBeNull();
    expect(overPlan({ micros: 1, currency: 'EUR' }, 0)).toBeNull();
    expect(overPlan({ micros: 1, currency: 'USD' }, null)).toBe(false);
  });
});

describe('admin billing overview', () => {
  it('summarises plans, usage, cost and limit events for admins only', async () => {
    setLimit(ORG_A.id, 'maxAIUsage', 1);
    await ask();
    await settledAll();
    await ask();
    const res = await get(ADMIN.id, '/admin/billing?days=30');
    expect(res.status).toBe(200);
    expect(res.body.subscriptions).toContainEqual({ plan: 'agency', status: 'active', count: 2 });
    expect(res.body.usage_by_feature).toContainEqual({
      feature: 'ai_question',
      counted: 1,
      released: 0,
    });
    expect(res.body.ai_cost.estimated_cost_micros).toBe(200);
    expect(res.body.limit_events).toContainEqual({
      kind: 'limit_refused',
      limit_key: 'maxAIUsage',
      count: 1,
    });
    expect((await get(CUSTOMER_A.id, '/admin/billing')).status).toBe(403);
  });
});

describe('Stripe lifecycle', () => {
  const SECRET = 'whsec_lifecycle';
  const PRICE_PLANS = new Map<string, PlanId>([
    ['price_starter', 'starter'],
    ['price_growth', 'growth'],
    ['price_pro', 'pro'],
  ]);
  let stripeSub: { status: string; price: string; ended_at?: number | null };
  let fetchCalls = 0;
  let stripeFails = false;
  let seq = 0;

  const json = () => {
    const now = Math.floor(Date.now() / 1000);
    return {
      id: 'sub_life',
      object: 'subscription',
      customer: 'cus_life',
      status: stripeSub.status,
      cancel_at_period_end: false,
      cancel_at: null,
      ended_at: stripeSub.ended_at ?? null,
      metadata: { organization_id: ORG_A.id },
      items: {
        data: [
          {
            price: { id: stripeSub.price },
            current_period_start: now - 86_400,
            current_period_end: now + 29 * 86_400,
          },
        ],
      },
    };
  };

  function deliver(type = 'customer.subscription.updated', id = `evt_life${++seq}`) {
    const body = JSON.stringify({
      id,
      type,
      data: { object: { id: 'sub_life', object: 'subscription' } },
    });
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex');
    return request(ctx.app)
      .post('/api/v1/webhooks/stripe')
      .set('Stripe-Signature', `t=${t},v1=${v1}`)
      .set('Content-Type', 'application/json')
      .send(body);
  }

  beforeEach(async () => {
    stripeSub = { status: 'active', price: 'price_starter' };
    fetchCalls = 0;
    stripeFails = false;
    ctx = await createTestContext({
      ai: { ai },
      entitlementCacheMs: 60_000,
      stripe: {
        client: createStripeClient({
          secretKey: 'rk_test',
          webhookSecret: SECRET,
          fetch: (async () => {
            fetchCalls += 1;
            if (stripeFails) throw new Error('connect ECONNREFUSED');
            return new Response(JSON.stringify(json()), { status: 200 });
          }) as unknown as typeof fetch,
        }),
        pricePlans: PRICE_PLANS,
      },
    });
    ctx.subscriptions.delete(ORG_A.id);
    await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
  });

  const planNow = async () => (await get(CUSTOMER_A.id, '/org/entitlements')).body;

  it('a new Starter subscription, then upgrades to Growth and Pro, then a downgrade', async () => {
    expect((await deliver('customer.subscription.created')).status).toBe(200);
    expect((await planNow()).plan).toBe('starter');
    expect((await planNow()).capabilities).not.toContain('GOOGLE_ADS_WRITE');

    stripeSub.price = 'price_growth';
    await deliver();
    expect((await planNow()).capabilities).toContain('GOOGLE_ADS_WRITE');

    stripeSub.price = 'price_pro';
    await deliver();
    expect((await planNow()).capabilities).toContain('LANDING_PAGE_BUILDER');

    stripeSub.price = 'price_starter';
    await deliver();
    expect((await planNow()).plan).toBe('starter');

    expect(ctx.subscriptionChanges.map((c) => c.direction)).toEqual([
      'new',
      'upgrade',
      'upgrade',
      'downgrade',
    ]);
    expect(ctx.subscriptionChanges.every((c) => c.source === 'stripe' && c.billing_event_id)).toBe(
      true,
    );
  });

  it('cancel and expiry switch the plan off; past due keeps it', async () => {
    await deliver('customer.subscription.created');
    stripeSub.status = 'past_due';
    await deliver();
    expect((await planNow()).active).toBe(true);
    stripeSub.status = 'canceled';
    stripeSub.ended_at = Math.floor(Date.now() / 1000) - 60;
    await deliver('customer.subscription.deleted');
    expect((await planNow()).active).toBe(false);
    expect((await ask()).status).toBe(403);
    expect(ctx.subscriptionChanges.at(-1)).toMatchObject({
      direction: 'status',
      to_status: 'canceled',
    });
  });

  it('handles a repeated event once', async () => {
    await deliver('customer.subscription.created', 'evt_same');
    const again = await deliver('customer.subscription.created', 'evt_same');
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    expect(fetchCalls).toBe(1);
    expect(ctx.billingEvents.get('evt_same')).toMatchObject({ status: 'processed', attempts: 1 });
  });

  it('records a failed event and takes it again on the next delivery', async () => {
    stripeFails = true;
    expect((await deliver('customer.subscription.created', 'evt_retry')).status).toBe(500);
    expect(ctx.billingEvents.get('evt_retry')).toMatchObject({ status: 'failed' });
    expect(ctx.billingEvents.get('evt_retry')!.error).not.toContain('rk_test');
    stripeFails = false;
    expect((await deliver('customer.subscription.created', 'evt_retry')).status).toBe(200);
    expect(ctx.billingEvents.get('evt_retry')).toMatchObject({ status: 'processed', attempts: 2 });
    expect((await planNow()).plan).toBe('starter');
  });

  it('answers 409 while the same event is still being handled', async () => {
    ctx.billingEvents.set('evt_busy', {
      id: 'evt_busy',
      type: 'customer.subscription.updated',
      status: 'processing',
      organization_id: null,
      outcome: null,
      error: null,
      attempts: 1,
      received_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect((await deliver(undefined, 'evt_busy')).status).toBe(409);
    expect(fetchCalls).toBe(0);
  });

  it('refuses an invalid signature without recording anything', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/webhooks/stripe')
      .set('Stripe-Signature', `t=${Math.floor(Date.now() / 1000)},v1=${'a'.repeat(64)}`)
      .send('{"id":"evt_x","type":"customer.subscription.updated","data":{"object":{}}}');
    expect(res.status).toBe(400);
    expect(ctx.billingEvents.size).toBe(0);
  });

  it('records an admin plan change as such', async () => {
    const res = await request(ctx.app)
      .put(`/api/v1/admin/organizations/${ORG_B.id}/subscription`)
      .set({ Authorization: await bearer(ADMIN.id) })
      .send({ plan_id: 'growth', status: 'active' });
    expect(res.status).toBe(200);
    expect(ctx.subscriptionChanges.at(-1)).toMatchObject({
      organization_id: ORG_B.id,
      source: 'admin',
      direction: 'downgrade',
      changed_by: ADMIN.id,
    });
  });

  it('a customer cannot read another organization’s plan or billing', async () => {
    await deliver('customer.subscription.created');
    const b = await get(CUSTOMER_B.id, '/org/entitlements');
    expect(b.body.plan).toBe('agency');
    expect((await get(CUSTOMER_B.id, `/admin/organizations/${ORG_A.id}/entitlements`)).status).toBe(
      403,
    );
  });
});
