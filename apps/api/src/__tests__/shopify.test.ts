import { createHmac, randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSecretBox } from '../lib/secretBox';
import { createShopifyClient, normalizeShop } from '../lib/shopify';
import { createShopifyService } from '../services/shopifyService';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createTestContext,
} from './helpers';

const SHOP = 'my-store.myshopify.com';
const SECRET = 'shopify-secret';
const REDIRECT_URI = 'http://localhost:4000/api/v1/connections/shopify/callback';
const WEB = 'http://localhost:5173/app/connections?shopify=';
const box = createSecretBox(randomBytes(32).toString('base64'));

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
let clock: number;
/** What the pretend Shopify answers; tests change these. */
let shopify: {
  token: { status: number; body: unknown };
  /** One entry per page of products, in order. */
  pages: Array<{ status?: number; body: unknown }>;
};
let calls: Array<{ url: string; body: string; token: string | null }>;

const product = (id: number, title: string, extra: Record<string, unknown> = {}) => ({
  id: `gid://shopify/Product/${id}`,
  title,
  status: 'ACTIVE',
  totalInventory: 12,
  updatedAt: '2026-11-01T00:00:00Z',
  priceRangeV2: { minVariantPrice: { amount: '19.99', currencyCode: 'USD' } },
  ...extra,
});
const page = (nodes: unknown[], endCursor: string | null = null) => ({
  body: { data: { products: { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } } } },
});
const tokens = (n: number) => ({
  access_token: `access-${n}`,
  refresh_token: `refresh-${n}`,
  expires_in: 3600,
  refresh_token_expires_in: 7776000,
  scope: 'read_products',
});

const shopifyFetch = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  calls.push({
    url,
    body: String(init?.body ?? ''),
    token: new Headers(init?.headers).get('X-Shopify-Access-Token'),
  });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  if (url === `https://${SHOP}/admin/oauth/access_token`) {
    return json(shopify.token.status, shopify.token.body);
  }
  if (url === `https://${SHOP}/admin/api/2026-10/graphql.json`) {
    const next = shopify.pages.shift();
    if (!next) throw new Error('No more product pages prepared');
    return json(next.status ?? 200, next.body);
  }
  throw new Error(`Unexpected request to ${url}`);
});

