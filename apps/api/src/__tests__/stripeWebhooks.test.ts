import { createHmac } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanId } from '@adnest/shared';
import { decidePlan } from '../billing/stripeWebhooks';
import { parseEnv, EnvValidationError } from '../config/env';
import {
  createStripeClient,
  parseSubscription,
  STRIPE_API_VERSION,
  verifyStripeSignature,
  type StripeSubscription,
} from '../lib/stripe';
import { CUSTOMER_A, CUSTOMER_B, ORG_A, ORG_B, createTestContext } from './helpers';

const SECRET = 'whsec_test_secret';
const NOW = Date.parse('2026-11-28T10:00:00.000Z');
const NOW_S = NOW / 1000;
const DAY = 24 * 60 * 60;
const PRICES: ReadonlyMap<string, PlanId> = new Map([
  ['price_starter', 'starter'],
  ['price_growth', 'growth'],
  ['price_pro', 'pro'],
]);

type Sub = {
  id: string;
  customer: string;
  status: string;
  price?: string;
  cancel_at_period_end?: boolean;
  cancel_at?: number | null;
  ended_at?: number | null;
  metadata?: Record<string, string>;
};

/** A subscription as Stripe's API returns it (2025-03-31.basil: periods on the items). */
const stripeJson = (s: Sub) => ({
  id: s.id,
  object: 'subscription',
  customer: s.customer,
  status: s.status,
  cancel_at_period_end: s.cancel_at_period_end ?? false,
  cancel_at: s.cancel_at ?? null,
  canceled_at: null,
  ended_at: s.ended_at ?? null,
  metadata: s.metadata ?? {},
  items: {
    object: 'list',
    data: [
      {
        id: 'si_1',
        object: 'subscription_item',
        price: { id: s.price ?? 'price_growth', object: 'price' },
        current_period_start: NOW_S - 10 * DAY,
        current_period_end: NOW_S + 20 * DAY,
      },
    ],
  },
});

let ctx: Awaited<ReturnType<typeof createTestContext>>;
let subscriptions: Map<string, Sub>;
let fetchMock: ReturnType<typeof vi.fn>;
let stripeDown: boolean;

