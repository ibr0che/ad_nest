import { randomBytes } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleAdsClient } from '../lib/googleAds';
import { createSecretBox } from '../lib/secretBox';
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

const REDIRECT_URI = 'http://localhost:4000/api/v1/connections/google-ads/callback';
const WEB = 'http://localhost:5173/settings/connections?google_ads=';
const box = createSecretBox(randomBytes(32).toString('base64'));

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
/** What the pretend Google answers; tests change these. */
let google: {
  token: { status: number; body: unknown };
  customers: { status: number; body: unknown };
  revoke: { status: number };
};
let googleCalls: Array<{ url: string; body: string; authorization: string | null }>;

const googleFetch = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  googleCalls.push({
    url,
    body: String(init?.body ?? ''),
    authorization: new Headers(init?.headers).get('Authorization'),
  });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  if (url === 'https://oauth2.googleapis.com/token')
    return json(google.token.status, google.token.body);
  if (url === 'https://oauth2.googleapis.com/revoke') return json(google.revoke.status, {});
  if (url === 'https://googleads.googleapis.com/v26/customers:listAccessibleCustomers') {
    return json(google.customers.status, google.customers.body);
  }
  throw new Error(`Unexpected request to ${url}`);
});

beforeEach(async () => {
  google = {
    token: { status: 200, body: { access_token: 'access-1', refresh_token: 'refresh-1' } },
    customers: { status: 200, body: { resourceNames: ['customers/1234567890'] } },
    revoke: { status: 200 },
  };
  googleCalls = [];
  googleFetch.mockClear();
  ctx = await createTestContext({
    googleAds: {
      client: createGoogleAdsClient({
        clientId: 'client-id',
        clientSecret: 'client-secret',
        fetch: googleFetch,
      }),
      box,
      redirectUri: REDIRECT_URI,
    },
  });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const start = async (userId: string) =>
  request(ctx.app)
    .post('/api/v1/org/connections/google_ads/start')
    .set(await as(userId));
const stateFor = async (userId: string) =>
  new URL((await start(userId)).body.url).searchParams.get('state')!;
/** Google's redirect, then the web app finishing it signed in as `userId`. */
const callback = async (query: Record<string, string>, userId: string = CUSTOMER_A.id) =>
  followConnectCallback(
    ctx,
    userId,
    await request(ctx.app).get('/api/v1/connections/google-ads/callback').query(query),
  );
const connect = async (userId: string) =>
  callback({ code: 'code-1', state: await stateFor(userId) }, userId);

describe('starting the Google Ads connection', () => {
  it('sends an owner to Google with offline access and an opaque state', async () => {
    const res = await start(CUSTOMER_A.id);
    expect(res.status).toBe(200);

    const url = new URL(res.body.url);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'client-id',
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/adwords',
      access_type: 'offline',
      prompt: 'consent',
    });
    const state = url.searchParams.get('state')!;
    expect(state).not.toContain(ORG_A.id);
    expect(res.body.url).not.toContain('client-secret');
  });

  it('is for owners only', async () => {
    for (const userId of [MEMBER_A.id, ADMIN.id]) {
      expect((await start(userId)).status).toBe(403);
    }
    expect((await request(ctx.app).post('/api/v1/org/connections/google_ads/start')).status).toBe(
      401,
    );
  });

  it('tells the page which providers can be connected', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org/connections')
      .set(await as(MEMBER_A.id));
    expect(res.body.connectable).toEqual(['google_ads']);
  });

  it('answers clearly when the server is not configured for Google Ads', async () => {
    const plain = await createTestContext();
    const res = await request(plain.app)
      .post('/api/v1/org/connections/google_ads/start')
      .set('Authorization', await plain.bearer(CUSTOMER_A.id));
    expect(res.status).toBe(409);
    const back = await request(plain.app).get('/api/v1/connections/google-ads/callback');
    expect(back.headers.location).toBe(`${WEB}failed`);
  });
});