beforeEach(async () => {
  clock = Date.parse('2026-11-23T10:00:00.000Z');
  shopify = { token: { status: 200, body: tokens(1) }, pages: [] };
  calls = [];
  shopifyFetch.mockClear();
  ctx = await createTestContext({
    shopify: {
      client: createShopifyClient({
        clientId: 'shopify-client',
        clientSecret: SECRET,
        fetch: shopifyFetch,
        now: () => clock,
      }),
      box,
      redirectUri: REDIRECT_URI,
      now: () => clock,
    },
  });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const start = async (userId: string, shop: unknown = 'my-store') =>
  request(ctx.app)
    .post('/api/v1/org/connections/shopify/start')
    .set(await as(userId))
    .send({ shop } as object);
const stateFor = async (userId: string) =>
  new URL((await start(userId)).body.url).searchParams.get('state')!;

/** Signs a callback query the way Shopify does. */
const signed = (query: Record<string, string>, secret = SECRET) => {
  const message = Object.keys(query)
    .sort()
    .map((key) => `${key}=${query[key]}`)
    .join('&');
  return { ...query, hmac: createHmac('sha256', secret).update(message).digest('hex') };
};
const callback = (query: Record<string, string>) =>
  request(ctx.app).get('/api/v1/connections/shopify/callback').query(query);
const connect = async (userId: string) =>
  callback(
    signed({ code: 'code-1', shop: SHOP, state: await stateFor(userId), timestamp: '1795000000' }),
  );
const sync = async (userId: string) =>
  request(ctx.app)
    .post('/api/v1/org/connections/shopify/sync')
    .set(await as(userId));
const listProducts = async (userId: string) =>
  request(ctx.app)
    .get('/api/v1/org/products')
    .set(await as(userId));
const storedTokens = () =>
  JSON.parse(box.decrypt(ctx.connectionCredentials.get(ctx.connections[0]!.id)!));

describe('normalizeShop', () => {
  it('accepts the usual ways of writing a store address', () => {
    for (const input of [
      'my-store',
      ' My-Store.myshopify.com ',
      'https://my-store.myshopify.com',
      'https://my-store.myshopify.com/admin/products?x=1',
    ]) {
      expect(normalizeShop(input)).toBe(SHOP);
    }
  });

  it('refuses anything that is not a myshopify.com store', () => {
    for (const input of [
      '',
      'evil.com',
      'my-store.myshopify.com.evil.com',
      'evil.com/my-store.myshopify.com',
      'my store',
      '-bad.myshopify.com',
      'a@b.myshopify.com',
    ]) {
      expect(normalizeShop(input)).toBeNull();
    }
  });
});

describe('starting the Shopify connection', () => {
  it('sends an owner to their own store with read-only product access', async () => {
    const res = await start(CUSTOMER_A.id);
    expect(res.status).toBe(200);

    const url = new URL(res.body.url);
    expect(url.origin + url.pathname).toBe(`https://${SHOP}/admin/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'shopify-client',
      scope: 'read_products',
      redirect_uri: REDIRECT_URI,
    });
    expect(res.body.url).not.toContain(SECRET);
    expect(url.searchParams.get('state')).not.toContain(ORG_A.id);
  });

  it('refuses an address that is not a Shopify store, so nobody is sent elsewhere', async () => {
    for (const shop of ['evil.com', 'my-store.myshopify.com.evil.com', '   ', 42]) {
      expect((await start(CUSTOMER_A.id, shop)).status).toBe(400);
    }
  });

  it('is for owners only, and says so when the server is not configured', async () => {
    for (const userId of [MEMBER_A.id, ADMIN.id]) {
      expect((await start(userId)).status).toBe(403);
    }
    const plain = await createTestContext();
    const res = await request(plain.app)
      .post('/api/v1/org/connections/shopify/start')
      .set('Authorization', await plain.bearer(CUSTOMER_A.id))
      .send({ shop: 'my-store' });
    expect(res.status).toBe(409);
  });

  it('tells the page that Shopify can be connected', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org/connections')
      .set(await as(MEMBER_A.id));
    expect(res.body.connectable).toEqual(['shopify']);
  });
});

describe('the callback from Shopify', () => {
  it('stores the connection with encrypted tokens and records it', async () => {
    const res = await connect(CUSTOMER_A.id);

    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`${WEB}connected`);
    expect(ctx.connections).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        provider: 'shopify',
        status: 'connected',
        external_account_id: SHOP,
        connected_by: CUSTOMER_A.id,
        last_synced_at: null,
      }),
    ]);
    const raw = ctx.connectionCredentials.get(ctx.connections[0]!.id)!;
    expect(raw).not.toMatch(/access-1|refresh-1/);
    expect(storedTokens()).toEqual({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      accessExpiresAt: clock + 3600 * 1000,
      refreshExpiresAt: clock + 7776000 * 1000,
    });
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'connection.connected',
        metadata: { provider: 'shopify', shop: SHOP },
      }),
    ]);
    // The code is exchanged for expiring tokens, with the secret, at the store itself.
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      client_id: 'shopify-client',
      client_secret: SECRET,
      code: 'code-1',
      expiring: '1',
    });
  });

  it('stores nothing without a valid Shopify signature', async () => {
    const state = await stateFor(CUSTOMER_A.id);
    const query = { code: 'code-1', shop: SHOP, state, timestamp: '1795000000' };
    const attempts = [
      { ...query, hmac: 'not-hex' },
      { ...query },
      signed(query, 'another-secret'),
      // Signed correctly, then altered afterwards.
      { ...signed(query), code: 'code-2' },
    ];
    for (const attempt of attempts) {
      const res = await callback(attempt);
      expect(res.headers.location).toBe(`${WEB}failed`);
    }
    expect(ctx.connections).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('stores nothing when the state is missing, forged, expired or for another store', async () => {
    const good = await stateFor(CUSTOMER_A.id);
    const base = { code: 'code-1', timestamp: '1795000000' };
    const forged = createSecretBox(randomBytes(32).toString('base64')).encrypt(
      JSON.stringify({
        organizationId: ORG_B.id,
        userId: CUSTOMER_B.id,
        shop: SHOP,
        expiresAt: clock + 60_000,
      }),
    );
    const attempts = [
      signed({ ...base, shop: SHOP }),
      signed({ ...base, shop: SHOP, state: forged }),
      // A valid state, but the redirect is for a different store.
      signed({ ...base, shop: 'other-store.myshopify.com', state: good }),
    ];
    for (const attempt of attempts) {
      expect((await callback(attempt)).headers.location).toBe(`${WEB}failed`);
    }

    clock += 11 * 60 * 1000;
    const expired = await callback(signed({ ...base, shop: SHOP, state: good }));
    expect(expired.headers.location).toBe(`${WEB}failed`);
    expect(ctx.connections).toHaveLength(0);
  });

  it('reports a refusal at Shopify as denied', async () => {
    const res = await callback({ shop: SHOP, state: await stateFor(CUSTOMER_A.id) });
    expect(res.headers.location).toBe(`${WEB}denied`);
    expect(ctx.connections).toHaveLength(0);
  });

  it('stores nothing if the person stopped being an owner, or Shopify refuses the code', async () => {
    const state = await stateFor(CUSTOMER_A.id);
    ctx.profiles.set(CUSTOMER_A.id, { ...CUSTOMER_A, org_role: 'member' });
    const demoted = await callback(
      signed({ code: 'code-1', shop: SHOP, state, timestamp: '1795000000' }),
    );
    expect(demoted.headers.location).toBe(`${WEB}failed`);

    ctx.profiles.set(CUSTOMER_A.id, { ...CUSTOMER_A });
    shopify.token = { status: 400, body: { error: 'invalid_request' } };
    expect((await connect(CUSTOMER_A.id)).headers.location).toBe(`${WEB}failed`);

    // A non-expiring token is not what this app is built for.
    shopify.token = { status: 200, body: { access_token: 'forever', scope: 'read_products' } };
    expect((await connect(CUSTOMER_A.id)).headers.location).toBe(`${WEB}failed`);
    expect(ctx.connections).toHaveLength(0);
  });
});

describe('syncing products', () => {
  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;
    calls.length = 0;
  });

  it('copies every page of products and records the sync', async () => {
    shopify.pages = [
      page([product(1, 'Blue mug'), product(2, 'Red mug', { status: 'DRAFT' })], 'cursor-1'),
      page([
        product(3, 'Poster', {
          totalInventory: null,
          priceRangeV2: { minVariantPrice: { amount: '5.0', currencyCode: 'EUR' } },
        }),
      ]),
    ];
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 3 });
    // The second request continues from the first page's cursor, with the access token.
    expect(calls.map((call) => JSON.parse(call.body).variables.after)).toEqual([null, 'cursor-1']);
    expect(calls.every((call) => call.token === 'access-1')).toBe(true);

    const listed = await listProducts(MEMBER_A.id);
    expect(listed.body.total).toBe(3);
    expect(listed.body.data[0]).toMatchObject({
      organization_id: ORG_A.id,
      source: 'shopify',
      external_id: 'gid://shopify/Product/1',
      title: 'Blue mug',
      status: 'active',
      currency: 'USD',
      price_micros: 19_990_000,
      total_inventory: 12,
    });
    expect(listed.body.data[1]).toMatchObject({
      title: 'Poster',
      currency: 'EUR',
      price_micros: 5_000_000,
      total_inventory: null,
    });
    expect(listed.body.data[2]).toMatchObject({ title: 'Red mug', status: 'draft' });

    expect(ctx.connections[0]?.last_synced_at).toBe('2026-11-23T10:00:00.000Z');
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'connection.synced',
        metadata: { provider: 'shopify', products: 3 },
      }),
    ]);
  });

  it('syncing again updates products and removes ones no longer in the store', async () => {
    shopify.pages = [page([product(1, 'Blue mug'), product(2, 'Red mug')])];
    await sync(CUSTOMER_A.id);
    const firstId = [...ctx.products.values()].find((p) => p.title === 'Blue mug')!.id;

    clock += 60_000;
    shopify.pages = [page([product(1, 'Blue mug, large')])];
    await sync(CUSTOMER_A.id);

    const listed = await listProducts(CUSTOMER_A.id);
    expect(listed.body.data.map((p: { title: string }) => p.title)).toEqual(['Blue mug, large']);
    // Same row, updated in place.
    expect(listed.body.data[0].id).toBe(firstId);
  });

  it('refreshes an expired access token and keeps the new refresh token', async () => {
    clock += 2 * 3600 * 1000;
    shopify.token.body = tokens(2);
    shopify.pages = [page([product(1, 'Blue mug')])];
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(200);
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      client_id: 'shopify-client',
      client_secret: SECRET,
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
    });
    expect(calls[1]?.token).toBe('access-2');
    expect(storedTokens()).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-2' });
  });

  it('asks for a reconnect when Shopify no longer accepts the refresh token', async () => {
    clock += 2 * 3600 * 1000;
    shopify.token = { status: 401, body: { error: 'invalid_request' } };
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Connect the store again/);
    expect(ctx.connections[0]?.status).toBe('error');
    expect(ctx.products.size).toBe(0);
  });

  it('changes nothing when Shopify fails part-way through', async () => {
    shopify.pages = [page([product(1, 'Blue mug'), product(2, 'Red mug')])];
    await sync(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;

    clock += 60_000;
    shopify.pages = [
      page([product(1, 'Blue mug')], 'cursor-1'),
      { status: 500, body: { errors: 'Internal error' } },
    ];
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(500);
    // The generic error never repeats what Shopify said.
    expect(JSON.stringify(res.body)).not.toMatch(/Internal error|myshopify/);
    expect(ctx.products.size).toBe(2);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('treats GraphQL errors in a 200 response as a failure', async () => {
    shopify.pages = [{ body: { errors: [{ message: 'Access denied for products field' }] } }];
    expect((await sync(CUSTOMER_A.id)).status).toBe(500);
    expect(ctx.products.size).toBe(0);
  });

  it('is for owners of the connected organization only', async () => {
    expect((await sync(MEMBER_A.id)).status).toBe(403);
    expect((await sync(ADMIN.id)).status).toBe(403);
    // Organization B has no Shopify connection of its own.
    expect((await sync(CUSTOMER_B.id)).status).toBe(409);
    expect(calls).toHaveLength(0);
  });
});

describe('automatic sync', () => {
  const service = () =>
    createShopifyService(ctx.repos, {
      client: createShopifyClient({
        clientId: 'shopify-client',
        clientSecret: SECRET,
        fetch: shopifyFetch,
        now: () => clock,
      }),
      box,
      redirectUri: REDIRECT_URI,
      logger: { warn: vi.fn() },
      now: () => clock,
    });
  const SIX_HOURS = 6 * 3600 * 1000;

  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;
    calls.length = 0;
  });

  it('syncs a store that has never synced, without an audit entry', async () => {
    shopify.pages = [page([product(1, 'Blue mug')])];
    expect(await service().syncDue(SIX_HOURS)).toEqual({ synced: 1, failed: 0 });

    expect(ctx.products.size).toBe(1);
    expect(ctx.connections[0]?.last_synced_at).toBe('2026-11-23T10:00:00.000Z');
    // The audit log records what people did; automatic runs are only logged.
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('leaves a recently synced store alone until the interval has passed', async () => {
    shopify.pages = [page([product(1, 'Blue mug')])];
    await service().syncDue(SIX_HOURS);
    calls.length = 0;

    clock += SIX_HOURS - 60_000;
    expect(await service().syncDue(SIX_HOURS)).toEqual({ synced: 0, failed: 0 });
    expect(calls).toHaveLength(0);

    clock += 2 * 60_000;
    shopify.token.body = tokens(2);
    shopify.pages = [page([product(1, 'Blue mug'), product(2, 'Red mug')])];
    expect(await service().syncDue(SIX_HOURS)).toEqual({ synced: 1, failed: 0 });
    expect(ctx.products.size).toBe(2);
  });

  it('skips a connection that needs attention, and survives a store that fails', async () => {
    ctx.connections[0] = { ...ctx.connections[0]!, status: 'error' };
    expect(await service().syncDue(SIX_HOURS)).toEqual({ synced: 0, failed: 0 });
    expect(calls).toHaveLength(0);

    ctx.connections[0] = { ...ctx.connections[0]!, status: 'connected' };
    shopify.pages = [{ status: 500, body: { errors: 'Internal error' } }];
    expect(await service().syncDue(SIX_HOURS)).toEqual({ synced: 0, failed: 1 });
    expect(ctx.products.size).toBe(0);
  });
});

describe('products and disconnecting', () => {
  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    shopify.pages = [page([product(1, 'Blue mug')])];
    await sync(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;
  });

  it('never shows one organization’s products to another', async () => {
    expect((await listProducts(CUSTOMER_B.id)).body).toEqual({ data: [], total: 0 });
    expect((await listProducts(ADMIN.id)).status).toBe(403);
    expect((await request(ctx.app).get('/api/v1/org/products')).status).toBe(401);
  });

  it('disconnecting deletes the tokens and the copied products, and is recorded', async () => {
    const res = await request(ctx.app)
      .delete('/api/v1/org/connections/shopify')
      .set(await as(CUSTOMER_A.id));

    expect(res.status).toBe(204);
    expect(ctx.connections).toHaveLength(0);
    expect(ctx.connectionCredentials.size).toBe(0);
    expect(ctx.products.size).toBe(0);
    expect(ctx.auditEntries[0]).toMatchObject({
      action: 'connection.disconnected',
      metadata: { provider: 'shopify' },
    });
  });

  it('a member cannot disconnect, and one organization cannot disconnect another', async () => {
    const del = async (userId: string) =>
      request(ctx.app)
        .delete('/api/v1/org/connections/shopify')
        .set(await as(userId));
    expect((await del(MEMBER_A.id)).status).toBe(403);
    expect((await del(CUSTOMER_B.id)).status).toBe(409);
    expect(ctx.connections).toHaveLength(1);
    expect(ctx.products.size).toBe(1);
  });
});
