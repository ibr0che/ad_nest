import { createHmac, randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSecretBox } from '../lib/secretBox';
import { createShopifyClient, normalizeShop } from '../lib/shopify';
import pino from 'pino';
import { createJobHandlers } from '../worker/jobs';
import { createWorker } from '../worker/runner';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createTestContext,
  followConnectCallback,
} from './helpers';

const SHOP = 'my-store.myshopify.com';
const SECRET = 'shopify-secret';
const REDIRECT_URI = 'http://localhost:4000/api/v1/connections/shopify/callback';
const WEB = 'http://localhost:5173/settings/connections?shopify=';
const box = createSecretBox(randomBytes(32).toString('base64'));

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
let clock: number;
/** What the pretend Shopify answers; tests change these. */
let shopify: {
  token: { status: number; body: unknown };
  /** One entry per page of products, in order. */
  pages: Array<{ status?: number; body: unknown }>;
  /** Pages of variants and of orders; an empty list answers with no rows. */
  variantPages: Array<{ status?: number; body: unknown }>;
  orderPages: Array<{ status?: number; body: unknown }>;
};
let calls: Array<{ url: string; body: string; token: string | null }>;
/** Every wait the client made before retrying a throttled request, in milliseconds. */
let sleeps: number[];

const product = (id: number, title: string, extra: Record<string, unknown> = {}) => ({
  id: `gid://shopify/Product/${id}`,
  title,
  handle: title.toLowerCase().replaceAll(' ', '-'),
  description: `About the ${title}.`,
  onlineStoreUrl: `https://shop.example/products/${title.toLowerCase().replaceAll(' ', '-')}`,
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
    const query = String((JSON.parse(String(init?.body)) as { query: string }).query);
    const empty = (field: string): { status?: number; body: unknown } => ({
      body: { data: { [field]: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } },
    });
    const next = query.includes('productVariants(')
      ? (shopify.variantPages.shift() ?? empty('productVariants'))
      : query.includes('orders(')
        ? (shopify.orderPages.shift() ?? empty('orders'))
        : shopify.pages.shift();
    if (!next) throw new Error('No more product pages prepared');
    return json(next.status ?? 200, next.body);
  }
  throw new Error(`Unexpected request to ${url}`);
});