describe('the callback from Google', () => {
  it('stores the connection with encrypted credentials and records it', async () => {
    const res = await connect(CUSTOMER_A.id);

    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`${WEB}connected`);
    expect(ctx.connections).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        provider: 'google_ads',
        status: 'connected',
        external_account_id: '1234567890',
        pending_account_ids: ['1234567890'],
        connected_by: CUSTOMER_A.id,
      }),
    ]);
    const stored = ctx.connectionCredentials.get(ctx.connections[0]!.id)!;
    expect(stored).not.toContain('refresh-1');
    expect(JSON.parse(box.decrypt(stored))).toEqual({ refresh_token: 'refresh-1' });
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'connection.connected',
        metadata: { provider: 'google_ads', accounts: 1 },
      }),
    ]);

    // The code is exchanged with the client secret, and the account list uses the access token.
    const token = googleCalls.find((call) => call.url.endsWith('/token'))!;
    expect(Object.fromEntries(new URLSearchParams(token.body))).toEqual({
      client_id: 'client-id',
      client_secret: 'client-secret',
      code: 'code-1',
      redirect_uri: REDIRECT_URI,
      grant_type: 'authorization_code',
    });
    expect(googleCalls.at(-1)?.authorization).toBe('Bearer access-1');
  });

  it('never returns the credentials through the API', async () => {
    await connect(CUSTOMER_A.id);
    const res = await request(ctx.app)
      .get('/api/v1/org/connections')
      .set(await as(MEMBER_A.id));
    expect(res.body.total).toBe(1);
    expect(JSON.stringify(res.body)).not.toMatch(/refresh|credential|v1\./);
  });

  it('leaves the account open when the sign-in reaches several', async () => {
    google.customers.body = { resourceNames: ['customers/111111', 'customers/222222'] };
    await connect(CUSTOMER_A.id);
    expect(ctx.connections[0]).toMatchObject({
      external_account_id: null,
      pending_account_ids: ['111111', '222222'],
    });
  });

  it('connecting again replaces the earlier connection', async () => {
    await connect(CUSTOMER_A.id);
    google.token.body = { access_token: 'access-2', refresh_token: 'refresh-2' };
    await connect(CUSTOMER_A.id);

    expect(ctx.connections).toHaveLength(1);
    const stored = ctx.connectionCredentials.get(ctx.connections[0]!.id)!;
    expect(JSON.parse(box.decrypt(stored))).toEqual({ refresh_token: 'refresh-2' });
  });

  it.each([
    ['a missing state', async () => ({ code: 'code-1' }), 'failed'],
    ['a made-up state', async () => ({ code: 'code-1', state: 'v1.a.b.c' }), 'failed'],
    [
      'a state from another server key',
      async () => ({
        code: 'code-1',
        state: createSecretBox(randomBytes(32).toString('base64')).encrypt(
          JSON.stringify({ organizationId: ORG_B.id, userId: CUSTOMER_B.id, expiresAt: 9e15 }),
        ),
      }),
      'failed',
    ],
    [
      'access refused at Google',
      async () => ({ error: 'access_denied', state: await stateFor(CUSTOMER_A.id) }),
      'denied',
    ],
  ])('stores nothing for %s', async (_name, query, outcome) => {
    const res = await callback(await query());
    expect(res.headers.location).toBe(`${WEB}${outcome}`);
    expect(ctx.connections).toHaveLength(0);
    expect(googleCalls).toHaveLength(0);
  });

  it('stores nothing at the callback itself and lets only the starter finish', async () => {
    const state = await stateFor(CUSTOMER_A.id);
    const raw = await request(ctx.app)
      .get('/api/v1/connections/google-ads/callback')
      .query({ code: 'code-1', state });
    expect(raw.status).toBe(303);
    expect(raw.headers['cache-control']).toBe('no-store');
    expect(new URL(raw.headers.location!).searchParams.get('finish')).toMatch(/^v1\./);
    expect(raw.headers.location).not.toContain('code-1');
    expect(ctx.connections).toHaveLength(0);

    // The link approved in another person's browser: they are signed in as themselves.
    for (const other of [CUSTOMER_B.id, MEMBER_A.id]) {
      const res = await callback({ code: 'code-1', state }, other);
      expect(res.headers.location).toBe(`${WEB}failed`);
    }
    expect(ctx.connections).toHaveLength(0);
    expect(googleCalls).toHaveLength(0);
  });

  it('rejects a state made for another provider', async () => {
    const other = box.encrypt(
      JSON.stringify({
        provider: 'meta_ads',
        organizationId: ORG_A.id,
        userId: CUSTOMER_A.id,
        expiresAt: Date.now() + 60_000,
      }),
    );
    const res = await callback({ code: 'code-1', state: other });
    expect(res.headers.location).toBe(`${WEB}failed`);
    expect(ctx.connections).toHaveLength(0);
  });

  it('rejects an expired state', async () => {
    const expired = box.encrypt(
      JSON.stringify({
        provider: 'google_ads',
        organizationId: ORG_A.id,
        userId: CUSTOMER_A.id,
        expiresAt: Date.now() - 1,
      }),
    );
    const res = await callback({ code: 'code-1', state: expired });
    expect(res.headers.location).toBe(`${WEB}failed`);
    expect(ctx.connections).toHaveLength(0);
  });

  it('stores nothing if the person stopped being an owner while at Google', async () => {
    const state = await stateFor(CUSTOMER_A.id);
    ctx.profiles.set(CUSTOMER_A.id, { ...CUSTOMER_A, org_role: 'member' });
    const res = await callback({ code: 'code-1', state });
    expect(res.headers.location).toBe(`${WEB}failed`);
    expect(ctx.connections).toHaveLength(0);
  });

  it.each([
    [
      'Google refuses the code',
      () => (google.token = { status: 400, body: { error: 'invalid_grant' } }),
      'failed',
    ],
    [
      'Google sends no refresh token',
      () => (google.token.body = { access_token: 'access-1' }),
      'failed',
    ],
    [
      'the account list fails',
      () => (google.customers = { status: 403, body: { error: {} } }),
      'failed',
    ],
    ['there are no Google Ads accounts', () => (google.customers.body = {}), 'no_accounts'],
  ])('stores nothing when %s', async (_name, arrange, outcome) => {
    arrange();
    const res = await connect(CUSTOMER_A.id);
    expect(res.headers.location).toBe(`${WEB}${outcome}`);
    expect(ctx.connections).toHaveLength(0);
    expect(ctx.auditEntries).toHaveLength(0);
  });
});

