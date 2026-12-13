import { createHmac, randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '@adnest/shared';
import { createSecretBox } from '../lib/secretBox';
import { createStripeClient } from '../lib/stripe';
import { WEBHOOK_SYNC_DELAY_MS } from '../services/shopifyWebhooks';
import { ORG_A, ORG_B, createTestContext } from './helpers';

const SECRET = 'whsec_fakeendpointsecret';
const ACCOUNT = 'acct_1AdNest';
const NOW = Date.parse('2026-12-12T12:00:00.000Z');
const SECONDS = NOW / 1000;
const MINUTE = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

let ctx: Awaited<ReturnType<typeof createTestContext>>;

const start = (webhooks: boolean) =>
  createTestContext({
    now: () => NOW,
    stripe: {
      client: createStripeClient({
        clientId: 'ca_client1',
        secretKey: 'sk_test_fake',
        webhookSecret: webhooks ? SECRET : undefined,
        fetch: async () => {
          throw new Error('a webhook must not call Stripe');
        },
      }),
      box: createSecretBox(randomBytes(32).toString('base64')),
      redirectUri: 'https://api.example.com/api/integrations/stripe/callback',
      webhooks,
    },
  });

const account = (organizationId: string, overrides: Partial<Connection> = {}): Connection => ({
  id: crypto.randomUUID(),
  organization_id: organizationId,
  provider: 'stripe',
  status: 'connected',
  external_account_id: ACCOUNT,
  account_name: null,
  pending_account_ids: [],
  account_options: [],
  login_account_id: null,
  connected_by: null,
  last_synced_at: null,
  connected_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const sign = (body: string | Buffer, t: number = SECONDS, secret = SECRET) =>
  createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex');
const signed = (body: string | Buffer, t?: number) => `t=${t ?? SECONDS},v1=${sign(body, t)}`;
const event = (type: string, fields: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: 'evt_1',
    type,
    account: ACCOUNT,
    livemode: false,
    created: SECONDS,
    ...fields,
  });
const post = (body: string | Buffer, signature: string | null) => {
  const req = request(ctx.app)
    .post('/api/webhooks/stripe')
    .set('Content-Type', Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json');
  return (signature === null ? req : req.set('Stripe-Signature', signature)).send(body);
};
const deliver = (type: string, fields?: Record<string, unknown>) => {
  const body = event(type, fields);
  return post(body, signed(body));
};

beforeEach(async () => {
  ctx = await start(true);
  ctx.connections.push(account(ORG_A.id));
});

describe('the signature of a Stripe webhook', () => {
  const PAID = event('payment_intent.succeeded');
  const good = sign(PAID);

  it.each<[string, string]>([
    ['one signature', signed(PAID)],
    [
      'a second signature while the secret is replaced',
      `t=${SECONDS},v1=${'0'.repeat(64)},v1=${good}`,
    ],
    ['a time just inside the tolerance', signed(PAID, SECONDS - 300)],
  ])('accepts %s', async (_what, signature) => {
    const res = await post(PAID, signature);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(ctx.jobs).toHaveLength(1);
  });

  it.each<[string, string | null, string?]>([
    ['no header', null],
    ['an empty header', ''],
    ['no signature', `t=${SECONDS}`],
    ['no time', `v1=${good}`],
    ['a time that is not a number', `t=soon,v1=${good}`],
    ['a short signature', `t=${SECONDS},v1=${good.slice(0, 62)}`],
    ['a signature that is not hex', `t=${SECONDS},v1=${'z'.repeat(64)}`],
    ['a signature in capitals', `t=${SECONDS},v1=${good.toUpperCase()}`],
    ['another scheme', `t=${SECONDS},v0=${good}`],
    ['another secret', `t=${SECONDS},v1=${sign(PAID, SECONDS, 'whsec_other')}`],
    ['an altered body', signed(PAID), PAID.replace(ACCOUNT, 'acct_other')],
    ['another time than the signed one', `t=${SECONDS - 1},v1=${good}`],
    ['an old time', signed(PAID, SECONDS - 301)],
    ['a future time', signed(PAID, SECONDS + 301)],
    ['an oversized header', `${signed(PAID)},v0=${'a'.repeat(5000)}`],
  ])('refuses %s', async (_what, signature, body = PAID) => {
    const res = await post(body, signature);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: 'validation_error', message: 'Invalid signature' });
    expect(ctx.jobs).toEqual([]);
  });

  it('is checked on the bytes as they came, not as text', async () => {
    const body = Buffer.from([0x22, 0xff, 0xfe, 0x80, 0x22]);
    expect((await post(body, signed(body))).status).toBe(200);
    // The same text once decoded, but other bytes.
    const other = Buffer.from([0x22, 0xfe, 0xff, 0x81, 0x22]);
    expect(other.toString('utf8')).toBe(body.toString('utf8'));
    expect((await post(other, signed(body))).status).toBe(400);
  });

  it('is never reached on a server without a webhook secret', async () => {
    ctx = await start(false);
    expect((await post(PAID, signed(PAID))).status).toBe(404);
  });
});

describe('what a Stripe webhook does', () => {
  it.each([
    'payment_intent.succeeded',
    'charge.refunded',
    'charge.updated',
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
  ])('%s brings the sync forward, once however often it arrives', async (type) => {
    await ctx.repos.jobs.ensure('stripe.sync', ORG_A.id, iso(NOW + 360 * MINUTE));
    expect((await deliver(type)).status).toBe(200);
    expect((await deliver(type)).status).toBe(200);
    expect(ctx.jobs).toMatchObject([
      {
        kind: 'stripe.sync',
        organization_id: ORG_A.id,
        run_at: iso(NOW + WEBHOOK_SYNC_DELAY_MS),
      },
    ]);
  });

  it('waits until 15 minutes after the last sync', async () => {
    await ctx.repos.syncRuns.start({
      organization_id: ORG_A.id,
      connection_id: ctx.connections[0]!.id,
      provider: 'stripe',
      automatic: true,
      started_at: iso(NOW - 5 * MINUTE),
    });
    await deliver('charge.refunded');
    expect(ctx.jobs[0]!.run_at).toBe(iso(NOW + 10 * MINUTE));
  });

  it('gives every organization on the account its job', async () => {
    ctx.connections.push(account(ORG_B.id));
    await deliver('charge.updated');
    expect(ctx.jobs.map((job) => job.organization_id).sort()).toEqual([ORG_A.id, ORG_B.id]);
  });

  it.each<[string, string, Record<string, unknown>?]>([
    ['a failed payment', 'payment_intent.payment_failed'],
    ['a type AdNest does not know', 'constructor'],
    ['an event without an account', 'charge.updated', { account: undefined }],
    ['a malformed account', 'charge.updated', { account: [ACCOUNT] }],
    ['an account nobody connected', 'charge.updated', { account: 'acct_other' }],
    ['a live event on a test server', 'charge.updated', { livemode: true }],
    ['a live removal on a test server', 'account.application.deauthorized', { livemode: true }],
    ['a removal without an account', 'account.application.deauthorized', { account: undefined }],
    ['a removal without a time', 'account.application.deauthorized', { created: undefined }],
  ])('acknowledges %s and changes nothing', async (_what, type, fields) => {
    const before = structuredClone(ctx.connections);
    expect((await deliver(type, fields)).status).toBe(200);
    expect(ctx.jobs).toEqual([]);
    expect(ctx.connections).toEqual(before);
  });

  it.each(['null', '[]', '"text"', 'not json'])('acknowledges a signed body %s', async (body) => {
    expect((await post(body, signed(body))).status).toBe(200);
    expect(ctx.jobs).toEqual([]);
  });

  it('marks the connection when the app was removed, but not one made after that', async () => {
    ctx.connections.push(account(ORG_B.id, { connected_at: iso(NOW + 1000) }));
    expect((await deliver('account.application.deauthorized')).status).toBe(200);
    expect(ctx.connections.map((c) => c.status)).toEqual(['error', 'connected']);
    expect(ctx.jobs).toEqual([]);
    // Its later events no longer start a sync.
    await deliver('charge.updated');
    expect(ctx.jobs.map((job) => job.organization_id)).toEqual([ORG_B.id]);
  });

  it('answers 500 when AdNest failed, so Stripe sends it again', async () => {
    vi.spyOn(ctx.repos.jobs, 'runBy').mockRejectedValueOnce(new Error('secret database detail'));
    const res = await deliver('charge.updated');
    expect(res.status).toBe(500);
    expect(res.text).not.toContain('secret database detail');
    expect((await deliver('charge.updated')).status).toBe(200);
    expect(ctx.jobs).toHaveLength(1);
  });
});
