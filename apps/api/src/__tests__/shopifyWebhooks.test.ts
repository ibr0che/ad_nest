import { createHmac, randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '@adnest/shared';
import { createSecretBox } from '../lib/secretBox';
import { createShopifyClient } from '../lib/shopify';
import { ORG_A, createTestContext } from './helpers';

const SECRET = 'shopify-client-secret';
const SHOP = 'my-store.myshopify.com';
const NOW = Date.parse('2026-11-28T10:00:00.000Z');

let ctx: Awaited<ReturnType<typeof createTestContext>>;

const store = (status: Connection['status'] = 'connected'): Connection => ({
  id: '11111111-0000-4000-8000-0000000000aa',
  organization_id: ORG_A.id,
  provider: 'shopify',
  status,
  external_account_id: SHOP,
  account_name: SHOP,
  pending_account_ids: [SHOP],
  account_options: [],
  login_account_id: null,
  connected_by: null,
  last_synced_at: null,
  connected_at: '2026-11-01T00:00:00.000Z',
  updated_at: '2026-11-01T00:00:00.000Z',
});

const sign = (body: string, secret = SECRET) =>
  createHmac('sha256', secret).update(body, 'utf8').digest('base64');

const deliver = (
  topic: string,
  payload: object,
  { shop = SHOP, signature }: { shop?: string; signature?: string } = {},
) => {
  const body = JSON.stringify(payload);
  return request(ctx.app)
    .post('/api/v1/webhooks/shopify')
    .set('Content-Type', 'application/json')
    .set('X-Shopify-Topic', topic)
    .set('X-Shopify-Shop-Domain', shop)
    .set('X-Shopify-Hmac-Sha256', signature ?? sign(body))
    .set('X-Shopify-Webhook-Id', 'delivery-1')
    .send(body);
};

const storeOrder = (externalId: string) =>
  ctx.repos.orders.upsertMany(
    ORG_A.id,
    [
      {
        source: 'shopify',
        external_id: externalId,
        name: '#1001',
        placed_at: '2026-11-20T00:00:00Z',
        source_updated_at: '2026-11-20T00:00:00Z',
        cancelled_at: null,
        test: false,
        currency: 'USD',
        financial_status: 'paid',
        subtotal_micros: 10_000_000,
        total_micros: 10_000_000,
        refunded_micros: 0,
        lines_complete: true,
        lines: [],
      },
    ],
    '2026-11-20T00:00:00Z',
  );

beforeEach(async () => {
  ctx = await createTestContext({
    now: () => NOW,
    shopify: {
      client: createShopifyClient({ clientId: 'id', clientSecret: SECRET, fetch: vi.fn() }),
      box: createSecretBox(randomBytes(32).toString('base64')),
      redirectUri: 'http://localhost:4000/api/v1/connections/shopify/callback',
      now: () => NOW,
    },
  });
  ctx.connections.push(store());
});

describe('Shopify webhooks', () => {
  it('refuses a webhook whose signature does not match, and changes nothing', async () => {
    const forged = await deliver('app/uninstalled', {}, { signature: sign('{}', 'wrong') });
    expect(forged.status).toBe(401);
    const unsigned = await request(ctx.app)
      .post('/api/v1/webhooks/shopify')
      .set('X-Shopify-Topic', 'app/uninstalled')
      .set('X-Shopify-Shop-Domain', SHOP)
      .send('{}');
    expect(unsigned.status).toBe(401);
    expect(ctx.connections[0]!.status).toBe('connected');
  });

  it('brings the store’s next sync forward on a new or changed order, once for a burst', async () => {
    await ctx.repos.jobs.ensure('shopify.sync', ORG_A.id, '2026-11-28T16:00:00.000Z');

    expect((await deliver('orders/create', { id: 1 })).status).toBe(200);
    expect(ctx.jobs[0]!.run_at).toBe('2026-11-28T10:01:00.000Z');
    // A later webhook does not push it back.
    await deliver('orders/updated', { id: 1 });
    expect(ctx.jobs).toHaveLength(1);
    expect(ctx.jobs[0]!.run_at).toBe('2026-11-28T10:01:00.000Z');
  });

  it('removes an order the store deleted', async () => {
    await storeOrder('gid://shopify/Order/450789469');
    await storeOrder('gid://shopify/Order/2');

    expect((await deliver('orders/delete', { id: 450789469 })).status).toBe(200);
    expect([...ctx.orders.values()].map((o) => o.external_id)).toEqual(['gid://shopify/Order/2']);
    // Anything that is not an order number is ignored.
    expect((await deliver('orders/delete', { id: '2 or 1=1' })).status).toBe(200);
    expect(ctx.orders.size).toBe(1);
  });

  it('marks the store as needing to be connected again when the app is uninstalled', async () => {
    expect((await deliver('app/uninstalled', { id: 1 })).status).toBe(200);
    expect(ctx.connections[0]!.status).toBe('error');
  });

  it('deletes the store’s data on shop/redact, but not if it was connected again', async () => {
    await storeOrder('gid://shopify/Order/1');
    await ctx.repos.products.upsertMany(
      ORG_A.id,
      [
        {
          source: 'shopify',
          external_id: 'gid://shopify/Product/1',
          title: 'Blue mug',
          status: 'active',
          currency: 'USD',
          price_micros: 1,
          total_inventory: 1,
          source_updated_at: null,
        },
      ],
      '2026-11-20T00:00:00Z',
    );
    const payload = { shop_id: 1, shop_domain: SHOP };

    await deliver('shop/redact', payload);
    expect(ctx.orders.size).toBe(1);
    expect(ctx.connections).toHaveLength(1);

    ctx.connections[0] = store('error');
    expect((await deliver('shop/redact', payload)).status).toBe(200);
    expect(ctx.orders.size).toBe(0);
    expect(ctx.products.size).toBe(0);
    expect(ctx.connections).toEqual([]);
  });

  it('clears the store from the admins’ store log on shop/redact, even once disconnected', async () => {
    const payload = { shop_id: 1, shop_domain: SHOP };
    const log = (organizationId: string) =>
      ctx.repos.shopifyStores.recordConnected({
        organization_id: organizationId,
        shop: SHOP,
        connected_by: '99999999-9999-4999-8999-000000000001',
        at: '2026-11-01T00:00:00.000Z',
      });
    const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
    await log(ORG_A.id);
    await log(OTHER_ORG);

    // Still connected to organization A: only the other organization's row goes.
    await deliver('shop/redact', payload);
    expect(ctx.shopifyStoreLog.map((row) => row.organization_id)).toEqual([ORG_A.id]);

    // No organization has the store any more: its row goes too.
    ctx.connections.length = 0;
    expect((await deliver('shop/redact', payload)).status).toBe(200);
    expect(ctx.shopifyStoreLog).toEqual([]);
  });

  it('acknowledges the customer privacy webhooks: no customer data is stored', async () => {
    for (const topic of ['customers/data_request', 'customers/redact']) {
      const res = await deliver(topic, {
        shop_domain: SHOP,
        customer: { id: 1, email: 'someone@example.com' },
        orders_to_redact: [1],
      });
      expect(res.status).toBe(200);
    }
    expect(ctx.orders.size).toBe(0);
  });

  it('answers 200 for a store no organization has, and for topics it does not use', async () => {
    expect((await deliver('orders/create', {}, { shop: 'other.myshopify.com' })).status).toBe(200);
    expect((await deliver('products/update', {})).status).toBe(200);
    expect(ctx.jobs).toEqual([]);
  });
});

describe('subscribing a store to webhooks', () => {
  it('subscribes to each topic not already sent to AdNest’s address', async () => {
    const calls: Array<{ query: string; variables: Record<string, unknown> }> = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as (typeof calls)[number];
      calls.push(body);
      const data = body.query.includes('webhookSubscriptions(')
        ? {
            webhookSubscriptions: {
              nodes: [
                { id: 'w1', topic: 'ORDERS_CREATE', uri: 'https://api.example.com/hook' },
                // Same topic, another address: does not count.
                { id: 'w2', topic: 'ORDERS_UPDATED', uri: 'https://old.example.com/hook' },
              ],
            },
          }
        : { webhookSubscriptionCreate: { webhookSubscription: { id: 'new' }, userErrors: [] } };
      return new Response(JSON.stringify({ data }), { status: 200 });
    });
    const client = createShopifyClient({ clientId: 'id', clientSecret: SECRET, fetch });

    const created = await client.ensureWebhooks({
      shop: SHOP,
      accessToken: 'token',
      uri: 'https://api.example.com/hook',
    });

    expect(created).toEqual(['ORDERS_UPDATED', 'ORDERS_DELETE', 'APP_UNINSTALLED']);
    expect(calls.slice(1).map((call) => call.variables)).toEqual(
      created.map((topic) => ({
        topic,
        webhookSubscription: { uri: 'https://api.example.com/hook' },
      })),
    );
  });

  it('verifies a signature over the exact bytes received', () => {
    const client = createShopifyClient({ clientId: 'id', clientSecret: SECRET, fetch: vi.fn() });
    const body = Buffer.from('{"id":1}');
    expect(client.verifyWebhook(body, sign('{"id":1}'))).toBe(true);
    // One byte different: refused.
    expect(client.verifyWebhook(Buffer.from('{"id":2}'), sign('{"id":1}'))).toBe(false);
    expect(client.verifyWebhook(body, undefined)).toBe(false);
    expect(client.verifyWebhook(body, 'not base64!')).toBe(false);
  });
});
