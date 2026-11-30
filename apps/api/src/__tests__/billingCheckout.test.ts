import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanId } from '@adnest/shared';
import { createStripeClient, STRIPE_API_VERSION, stripeUrl } from '../lib/stripe';
import { ADMIN, CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

const PRICES = new Map<string, PlanId>([
  ['price_pro', 'pro'],
  ['price_starter', 'starter'],
  ['price_growth', 'growth'],
  ['price_growth_yearly', 'growth'],
]);

type Call = { url: string; method: string; headers: Record<string, string>; form: URLSearchParams };
let calls: Call[];
let subscriptionStatus: string;
let checkoutUrl: string;
let stripeRefuses: boolean;

const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
  calls.push({
    url,
    method: init.method ?? 'GET',
    headers: init.headers as Record<string, string>,
    form: new URLSearchParams(typeof init.body === 'string' ? init.body : ''),
  });
  if (stripeRefuses) {
    return new Response(JSON.stringify({ error: { message: 'No such price' } }), { status: 400 });
  }
  if (url.endsWith('/checkout/sessions')) {
    return new Response(
      JSON.stringify({ id: 'cs_test_1', object: 'checkout.session', url: checkoutUrl }),
    );
  }
  if (url.endsWith('/billing_portal/sessions')) {
    return new Response(JSON.stringify({ url: 'https://billing.stripe.com/p/session/test_1' }));
  }
  return new Response(
    JSON.stringify({
      id: 'sub_a',
      object: 'subscription',
      customer: 'cus_a',
      status: subscriptionStatus,
      items: { data: [] },
    }),
  );
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const getBilling = async (userId = CUSTOMER_A.id) =>
  request(ctx.app)
    .get('/api/v1/org/billing')
    .set(await as(userId));
const checkout = async (body: object, userId = CUSTOMER_A.id) =>
  request(ctx.app)
    .post('/api/v1/org/billing/checkout')
    .set(await as(userId))
    .send(body);
const portal = async (userId = CUSTOMER_A.id) =>
  request(ctx.app)
    .post('/api/v1/org/billing/portal')
    .set(await as(userId));

beforeEach(async () => {
  calls = [];
  subscriptionStatus = 'active';
  checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_1';
  stripeRefuses = false;
  fetchMock.mockClear();
  ctx = await createTestContext({
    stripe: {
      client: createStripeClient({
        secretKey: 'rk_test_key',
        webhookSecret: 'whsec_x',
        fetch: fetchMock as unknown as typeof fetch,
      }),
      pricePlans: PRICES,
    },
  });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

describe('GET /org/billing', () => {
  it('lists the plans that can be bought, cheapest first, for any member', async () => {
    const res = await getBilling(MEMBER_A.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      enabled: true,
      plans: ['starter', 'growth', 'pro'],
      can_manage: false,
      has_subscription: false,
    });
  });

  it('says when billing is not set up', async () => {
    const plain = await createTestContext();
    const res = await request(plain.app)
      .get('/api/v1/org/billing')
      .set({ Authorization: await plain.bearer(CUSTOMER_A.id) });
    expect(res.body).toEqual({
      enabled: false,
      plans: [],
      can_manage: false,
      has_subscription: false,
    });
  });

  it('reports a live subscription from the link and the plan row', async () => {
    ctx.stripeCustomers.set(ORG_A.id, {
      organization_id: ORG_A.id,
      stripe_customer_id: 'cus_a',
      stripe_subscription_id: 'sub_a',
    });
    expect((await getBilling()).body).toMatchObject({ can_manage: true, has_subscription: true });
    // Another organization sees nothing of it.
    expect((await getBilling(CUSTOMER_B.id)).body).toMatchObject({
      can_manage: false,
      has_subscription: false,
    });
  });
});

describe('POST /org/billing/checkout', () => {
  it('creates a Checkout page for the plan with the price chosen by the API', async () => {
    const res = await checkout({ plan: 'growth' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    const call = calls.at(-1)!;
    expect(call.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(call.method).toBe('POST');
    expect(call.headers).toMatchObject({
      Authorization: 'Bearer rk_test_key',
      'Stripe-Version': STRIPE_API_VERSION,
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    expect(Object.fromEntries(call.form)).toEqual({
      mode: 'subscription',
      // The first price listed for the plan.
      'line_items[0][price]': 'price_growth',
      'line_items[0][quantity]': '1',
      success_url: 'http://localhost:5173/settings/plan?billing=success',
      cancel_url: 'http://localhost:5173/settings/plan?billing=canceled',
      client_reference_id: ORG_A.id,
      'metadata[organization_id]': ORG_A.id,
      customer_email: CUSTOMER_A.email,
    });
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'billing.checkout_started',
      organization_id: ORG_A.id,
      actor_id: CUSTOMER_A.id,
      metadata: { plan: 'growth' },
    });
    // Starting a checkout changes no plan: only Stripe's webhook does.
    expect(ctx.subscriptions.get(ORG_A.id)?.plan_id).toBe('agency');
  });

  it('returns to the page the owner started from, and only to a page of the app', async () => {
    expect((await checkout({ plan: 'growth', return_to: '/app/approvals' })).status).toBe(200);
    expect(calls.at(-1)!.form.get('success_url')).toBe(
      'http://localhost:5173/app/approvals?billing=success',
    );
    for (const bad of [
      'https://evil.example.com',
      '//evil.example.com',
      '/app/../admin',
      '/login',
    ]) {
      expect((await checkout({ plan: 'growth', return_to: bad })).status).toBe(400);
    }
  });

  it('never takes a price or anything else from the caller', async () => {
    const res = await checkout({ plan: 'growth', price: 'price_pro' });
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('refuses a plan with no price (custom plans are arranged by hand)', async () => {
    const res = await checkout({ plan: 'agency' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/cannot be bought online/);
  });

  it('is for owners only', async () => {
    expect((await checkout({ plan: 'growth' }, MEMBER_A.id)).status).toBe(403);
    expect((await checkout({ plan: 'growth' }, ADMIN.id)).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses a second subscription, asking Stripe itself', async () => {
    ctx.stripeCustomers.set(ORG_A.id, {
      organization_id: ORG_A.id,
      stripe_customer_id: 'cus_a',
      stripe_subscription_id: 'sub_a',
    });
    const res = await checkout({ plan: 'pro' });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Manage billing/);
    expect(calls.map((c) => c.url)).toEqual(['https://api.stripe.com/v1/subscriptions/sub_a']);
  });

  it('reuses the existing customer once the old subscription has ended', async () => {
    subscriptionStatus = 'canceled';
    ctx.stripeCustomers.set(ORG_A.id, {
      organization_id: ORG_A.id,
      stripe_customer_id: 'cus_a',
      stripe_subscription_id: 'sub_a',
    });
    expect((await checkout({ plan: 'starter' })).status).toBe(200);
    const form = calls.at(-1)!.form;
    expect(form.get('customer')).toBe('cus_a');
    expect(form.get('customer_email')).toBeNull();
  });

  it('says plainly when Stripe refuses, and never sends people off Stripe', async () => {
    stripeRefuses = true;
    const refused = await checkout({ plan: 'growth' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/No such price/);
    expect(refused.body.error.message).not.toContain('rk_test_key');

    stripeRefuses = false;
    checkoutUrl = 'https://evil.example.com/pay';
    expect((await checkout({ plan: 'growth' })).status).toBe(409);
    expect(stripeUrl('https://checkout.stripe.com/x')).toBe('https://checkout.stripe.com/x');
    expect(stripeUrl('http://checkout.stripe.com/x')).toBeNull();
    expect(stripeUrl('https://stripe.com.evil.example/x')).toBeNull();
  });

  it('is refused when billing is not set up', async () => {
    const plain = await createTestContext();
    const res = await request(plain.app)
      .post('/api/v1/org/billing/checkout')
      .set({ Authorization: await plain.bearer(CUSTOMER_A.id) })
      .send({ plan: 'growth' });
    expect(res.status).toBe(409);
  });
});

describe('POST /org/billing/portal', () => {
  it('opens the portal for the organization’s own customer, and audits it', async () => {
    ctx.stripeCustomers.set(ORG_A.id, {
      organization_id: ORG_A.id,
      stripe_customer_id: 'cus_a',
      stripe_subscription_id: 'sub_a',
    });
    const res = await portal();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://billing.stripe.com/p/session/test_1' });
    expect(Object.fromEntries(calls.at(-1)!.form)).toEqual({
      customer: 'cus_a',
      return_url: 'http://localhost:5173/settings/plan',
    });
    expect(ctx.auditEntries.at(-1)).toMatchObject({ action: 'billing.portal_opened' });
  });

  it('needs a billing account, and never opens another organization’s', async () => {
    ctx.stripeCustomers.set(ORG_A.id, {
      organization_id: ORG_A.id,
      stripe_customer_id: 'cus_a',
      stripe_subscription_id: null,
    });
    const res = await portal(CUSTOMER_B.id);
    expect(res.status).toBe(409);
    expect(calls).toEqual([]);
    expect((await portal(MEMBER_A.id)).status).toBe(403);
  });
});