function sign(body: string, t = NOW_S, secret = SECRET) {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

let eventSeq = 0;
function deliver(type: string, object: object, signature?: string, eventId?: string) {
  const body = JSON.stringify({
    id: eventId ?? `evt_${++eventSeq}`,
    object: 'event',
    type,
    created: NOW_S,
    livemode: false,
    data: { object },
  });
  return request(ctx.app)
    .post('/api/v1/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', signature ?? sign(body))
    .send(body);
}

const subscriptionEvent = (type: string, s: Sub) => deliver(type, stripeJson(s));

const checkout = (organizationId: string, customer: string, subscription: string | null) =>
  deliver('checkout.session.completed', {
    id: 'cs_1',
    object: 'checkout.session',
    mode: 'subscription',
    client_reference_id: organizationId,
    customer,
    subscription,
  });

const planOf = (organizationId: string) => ctx.subscriptions.get(organizationId);

beforeEach(async () => {
  subscriptions = new Map();
  stripeDown = false;
  fetchMock = vi.fn(async (url: string) => {
    if (stripeDown) throw new Error('connect ECONNREFUSED');
    const id = decodeURIComponent(url.split('/').pop()!);
    const s = subscriptions.get(id);
    return s
      ? new Response(JSON.stringify(stripeJson(s)), { status: 200 })
      : new Response(JSON.stringify({ error: { message: 'No such subscription' } }), {
          status: 404,
        });
  });
  ctx = await createTestContext({
    now: () => NOW,
    entitlementCacheMs: 60_000,
    stripe: {
      client: createStripeClient({
        secretKey: 'rk_test_key',
        webhookSecret: SECRET,
        fetch: fetchMock as unknown as typeof fetch,
      }),
      pricePlans: PRICES,
    },
  });
});

describe('verifyStripeSignature', () => {
  const body = Buffer.from('{"id":"evt_1"}');
  const header = (t: number, secret = SECRET) =>
    `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body.toString()}`).digest('hex')}`;

  it('accepts a fresh signature with the endpoint secret', () => {
    expect(verifyStripeSignature(body, header(NOW_S), SECRET, NOW_S)).toBe(true);
  });

  it('refuses another secret, a changed body, a missing header and an old timestamp', () => {
    expect(verifyStripeSignature(body, header(NOW_S, 'whsec_other'), SECRET, NOW_S)).toBe(false);
    expect(verifyStripeSignature(Buffer.from('{}'), header(NOW_S), SECRET, NOW_S)).toBe(false);
    expect(verifyStripeSignature(body, undefined, SECRET, NOW_S)).toBe(false);
    expect(verifyStripeSignature(body, header(NOW_S - 301), SECRET, NOW_S)).toBe(false);
    expect(verifyStripeSignature(body, header(NOW_S - 299), SECRET, NOW_S)).toBe(true);
  });

  it('accepts any matching v1 while a secret is rolled, and ignores other schemes', () => {
    const good = header(NOW_S).split(',')[1]!;
    const rolled = `t=${NOW_S},v1=${'0'.repeat(64)},${good}`;
    expect(verifyStripeSignature(body, rolled, SECRET, NOW_S)).toBe(true);
    const v0Only = `t=${NOW_S},${good.replace('v1=', 'v0=')}`;
    expect(verifyStripeSignature(body, v0Only, SECRET, NOW_S)).toBe(false);
  });
});

describe('decidePlan', () => {
  const sub = (over: Partial<StripeSubscription>): StripeSubscription => ({
    ...parseSubscription(stripeJson({ id: 'sub_1', customer: 'cus_1', status: 'active' }))!,
    ...over,
  });

  it.each([
    ['trialing', 'trialing'],
    ['active', 'active'],
    ['past_due', 'past_due'],
    ['unpaid', 'suspended'],
    ['paused', 'suspended'],
  ])('maps Stripe %s to %s, with the item period', (stripeStatus, status) => {
    const decision = decidePlan(sub({ status: stripeStatus }), PRICES, NOW_S);
    expect(decision).toEqual({
      write: true,
      row: expect.objectContaining({
        plan_id: 'growth',
        status,
        current_period_start: new Date((NOW_S - 10 * DAY) * 1000).toISOString(),
        current_period_end: new Date((NOW_S + 20 * DAY) * 1000).toISOString(),
        scheduled_plan_id: null,
        scheduled_change_at: null,
      }),
    });
  });

  it('keeps the plan until the end when set to cancel', () => {
    const atEnd = decidePlan(sub({ cancel_at_period_end: true }), PRICES, NOW_S);
    expect(atEnd).toMatchObject({
      row: {
        status: 'canceled',
        current_period_end: new Date((NOW_S + 20 * DAY) * 1000).toISOString(),
      },
    });
    const onDate = decidePlan(sub({ cancel_at: NOW_S + 5 * DAY }), PRICES, NOW_S);
    expect(onDate).toMatchObject({
      row: {
        status: 'canceled',
        current_period_end: new Date((NOW_S + 5 * DAY) * 1000).toISOString(),
      },
    });
  });

  it('ends the plan when the subscription has ended, and keeps end after start', () => {
    for (const status of ['canceled', 'incomplete_expired']) {
      const decision = decidePlan(sub({ status, ended_at: NOW_S - 20 * DAY }), PRICES, NOW_S);
      if (!decision.write) throw new Error('expected a write');
      expect(decision.row.status).toBe('canceled');
      expect(Date.parse(decision.row.current_period_end!)).toBeLessThanOrEqual(NOW);
      expect(Date.parse(decision.row.current_period_end!)).toBeGreaterThan(
        Date.parse(decision.row.current_period_start),
      );
    }
  });

  it('ignores an incomplete subscription, an unknown status and an unmapped price', () => {
    expect(decidePlan(sub({ status: 'incomplete' }), PRICES, NOW_S).write).toBe(false);
    expect(decidePlan(sub({ status: 'something_new' }), PRICES, NOW_S).write).toBe(false);
    const unmapped = sub({
      items: [{ price_id: 'price_other', current_period_start: 1, current_period_end: 2 }],
    });
    expect(decidePlan(unmapped, PRICES, NOW_S).write).toBe(false);
  });
});

describe('POST /api/v1/webhooks/stripe', () => {
  it('links the organization on checkout and sets its plan from Stripe', async () => {
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_pro',
    });
    const res = await checkout(ORG_A.id, 'cus_a', 'sub_a');
    expect(res.status).toBe(200);
    expect(ctx.stripeCustomers.get(ORG_A.id)).toEqual({
      organization_id: ORG_A.id,
      stripe_customer_id: 'cus_a',
      stripe_subscription_id: 'sub_a',
    });
    expect(planOf(ORG_A.id)).toMatchObject({ plan_id: 'pro', status: 'active', updated_by: null });
    // Read with the pinned version and the key, from Stripe itself.
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.stripe.com/v1/subscriptions/sub_a');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer rk_test_key',
      'Stripe-Version': STRIPE_API_VERSION,
    });
  });

  it('applies the plan at once, past the entitlement cache', async () => {
    const owner = await ctx.bearer(CUSTOMER_A.id);
    const before = await request(ctx.app)
      .get('/api/v1/org/entitlements')
      .set('Authorization', owner);
    expect(before.body.plan).toBe('agency');
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_starter',
    });
    await checkout(ORG_A.id, 'cus_a', 'sub_a');
    const after = await request(ctx.app)
      .get('/api/v1/org/entitlements')
      .set('Authorization', owner);
    expect(after.body.plan).toBe('starter');
  });

  it('reads the subscription again for every event, so order and repeats do not matter', async () => {
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_growth',
    });
    await checkout(ORG_A.id, 'cus_a', 'sub_a');
    // Stripe now says Pro; a late "created" event carrying the old Growth body arrives.
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_pro',
    });
    await subscriptionEvent('customer.subscription.created', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'incomplete',
      price: 'price_growth',
    });
    expect(planOf(ORG_A.id)?.plan_id).toBe('pro');
    await subscriptionEvent('customer.subscription.created', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'incomplete',
    });
    expect(planOf(ORG_A.id)?.plan_id).toBe('pro');
  });

  it('follows downgrades, cancellation and non-payment', async () => {
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_pro',
    });
    await checkout(ORG_A.id, 'cus_a', 'sub_a');

    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_starter',
    });
    await subscriptionEvent('customer.subscription.updated', subscriptions.get('sub_a')!);
    expect(planOf(ORG_A.id)).toMatchObject({ plan_id: 'starter', status: 'active' });

    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'unpaid',
      price: 'price_starter',
    });
    await subscriptionEvent('customer.subscription.updated', subscriptions.get('sub_a')!);
    expect(planOf(ORG_A.id)?.status).toBe('suspended');

    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'canceled',
      price: 'price_starter',
      ended_at: NOW_S - 60,
    });
    await subscriptionEvent('customer.subscription.deleted', subscriptions.get('sub_a')!);
    expect(planOf(ORG_A.id)).toMatchObject({ status: 'canceled' });
    const owner = await ctx.bearer(CUSTOMER_A.id);
    const res = await request(ctx.app).get('/api/v1/org/entitlements').set('Authorization', owner);
    expect(res.body.active).toBe(false);
  });

  it('links a customer through subscription metadata read from Stripe', async () => {
    subscriptions.set('sub_b', {
      id: 'sub_b',
      customer: 'cus_b',
      status: 'trialing',
      price: 'price_growth',
      metadata: { organization_id: ORG_B.id },
    });
    // The event body's metadata is not what counts: Stripe's current copy is.
    await subscriptionEvent('customer.subscription.created', {
      id: 'sub_b',
      customer: 'cus_b',
      status: 'trialing',
      metadata: { organization_id: ORG_A.id },
    });
    expect(ctx.stripeCustomers.get(ORG_B.id)?.stripe_customer_id).toBe('cus_b');
    expect(ctx.stripeCustomers.get(ORG_A.id)).toBeUndefined();
    expect(planOf(ORG_B.id)).toMatchObject({ plan_id: 'growth', status: 'trialing' });
  });

  it('ignores a subscription whose customer is not linked to any organization', async () => {
    subscriptions.set('sub_x', {
      id: 'sub_x',
      customer: 'cus_x',
      status: 'active',
      price: 'price_starter',
    });
    const res = await subscriptionEvent(
      'customer.subscription.updated',
      subscriptions.get('sub_x')!,
    );
    expect(res.status).toBe(200);
    expect(planOf(ORG_A.id)?.plan_id).toBe('agency');
    expect(planOf(ORG_B.id)?.plan_id).toBe('agency');
  });

  it('never moves a customer from one organization to another', async () => {
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_pro',
    });
    await checkout(ORG_A.id, 'cus_a', 'sub_a');
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_starter',
    });
    const res = await checkout(ORG_B.id, 'cus_a', 'sub_a');
    expect(res.status).toBe(200);
    expect(ctx.stripeCustomers.get(ORG_B.id)).toBeUndefined();
    expect(planOf(ORG_B.id)?.plan_id).toBe('agency');
    // Customer B's request for organization B's plan still changes nothing for B.
    const owner = await ctx.bearer(CUSTOMER_B.id);
    const b = await request(ctx.app).get('/api/v1/org/entitlements').set('Authorization', owner);
    expect(b.body.plan).toBe('agency');
  });

  it('refuses an organization id that does not exist', async () => {
    subscriptions.set('sub_a', { id: 'sub_a', customer: 'cus_a', status: 'active' });
    const res = await checkout('99999999-9999-4999-8999-999999999999', 'cus_a', 'sub_a');
    expect(res.status).toBe(200);
    expect(ctx.stripeCustomers.size).toBe(0);
  });

  it('keeps the controlling subscription when a second one is live', async () => {
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'active',
      price: 'price_pro',
    });
    await checkout(ORG_A.id, 'cus_a', 'sub_a');
    subscriptions.set('sub_a2', {
      id: 'sub_a2',
      customer: 'cus_a',
      status: 'active',
      price: 'price_starter',
    });
    await subscriptionEvent('customer.subscription.created', subscriptions.get('sub_a2')!);
    expect(planOf(ORG_A.id)?.plan_id).toBe('pro');

    // Once the first has ended, the live one takes over.
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'canceled',
      ended_at: NOW_S - 60,
    });
    await subscriptionEvent('customer.subscription.updated', subscriptions.get('sub_a2')!);
    expect(planOf(ORG_A.id)?.plan_id).toBe('starter');
    expect(ctx.stripeCustomers.get(ORG_A.id)?.stripe_subscription_id).toBe('sub_a2');
    // An old subscription's events no longer change the plan.
    await subscriptionEvent('customer.subscription.deleted', subscriptions.get('sub_a')!);
    expect(planOf(ORG_A.id)).toMatchObject({ plan_id: 'starter', status: 'active' });
  });

  it('leaves the plan alone while the first payment is due', async () => {
    subscriptions.set('sub_a', {
      id: 'sub_a',
      customer: 'cus_a',
      status: 'incomplete',
      price: 'price_starter',
    });
    await checkout(ORG_A.id, 'cus_a', 'sub_a');
    expect(ctx.stripeCustomers.get(ORG_A.id)?.stripe_subscription_id).toBeNull();
    expect(planOf(ORG_A.id)?.plan_id).toBe('agency');
  });

  it('refuses a bad signature, an old one and a body that is not an event', async () => {
    subscriptions.set('sub_a', { id: 'sub_a', customer: 'cus_a', status: 'active' });
    const body = JSON.stringify({
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: {} },
    });
    const wrong = await deliver('checkout.session.completed', {}, sign(body, NOW_S, 'whsec_other'));
    expect(wrong.status).toBe(400);
    const old = await request(ctx.app)
      .post('/api/v1/webhooks/stripe')
      .set('Stripe-Signature', sign(body, NOW_S - 600))
      .send(body);
    expect(old.status).toBe(400);
    const notEvent = await request(ctx.app)
      .post('/api/v1/webhooks/stripe')
      .set('Stripe-Signature', sign('{"hello":1}'))
      .send('{"hello":1}');
    expect(notEvent.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 500 when Stripe cannot be reached, so Stripe retries', async () => {
    stripeDown = true;
    const res = await checkout(ORG_A.id, 'cus_a', 'sub_a');
    expect(res.status).toBe(500);
    expect(planOf(ORG_A.id)?.plan_id).toBe('agency');
  });

  it('acknowledges events it does not use', async () => {
    const res = await deliver('invoice.paid', { id: 'in_1', object: 'invoice' });
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is not there when Stripe is not configured', async () => {
    const plain = await createTestContext();
    const res = await request(plain.app).post('/api/v1/webhooks/stripe').send('{}');
    // Not mounted: the path falls through to the signed-in API.
    expect(res.status).toBe(401);
  });
});

describe('Stripe settings', () => {
  const base = {
    SUPABASE_URL: 'https://abc.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    CORS_ORIGIN: 'http://localhost:5173',
  };

  it('reads the price list into plans', () => {
    const env = parseEnv({
      ...base,
      STRIPE_SECRET_KEY: 'rk_test_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_1',
      STRIPE_PRICE_PLANS: ' price_a=starter, price_b=pro ',
    });
    expect([...env.STRIPE_PRICE_PLANS!]).toEqual([
      ['price_a', 'starter'],
      ['price_b', 'pro'],
    ]);
  });

  it('stops on an unknown plan, a malformed entry or a partial setup', () => {
    const problems = (source: Record<string, string>) => {
      try {
        parseEnv({ ...base, ...source });
      } catch (error) {
        if (error instanceof EnvValidationError) return error.problems.join('\n');
      }
      return '';
    };
    const keys = { STRIPE_SECRET_KEY: 'rk_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' };
    expect(problems({ ...keys, STRIPE_PRICE_PLANS: 'price_a=platinum' })).toMatch(/unknown plan/);
    expect(problems({ ...keys, STRIPE_PRICE_PLANS: 'price_a' })).toMatch(/price_\.\.\.=plan/);
    expect(problems({ STRIPE_SECRET_KEY: 'rk_1' })).toMatch(/STRIPE_WEBHOOK_SECRET is missing/);
    expect(parseEnv(base).STRIPE_PRICE_PLANS).toBeUndefined();
  });
});