beforeEach(async () => {
  clock = Date.parse('2026-11-23T10:00:00.000Z');
  shopify = {
    token: { status: 200, body: tokens(1) },
    pages: [],
    variantPages: [],
    orderPages: [],
  };
  calls = [];
  sleeps = [];
  shopifyFetch.mockClear();
  ctx = await createTestContext({
    shopify: {
      client: createShopifyClient({
        clientId: 'shopify-client',
        clientSecret: SECRET,
        fetch: shopifyFetch,
        now: () => clock,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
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
/** Shopify's redirect, as it arrives: it stores nothing and hands the web app a ticket. */
const redirect = (query: Record<string, string>) =>
  request(ctx.app).get('/api/v1/connections/shopify/callback').query(query);
/** The redirect, then the web app finishing it signed in as `finishedBy`. */
const callback = async (query: Record<string, string>, finishedBy: string = CUSTOMER_A.id) =>
  followConnectCallback(ctx, finishedBy, await redirect(query));
const connect = async (userId: string) =>
  callback(
    signed({ code: 'code-1', shop: SHOP, state: await stateFor(userId), timestamp: '1795000000' }),
    userId,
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
      scope: 'read_products,read_orders',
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

  it('stores nothing until the person who started it finishes it, signed in', async () => {
    const query = signed({
      code: 'code-1',
      shop: SHOP,
      state: await stateFor(CUSTOMER_A.id),
      timestamp: '1795000000',
    });
    // The redirect alone, in anybody's browser, links nothing.
    const arrived = await redirect(query);
    expect(arrived.status).toBe(303);
    expect(arrived.headers.location).toContain('/settings/connections?finish=');
    expect(arrived.headers.location).not.toContain('code-1');
    expect(ctx.connections).toHaveLength(0);
    expect(calls).toHaveLength(0);

    // Another organization's owner, a member and an admin cannot finish it.
    for (const userId of [CUSTOMER_B.id, MEMBER_A.id]) {
      expect((await callback(query, userId)).headers.location).toBe(`${WEB}failed`);
    }
    await callback(query, ADMIN.id);
    expect(ctx.connections).toHaveLength(0);
    expect(calls).toHaveLength(0);

    // A ticket is refused once it is over five minutes old, or when it is not ours.
    const finish = async (ticket: string) =>
      request(ctx.app)
        .post('/api/v1/org/connections/finish')
        .set(await as(CUSTOMER_A.id))
        .send({ ticket });
    expect((await finish('not-a-ticket')).status).toBe(400);
    expect(ctx.connections).toHaveLength(0);

    expect((await callback(query)).headers.location).toBe(`${WEB}connected`);
    expect(ctx.connections[0]).toMatchObject({ organization_id: ORG_A.id, provider: 'shopify' });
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
    const productReads = calls.filter((call) => call.body.includes('products('));
    expect(productReads.map((call) => JSON.parse(call.body).variables.after)).toEqual([
      null,
      'cursor-1',
    ]);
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
    // The address in the store, for matching the pages ads lead to.
    expect([...ctx.products.values()].find((p) => p.title === 'Blue mug')?.handle).toBe('blue-mug');
    expect([...ctx.products.values()].find((p) => p.title === 'Blue mug')).toMatchObject({
      description: 'About the Blue mug.',
      online_store_url: 'https://shop.example/products/blue-mug',
    });

    expect(ctx.connections[0]?.last_synced_at).toBe('2026-11-23T10:00:00.000Z');
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'connection.synced',
        metadata: { provider: 'shopify', products: 3, variants: 0, orders: 0 },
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

  it('refreshes once when two syncs need a new token at the same time', async () => {
    clock += 2 * 3600 * 1000;
    shopify.token.body = tokens(2);
    shopify.pages = [page([product(1, 'Blue mug')]), page([product(1, 'Blue mug')])];
    const [first, second] = await Promise.all([sync(CUSTOMER_A.id), sync(CUSTOMER_A.id)]);

    expect([first.status, second.status]).toEqual([200, 200]);
    // A second refresh with refresh-1 would retire refresh-2 and break the connection.
    expect(calls.filter((call) => call.url.endsWith('/admin/oauth/access_token'))).toHaveLength(1);
    expect(storedTokens()).toMatchObject({ refreshToken: 'refresh-2' });
    expect(ctx.connections[0]?.status).toBe('connected');
  });

  it('uses the tokens another process stored while its own refresh was refused', async () => {
    clock += 2 * 3600 * 1000;
    const connectionId = ctx.connections[0]!.id;
    // The other process refreshed first: refresh-1 is spent, and refresh-9 is stored.
    shopifyFetch.mockImplementationOnce(async () => {
      ctx.connectionCredentials.set(
        connectionId,
        box.encrypt(
          JSON.stringify({
            accessToken: 'access-9',
            refreshToken: 'refresh-9',
            accessExpiresAt: clock + 3600 * 1000,
            refreshExpiresAt: clock + 7776000 * 1000,
          }),
        ),
      );
      return new Response(JSON.stringify({ error: 'invalid_request' }), { status: 401 });
    });
    shopify.pages = [page([product(1, 'Blue mug')])];
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(200);
    expect(ctx.connections[0]?.status).toBe('connected');
    expect(storedTokens()).toMatchObject({ refreshToken: 'refresh-9' });
    expect(calls.at(-1)?.token).toBe('access-9');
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

  it('says so when Shopify refuses access to the store, instead of blaming the request', async () => {
    shopify.pages = [{ status: 403, body: { errors: 'Forbidden from this address' } }];
    const res = await sync(CUSTOMER_A.id);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Shopify refused AdNest’s access to this store/);
    // What Shopify said stays in the server log.
    expect(JSON.stringify(res.body)).not.toMatch(/Forbidden|myshopify/);
    expect(ctx.syncRuns.at(-1)).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/Shopify refused AdNest’s access/),
    });
    expect(ctx.products.size).toBe(0);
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

describe('automatic sync, run by the worker', () => {
  const SIX_HOURS = 6 * 3600 * 1000;
  const worker = () =>
    createWorker({
      repos: ctx.repos,
      logger: pino({ level: 'silent' }),
      now: () => clock,
      workerId: 'test-worker',
      handlers: createJobHandlers({
        repos: ctx.repos,
        logger: pino({ level: 'silent' }),
        env: {
          SHOPIFY_SYNC_INTERVAL_MINUTES: 360,
          GOOGLE_ADS_SYNC_INTERVAL_MINUTES: 0,
          STRIPE_SYNC_INTERVAL_MINUTES: 0,
        },
        shopify: {
          client: createShopifyClient({
            clientId: 'shopify-client',
            clientSecret: SECRET,
            fetch: shopifyFetch,
            now: () => clock,
            sleep: async (ms) => {
              sleeps.push(ms);
            },
          }),
          box,
          redirectUri: REDIRECT_URI,
          now: () => clock,
        },
      }),
    });

  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    ctx.clock.now = () => clock;
    ctx.auditEntries.length = 0;
    calls.length = 0;
  });

  it('syncs a store that has never synced, without an audit entry, and records the run', async () => {
    shopify.pages = [page([product(1, 'Blue mug')])];
    expect(await worker().tick()).toEqual({ ran: 1, failed: 0 });

    expect(ctx.products.size).toBe(1);
    expect(ctx.connections[0]?.last_synced_at).toBe('2026-11-23T10:00:00.000Z');
    // The audit log records what people did; automatic runs are only logged.
    expect(ctx.auditEntries).toHaveLength(0);
    expect(ctx.syncRuns).toMatchObject([
      { provider: 'shopify', automatic: true, status: 'succeeded', records: 1, error: null },
    ]);
    expect(ctx.jobs).toMatchObject([
      { kind: 'shopify.sync', organization_id: ORG_A.id, attempts: 0, locked_by: null },
    ]);
  });

  it('runs again only once the interval has passed', async () => {
    shopify.pages = [page([product(1, 'Blue mug')])];
    const w = worker();
    await w.tick();
    calls.length = 0;

    clock += SIX_HOURS - 60_000;
    expect(await w.tick()).toEqual({ ran: 0, failed: 0 });
    expect(calls).toHaveLength(0);

    clock += 2 * 60_000;
    shopify.token.body = tokens(2);
    shopify.pages = [page([product(1, 'Blue mug'), product(2, 'Red mug')])];
    expect(await w.tick()).toEqual({ ran: 1, failed: 0 });
    expect(ctx.products.size).toBe(2);
  });

  it('skips a store that needs connecting again', async () => {
    ctx.connections[0] = { ...ctx.connections[0]!, status: 'error' };
    expect(await worker().tick()).toEqual({ ran: 1, failed: 0 });
    expect(calls).toHaveLength(0);
    expect(ctx.syncRuns).toHaveLength(0);
  });

  it('retries a store that fails, after a minute, and records why', async () => {
    shopify.pages = [{ status: 500, body: { errors: 'Internal error' } }];
    const w = worker();
    expect(await w.tick()).toEqual({ ran: 1, failed: 1 });
    expect(ctx.products.size).toBe(0);
    expect(ctx.jobs[0]).toMatchObject({
      attempts: 1,
      last_error: 'Shopify refused the request. Try again later.',
      run_at: new Date(clock + 60_000).toISOString(),
    });
    expect(ctx.syncRuns[0]).toMatchObject({
      status: 'failed',
      error: 'Shopify refused the request. Try again later.',
    });

    shopify.pages = [page([product(1, 'Blue mug')])];
    clock += 60_000;
    expect(await w.tick()).toEqual({ ran: 1, failed: 0 });
    expect(ctx.products.size).toBe(1);
    expect(ctx.jobs[0]).toMatchObject({ attempts: 0, last_error: null });
  });

  it('does not keep retrying when only connecting the store again would help', async () => {
    shopify.pages = [page([product(1, 'Blue mug')])];
    shopify.orderPages = [
      { body: { errors: [{ message: 'Access denied', extensions: { code: 'ACCESS_DENIED' } }] } },
    ];
    expect(await worker().tick()).toEqual({ ran: 1, failed: 0 });
    expect(ctx.jobs[0]).toMatchObject({ attempts: 0, last_error: null });
    expect(ctx.syncRuns[0]).toMatchObject({ status: 'failed' });
  });

  it('removes the job once the store is disconnected', async () => {
    const w = worker();
    await w.schedule();
    ctx.connections.length = 0;
    expect(await w.tick()).toEqual({ ran: 1, failed: 0 });
    expect(ctx.jobs).toHaveLength(0);
  });
});

describe('variants, unit costs and orders', () => {
  const variant = (id: number, productId: number, extra: Record<string, unknown> = {}) => ({
    id: `gid://shopify/ProductVariant/${id}`,
    title: 'Default Title',
    sku: `SKU-${id}`,
    price: '19.99',
    inventoryQuantity: 7,
    updatedAt: '2026-11-01T00:00:00Z',
    product: { id: `gid://shopify/Product/${productId}` },
    inventoryItem: { tracked: true, unitCost: { amount: '8.50', currencyCode: 'USD' } },
    ...extra,
  });
  const variantPage = (nodes: unknown[], endCursor: string | null = null) => ({
    body: {
      data: {
        productVariants: { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } },
      },
    },
  });
  const money = (amount: string) => ({ shopMoney: { amount } });
  const line = (
    id: number,
    variantId: number | null,
    quantity = 2,
    currentQuantity = quantity,
  ) => ({
    id: `gid://shopify/LineItem/${id}`,
    sku: variantId === null ? null : `SKU-${variantId}`,
    quantity,
    currentQuantity,
    variant: variantId === null ? null : { id: `gid://shopify/ProductVariant/${variantId}` },
    originalUnitPriceSet: money('19.99'),
    discountedTotalSet: money(String(19.99 * quantity)),
  });
  const order = (id: number, extra: Record<string, unknown> = {}) => ({
    id: `gid://shopify/Order/${id}`,
    name: `#${1000 + id}`,
    createdAt: '2026-11-20T09:00:00Z',
    updatedAt: '2026-11-20T09:00:00Z',
    cancelledAt: null,
    test: false,
    currencyCode: 'USD',
    displayFinancialStatus: 'PAID',
    subtotalPriceSet: money('39.98'),
    totalPriceSet: money('44.98'),
    totalRefundedSet: money('0.0'),
    lineItems: { nodes: [line(id * 10, 11)], pageInfo: { hasNextPage: false } },
    ...extra,
  });
  const orderPage = (nodes: unknown[], endCursor: string | null = null) => ({
    body: { data: { orders: { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } } } },
  });
  const orderReads = () =>
    calls
      .filter((call) => call.body.includes('orders('))
      .map((call) => JSON.parse(call.body) as { query: string; variables: { query: string } });
  const stored = () => [...ctx.orders.values()];

  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    shopify.pages = [page([product(1, 'Blue mug'), product(2, 'Poster')])];
    calls.length = 0;
  });

  it('copies each variant SKU, price, stock and unit cost, under its product', async () => {
    shopify.variantPages = [
      variantPage([variant(11, 1)], 'v-1'),
      // No cost entered, stock not tracked; and a variant of a product AdNest does not have.
      variantPage([
        variant(21, 2, {
          inventoryItem: { tracked: false, unitCost: null },
          inventoryQuantity: null,
        }),
        variant(99, 404),
      ]),
    ];
    expect((await sync(CUSTOMER_A.id)).status).toBe(200);

    const blueMug = [...ctx.products.values()].find((p) => p.title === 'Blue mug')!;
    expect([...ctx.productVariants.values()]).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        product_id: blueMug.id,
        external_id: 'gid://shopify/ProductVariant/11',
        sku: 'SKU-11',
        price_micros: 19_990_000,
        unit_cost_micros: 8_500_000,
        currency: 'USD',
        inventory_tracked: true,
        inventory_quantity: 7,
      }),
      expect.objectContaining({
        external_id: 'gid://shopify/ProductVariant/21',
        // Not entered: unknown, never 0.
        unit_cost_micros: null,
        inventory_tracked: false,
        inventory_quantity: null,
      }),
    ]);
  });

  it('copies the last 60 days of orders, never asking for customer details', async () => {
    shopify.orderPages = [
      orderPage([order(1)], 'o-1'),
      orderPage([
        order(2, {
          test: true,
          totalRefundedSet: money('19.99'),
          lineItems: {
            nodes: [line(20, 11, 2, 1), line(21, null, 1)],
            pageInfo: { hasNextPage: true },
          },
        }),
      ]),
    ];
    expect((await sync(CUSTOMER_A.id)).status).toBe(200);

    // The first sync reads back 60 days from 2026-11-23.
    expect(orderReads()[0]!.variables.query).toBe('created_at:>=2026-09-24');
    expect(orderReads()[1]!.variables).toMatchObject({ after: 'o-1' });
    expect(orderReads()[0]!.query).not.toMatch(/customer|email|phone|address|billing|shipping/i);

    expect(stored()).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        external_id: 'gid://shopify/Order/1',
        name: '#1001',
        placed_at: '2026-11-20T09:00:00Z',
        test: false,
        currency: 'USD',
        financial_status: 'paid',
        subtotal_micros: 39_980_000,
        total_micros: 44_980_000,
        refunded_micros: 0,
        lines_complete: true,
        lines: [
          {
            external_id: 'gid://shopify/LineItem/10',
            variant_external_id: 'gid://shopify/ProductVariant/11',
            sku: 'SKU-11',
            quantity: 2,
            current_quantity: 2,
            unit_price_micros: 19_990_000,
            discounted_total_micros: 39_980_000,
          },
        ],
      }),
      expect.objectContaining({
        external_id: 'gid://shopify/Order/2',
        test: true,
        refunded_micros: 19_990_000,
        // It had more lines than one read returns.
        lines_complete: false,
        lines: [
          expect.objectContaining({ quantity: 2, current_quantity: 1 }),
          expect.objectContaining({ variant_external_id: null }),
        ],
      }),
    ]);
    expect(ctx.syncRuns.at(-1)).toMatchObject({ status: 'succeeded', records: 4 });
  });

  it('later reads only orders changed since the newest one, re-reading a day, and replaces them', async () => {
    shopify.orderPages = [orderPage([order(1)])];
    await sync(CUSTOMER_A.id);

    shopify.pages = [page([product(1, 'Blue mug'), product(2, 'Poster')])];
    shopify.orderPages = [
      orderPage([
        order(1, {
          updatedAt: '2026-11-22T12:00:00Z',
          totalRefundedSet: money('44.98'),
          lineItems: { nodes: [line(10, 11, 2, 0)], pageInfo: { hasNextPage: false } },
        }),
      ]),
    ];
    await sync(CUSTOMER_A.id);

    expect(orderReads().at(-1)!.variables.query).toBe('updated_at:>=2026-11-19');
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({
      refunded_micros: 44_980_000,
      lines: [expect.objectContaining({ current_quantity: 0 })],
    });
  });

  it('reads the whole 60 days again once a stored order has not been re-read for a week', async () => {
    shopify.orderPages = [orderPage([order(1)])];
    await sync(CUSTOMER_A.id);
    // The order was last read eight days ago; nothing marked it as changed since.
    for (const stored of ctx.orders.values()) stored.synced_at = '2026-11-15T00:00:00.000Z';

    shopify.pages = [page([product(1, 'Blue mug'), product(2, 'Poster')])];
    shopify.orderPages = [orderPage([order(1)])];
    await sync(CUSTOMER_A.id);

    expect(orderReads().at(-1)!.variables.query).toBe('created_at:>=2026-09-24');
    // Read again, so the next sync only asks for what changed.
    shopify.pages = [page([product(1, 'Blue mug'), product(2, 'Poster')])];
    shopify.orderPages = [orderPage([])];
    await sync(CUSTOMER_A.id);
    expect(orderReads().at(-1)!.variables.query).toMatch(/^updated_at:>=/);
  });

  it('keeps products and variants when the store has not allowed orders, and says to reconnect', async () => {
    shopify.variantPages = [variantPage([variant(11, 1)])];
    shopify.orderPages = [
      {
        body: {
          errors: [
            { message: 'Access denied for orders field.', extensions: { code: 'ACCESS_DENIED' } },
          ],
        },
      },
    ];
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(200);
    expect(ctx.products.size).toBe(2);
    expect(ctx.productVariants.size).toBe(1);
    expect(ctx.syncRuns.at(-1)).toMatchObject({
      status: 'failed',
      error:
        'The products were updated, but the orders were not: the store has to be connected again to let AdNest read orders.',
    });
  });

  it('waits and tries again when Shopify says it is too busy', async () => {
    shopify.pages = [
      {
        body: {
          errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
          extensions: {
            cost: {
              requestedQueryCost: 300,
              throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 100, restoreRate: 50 },
            },
          },
        },
      },
      page([product(1, 'Blue mug')]),
    ];
    expect((await sync(CUSTOMER_A.id)).status).toBe(200);

    // (300 - 100) / 50 = 4 seconds until the bucket holds enough.
    expect(sleeps).toEqual([4000]);
    expect(ctx.products.size).toBe(1);
  });

  it('disconnecting deletes the copied variants and orders too', async () => {
    shopify.variantPages = [variantPage([variant(11, 1)])];
    shopify.orderPages = [orderPage([order(1)])];
    await sync(CUSTOMER_A.id);
    await request(ctx.app)
      .delete('/api/v1/org/connections/shopify')
      .set(await as(CUSTOMER_A.id));

    expect(ctx.productVariants.size).toBe(0);
    expect(ctx.orders.size).toBe(0);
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

describe('the Shopify store log, for admins', () => {
  const disconnect = async (userId: string) =>
    request(ctx.app)
      .delete('/api/v1/org/connections/shopify')
      .set(await as(userId));
  const listStores = async (userId: string) =>
    request(ctx.app)
      .get('/api/v1/admin/shopify-stores')
      .set(await as(userId));

  it('records a store once Shopify confirms it, and keeps it after disconnecting', async () => {
    await start(CUSTOMER_A.id, 'never-finished');
    expect(ctx.shopifyStoreLog).toEqual([]);

    await connect(CUSTOMER_A.id);
    expect(ctx.shopifyStoreLog).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        shop: SHOP,
        times_connected: 1,
        last_connected_by: CUSTOMER_A.id,
        disconnected_at: null,
      }),
    ]);

    clock += 60_000;
    expect((await disconnect(CUSTOMER_A.id)).status).toBe(204);
    expect(ctx.shopifyStoreLog[0]!.disconnected_at).toBe(new Date(clock).toISOString());

    let res = await listStores(ADMIN.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      total: 1,
      data: [
        expect.objectContaining({
          shop: SHOP,
          organization_id: ORG_A.id,
          organization_name: ORG_A.name,
          status: 'disconnected',
        }),
      ],
    });

    clock += 60_000;
    await connect(CUSTOMER_A.id);
    expect(ctx.shopifyStoreLog).toHaveLength(1);
    expect(ctx.shopifyStoreLog[0]).toMatchObject({
      times_connected: 2,
      disconnected_at: null,
      last_connected_at: new Date(clock).toISOString(),
    });
    res = await listStores(ADMIN.id);
    expect(res.body.data[0].status).toBe('connected');
  });

  it('is for admins only', async () => {
    await connect(CUSTOMER_A.id);
    expect((await listStores(CUSTOMER_A.id)).status).toBe(403);
    expect((await listStores(MEMBER_A.id)).status).toBe(403);
    expect((await request(ctx.app).get('/api/v1/admin/shopify-stores')).status).toBe(401);
  });

  it('still connects the store when the log cannot be written', async () => {
    const spy = vi
      .spyOn(ctx.repos.shopifyStores, 'recordConnected')
      .mockRejectedValue(new Error('database down'));
    const res = await connect(CUSTOMER_A.id);
    expect(res.headers.location).toBe(`${WEB}connected`);
    expect(ctx.connections).toHaveLength(1);
    spy.mockRestore();
  });
});