describe('choosing the account', () => {
  const choose = async (userId: string, customerId: unknown) =>
    request(ctx.app)
      .put('/api/v1/org/connections/google_ads/account')
      .set(await as(userId))
      .send({ customer_id: customerId } as object);

  beforeEach(async () => {
    google.customers.body = { resourceNames: ['customers/111111', 'customers/222222'] };
    await connect(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;
  });

  it('an owner can choose one of the reachable accounts', async () => {
    const res = await choose(CUSTOMER_A.id, '222222');
    expect(res.status).toBe(200);
    expect(res.body.external_account_id).toBe('222222');
    expect(ctx.auditEntries[0]).toMatchObject({
      action: 'connection.account_selected',
      metadata: { provider: 'google_ads', account: '222222' },
    });
  });

  it('refuses an account the connection cannot reach, a member, and another organization', async () => {
    expect((await choose(CUSTOMER_A.id, '333333')).status).toBe(400);
    expect((await choose(CUSTOMER_A.id, 'abc')).status).toBe(400);
    expect((await choose(MEMBER_A.id, '222222')).status).toBe(403);
    expect((await choose(CUSTOMER_B.id, '222222')).status).toBe(404);
    expect(ctx.connections[0]?.external_account_id).toBeNull();
  });
});

describe('disconnecting', () => {
  const disconnect = async (userId: string) =>
    request(ctx.app)
      .delete('/api/v1/org/connections/google_ads')
      .set(await as(userId));

  it('an owner can disconnect: the grant is revoked and the credentials are deleted', async () => {
    await connect(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;
    const res = await disconnect(CUSTOMER_A.id);

    expect(res.status).toBe(204);
    expect(ctx.connections).toHaveLength(0);
    expect(ctx.connectionCredentials.size).toBe(0);
    const revoke = googleCalls.find((call) => call.url.endsWith('/revoke'))!;
    expect(new URLSearchParams(revoke.body).get('token')).toBe('refresh-1');
    expect(ctx.auditEntries[0]).toMatchObject({ action: 'connection.disconnected' });
  });

  it('still deletes our copy when Google cannot be reached to revoke', async () => {
    await connect(CUSTOMER_A.id);
    google.revoke.status = 500;
    expect((await disconnect(CUSTOMER_A.id)).status).toBe(204);
    expect(ctx.connections).toHaveLength(0);
  });

  it('a member cannot, and one organization cannot disconnect another', async () => {
    await connect(CUSTOMER_A.id);
    expect((await disconnect(MEMBER_A.id)).status).toBe(403);
    expect((await disconnect(CUSTOMER_B.id)).status).toBe(409);
    expect(ctx.connections).toHaveLength(1);
  });
});

describe('secrets stay out of the logs', () => {
  it('a failed exchange is logged without the client secret or tokens', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'warn' }, { write: (line: string) => lines.push(line) });
    const client = createGoogleAdsClient({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      fetch: googleFetch,
    });
    google.token = { status: 400, body: { error: 'invalid_grant' } };
    await client
      .exchangeCode({ code: 'code-1', redirectUri: REDIRECT_URI })
      .catch((error) => logger.warn({ err: error }, 'failed'));
    expect(lines.join('')).toContain('invalid_grant');
    expect(lines.join('')).not.toMatch(/client-secret|code-1/);
  });
});
