import { createHmac, randomBytes } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  metaAccountsResponseSchema,
  metaDataDeletionStatusSchema,
  metaInsightsResponseSchema,
  metaStatusSchema,
} from '@adnest/shared';
import { parseEnv } from '../config/env';
import { createMetaClient, metaErrorKind, parseSignedRequest } from '../lib/meta';
import { createSecretBox } from '../lib/secretBox';
import { decimalToMicros } from '../services/metaService';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  createTestContext,
  followConnectCallback,
} from './helpers';

const APP_SECRET = 'meta-app-secret-1';
const REDIRECT = 'https://api.example.com/api/integrations/meta/callback';
const WEB = 'http://localhost:5173/settings/connections?meta=';
const box = createSecretBox(randomBytes(32).toString('base64'));
const NOW = Date.parse('2026-12-04T12:00:00Z');

type Answer = { status: number; body: unknown } | 'unreachable';
type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
let logged: string[];
let calls: Array<{ method: string; url: URL }>;
/** What the pretend Meta answers, by request; tests change these. */
let meta: {
  code: Answer;
  longLived: Answer;
  permissions: Answer;
  adAccounts: Answer;
  adAccount: Answer;
  campaigns: Answer;
  insights: Answer;
  revoke: Answer;
  me: Answer;
};

const ok = (body: unknown): Answer => ({ status: 200, body });
const metaRefusal = (code: number, message = 'Refused', status = 400): Answer => ({
  status,
  body: { error: { message, type: 'OAuthException', code, fbtrace_id: 'trace' } },
});
const granted = (...names: string[]) =>
  ok({ data: names.map((permission) => ({ permission, status: 'granted' })) });
const ALL = ['ads_read', 'ads_management', 'business_management'];
const account = (id: string, name: string, status = 1) => ({
  id: `act_${id}`,
  account_id: id,
  name,
  currency: 'USD',
  timezone_name: 'America/New_York',
  account_status: status,
});

const metaFetch = vi.fn<typeof fetch>(async (input, init) => {
  const url = new URL(String(input));
  const method = init?.method ?? 'GET';
  calls.push({ method, url });
  const path = url.pathname.replace(/^\/v\d+\.\d+/, '');
  let answer: Answer;
  if (path === '/oauth/access_token') {
    answer =
      url.searchParams.get('grant_type') === 'fb_exchange_token' ? meta.longLived : meta.code;
  } else if (path === '/me/permissions') {
    answer = method === 'DELETE' ? meta.revoke : meta.permissions;
  } else if (path === '/me') answer = meta.me;
  else if (path === '/me/adaccounts') answer = meta.adAccounts;
  else if (/^\/act_\d+$/.test(path)) answer = meta.adAccount;
  else if (/^\/act_\d+\/campaigns$/.test(path)) answer = meta.campaigns;
  else if (/^\/act_\d+\/insights$/.test(path)) answer = meta.insights;
  else throw new Error(`Unexpected request to ${url.pathname}`);
  if (answer === 'unreachable') throw new TypeError(`fetch failed for ${url.toString()}`);
  return new Response(JSON.stringify(answer.body), { status: answer.status });
});

beforeEach(async () => {
  meta = {
    code: ok({ access_token: 'short-token', token_type: 'bearer', expires_in: 3600 }),
    longLived: ok({ access_token: 'long-token-1', token_type: 'bearer', expires_in: 5183944 }),
    permissions: granted(...ALL),
    adAccounts: ok({ data: [account('1001', 'Shop ads')] }),
    adAccount: ok(account('1001', 'Shop ads')),
    campaigns: ok({
      data: [
        {
          id: '2001',
          name: 'Winter boots',
          status: 'ACTIVE',
          effective_status: 'ACTIVE',
          objective: 'OUTCOME_SALES',
          daily_budget: '2500',
          created_time: '2026-11-01T10:00:00+0000',
        },
      ],
    }),
    insights: ok({
      data: [
        {
          campaign_id: '2001',
          campaign_name: 'Winter boots',
          spend: '5339.5',
          impressions: '361324',
          clicks: '1200',
          ctr: '0.33',
          cpc: '4.45',
          actions: [{ action_type: 'purchase', value: '12' }],
          date_start: '2026-11-04',
          date_stop: '2026-12-03',
        },
      ],
    }),
    revoke: ok({ success: true }),
    me: ok({ id: '5550001' }),
  };
  calls = [];
  logged = [];
  metaFetch.mockClear();
  ctx = await createTestContext({
    now: () => NOW,
    logger: pino({ level: 'debug' }, { write: (line: string) => logged.push(line) }),
    meta: {
      client: createMetaClient({ appId: 'app-1', appSecret: APP_SECRET, fetch: metaFetch }),
      box,
      redirectUri: REDIRECT,
      configId: 'config-9',
      now: () => NOW,
    },
  });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const get = async (path: string, userId: string) =>
  request(ctx.app)
    .get(path)
    .set(await as(userId));
const stateFor = async (userId: string) =>
  new URL((await get('/api/integrations/meta/connect', userId)).body.url).searchParams.get(
    'state',
  )!;
/** Meta's redirect, then the web app finishing it signed in as `userId`. */
const callback = async (query: Record<string, string>, userId: string = CUSTOMER_A.id) =>
  followConnectCallback(
    ctx,
    userId,
    await request(ctx.app).get('/api/integrations/meta/callback').query(query),
  );
const connect = async () => callback({ code: 'code-1', state: await stateFor(CUSTOMER_A.id) });
const metaConnection = () => ctx.connections.find((c) => c.provider === 'meta_ads');

describe('GET /api/integrations/meta/connect', () => {
  it("answers an owner with Meta's Login for Business dialog and an opaque state", async () => {
    const res = await get('/api/integrations/meta/connect', CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const url = new URL(res.body.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://www.facebook.com/v27.0/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('app-1');
    expect(url.searchParams.get('config_id')).toBe('config-9');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(url.searchParams.get('response_type')).toBe('code');
    const state = url.searchParams.get('state')!;
    expect(state).not.toContain(ORG_A.id);
    expect(JSON.parse(box.decrypt(state))).toMatchObject({
      organizationId: ORG_A.id,
      userId: CUSTOMER_A.id,
    });
    expect(res.body.url).not.toContain(APP_SECRET);
  });

  it('is the same route under /api/v1', async () => {
    const res = await get('/api/v1/integrations/meta/connect', CUSTOMER_A.id);
    expect(res.status).toBe(200);
  });

  it('refuses members, admins and anyone not signed in', async () => {
    expect((await get('/api/integrations/meta/connect', MEMBER_A.id)).status).toBe(403);
    expect((await get('/api/integrations/meta/connect', ADMIN.id)).status).toBe(403);
    expect((await request(ctx.app).get('/api/integrations/meta/connect')).status).toBe(401);
  });

  it('answers clearly when the server is not set up for Meta', async () => {
    const plain = await createTestContext();
    const res = await request(plain.app)
      .get('/api/integrations/meta/connect')
      .set('Authorization', await plain.bearer(CUSTOMER_A.id));
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Connecting Meta is not set up on this server');
    const back = await request(plain.app).get('/api/integrations/meta/callback');
    expect(back.headers.location).toBe(`${WEB}failed`);
    const list = await request(plain.app)
      .get('/api/v1/org/connections')
      .set('Authorization', await plain.bearer(CUSTOMER_A.id));
    expect(list.body.connectable).not.toContain('meta_ads');
    const configured = await get('/api/v1/org/connections', CUSTOMER_A.id);
    expect(configured.body.connectable).toContain('meta_ads');
  });
});

describe('GET /api/integrations/meta/callback', () => {
  it('stores a long-lived token encrypted, the permissions and expiry, and chooses the only account', async () => {
    const res = await connect();
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`${WEB}connected`);

    const connection = metaConnection()!;
    expect(connection).toMatchObject({
      organization_id: ORG_A.id,
      status: 'connected',
      external_account_id: '1001',
      account_name: 'Shop ads',
      connected_by: CUSTOMER_A.id,
    });
    const stored = await ctx.repos.connections.getCredentials(connection.id);
    expect(stored).not.toContain('long-token-1');
    expect(JSON.parse(box.decrypt(stored!))).toEqual({ access_token: 'long-token-1' });

    expect(ctx.metaGrants[0]).toMatchObject({
      connection_id: connection.id,
      granted_by: CUSTOMER_A.id,
      granted_scopes: ALL,
      access_token_expires_at: new Date(NOW + 5183944 * 1000).toISOString(),
    });
    expect(ctx.auditEntries).toContainEqual(
      expect.objectContaining({
        action: 'connection.connected',
        actor_id: CUSTOMER_A.id,
        metadata: { provider: 'meta_ads', accounts: 1 },
      }),
    );

    // The code was swapped with the registered address, then for a long-lived token.
    const exchange = calls.find((c) => c.url.searchParams.get('code') === 'code-1')!;
    expect(exchange.url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    const longLived = calls.find(
      (c) => c.url.searchParams.get('grant_type') === 'fb_exchange_token',
    )!;
    expect(longLived.url.searchParams.get('fb_exchange_token')).toBe('short-token');
    // Every call with a token proves the app secret.
    const withToken = calls.filter((c) => c.url.searchParams.has('access_token'));
    expect(withToken.length).toBeGreaterThan(0);
    for (const call of withToken) {
      const token = call.url.searchParams.get('access_token')!;
      expect(call.url.searchParams.get('appsecret_proof')).toBe(
        createHmac('sha256', APP_SECRET).update(token).digest('hex'),
      );
    }
    // Nothing secret reaches the log.
    const log = logged.join('\n');
    for (const secret of ['long-token-1', 'short-token', 'code-1', APP_SECRET]) {
      expect(log).not.toContain(secret);
    }
  });

  it('asks the owner to choose when the sign-in reaches several accounts', async () => {
    meta.adAccounts = ok({ data: [account('1001', 'Shop ads'), account('1002', 'Brand', 2)] });
    const res = await connect();
    expect(res.headers.location).toBe(`${WEB}choose_account`);
    expect(metaConnection()).toMatchObject({
      external_account_id: null,
      pending_account_ids: ['1001', '1002'],
    });
  });

  it('keeps the chosen account when connecting again while it is still active', async () => {
    meta.adAccounts = ok({ data: [account('1001', 'Shop ads'), account('1002', 'Brand')] });
    await connect();
    await request(ctx.app)
      .post('/api/integrations/meta/select-account')
      .set(await as(CUSTOMER_A.id))
      .send({ ad_account_id: '1002' });
    const again = await connect();
    expect(again.headers.location).toBe(`${WEB}connected`);
    expect(metaConnection()!.external_account_id).toBe('1002');
  });

  it('says denied when the owner cancels, and failed for a bad or missing state', async () => {
    const state = await stateFor(CUSTOMER_A.id);
    expect((await callback({ error: 'access_denied', state })).headers.location).toBe(
      `${WEB}denied`,
    );
    expect((await callback({ code: 'code-1', state: 'forged' })).headers.location).toBe(
      `${WEB}failed`,
    );
    expect((await callback({ code: 'code-1' })).headers.location).toBe(`${WEB}failed`);
    expect(metaConnection()).toBeUndefined();
  });

  it('stores nothing and withdraws the access when reading ads was not granted', async () => {
    meta.permissions = ok({
      data: [
        { permission: 'ads_read', status: 'declined' },
        { permission: 'ads_management', status: 'granted' },
        { permission: 'business_management', status: 'granted' },
      ],
    });
    expect((await connect()).headers.location).toBe(`${WEB}missing_permissions`);
    expect(metaConnection()).toBeUndefined();
    expect(
      calls.some((c) => c.method === 'DELETE' && c.url.pathname.endsWith('/me/permissions')),
    ).toBe(true);
  });

  it('needs only the permission to read ads', async () => {
    meta.permissions = ok({ data: [{ permission: 'ads_read', status: 'granted' }] });
    expect((await connect()).headers.location).toBe(`${WEB}connected`);
    const status = await get('/api/integrations/meta/status', CUSTOMER_A.id);
    expect(status.body.missing_permissions).toEqual([]);
  });

  it('stores nothing at the callback itself: it only hands the web app a ticket', async () => {
    const res = await request(ctx.app)
      .get('/api/integrations/meta/callback')
      .query({ code: 'code-1', state: await stateFor(CUSTOMER_A.id) });
    expect(res.status).toBe(303);
    expect(res.headers['cache-control']).toBe('no-store');
    const address = new URL(res.headers.location!);
    expect(address.origin + address.pathname).toBe('http://localhost:5173/settings/connections');
    // Sealed: the code Meta sent is not readable in the address.
    expect(address.searchParams.get('finish')).toMatch(/^v1\./);
    expect(res.headers.location).not.toContain('code-1');
    expect(metaConnection()).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it('lets only the person who started the connection finish it', async () => {
    // An owner's connect link approved in somebody else's browser: that person is signed in
    // as themselves (or not at all), so nothing is linked to the owner's organization.
    const state = await stateFor(CUSTOMER_A.id);
    for (const other of [CUSTOMER_B.id, MEMBER_A.id, ADMIN.id]) {
      const res = await callback({ code: 'code-1', state }, other);
      expect(res.headers.location).toBe(`${WEB}failed`);
    }
    expect(metaConnection()).toBeUndefined();
    expect(calls).toHaveLength(0);

    const signedOut = await request(ctx.app)
      .post('/api/v1/org/connections/finish')
      .send({ ticket: 'anything' });
    expect(signedOut.status).toBe(401);
  });

  it('refuses a ticket it did not make, and a state used as a ticket', async () => {
    const send = async (ticket: string) =>
      request(ctx.app)
        .post('/api/v1/org/connections/finish')
        .set(await as(CUSTOMER_A.id))
        .send({ ticket });
    expect((await send('forged')).status).toBe(400);
    expect((await send(await stateFor(CUSTOMER_A.id))).status).toBe(400);
    expect(metaConnection()).toBeUndefined();
  });

  it('withdraws the access and stores nothing when the sign-in has no ad accounts', async () => {
    meta.adAccounts = ok({ data: [] });
    expect((await connect()).headers.location).toBe(`${WEB}no_accounts`);
    expect(metaConnection()).toBeUndefined();
    expect(
      calls.some((c) => c.method === 'DELETE' && c.url.pathname.endsWith('/me/permissions')),
    ).toBe(true);
  });

  it('says failed when Meta refuses the code', async () => {
    meta.code = metaRefusal(100, 'This authorization code has expired.');
    expect((await connect()).headers.location).toBe(`${WEB}failed`);
    expect(metaConnection()).toBeUndefined();
  });
});

describe('Meta ad accounts', () => {
  beforeEach(async () => {
    meta.adAccounts = ok({ data: [account('1001', 'Shop ads'), account('1002', 'Closed', 101)] });
    await connect();
  });

  it('lists the accounts live for owners, with their status', async () => {
    const res = await get('/api/integrations/meta/accounts', CUSTOMER_A.id);
    expect(res.status).toBe(200);
    const { data } = metaAccountsResponseSchema.parse(res.body);
    expect(data).toEqual([
      expect.objectContaining({
        id: '1001',
        status_label: 'Active',
        usable: true,
        selected: false,
      }),
      expect.objectContaining({ id: '1002', status_label: 'Closed', usable: false }),
    ]);
    expect((await get('/api/integrations/meta/accounts', MEMBER_A.id)).status).toBe(403);
  });

  it('lets an owner choose an active account, audited', async () => {
    const res = await request(ctx.app)
      .post('/api/integrations/meta/select-account')
      .set(await as(CUSTOMER_A.id))
      .send({ ad_account_id: '1001' });
    expect(res.status).toBe(200);
    expect(metaStatusSchema.parse(res.body)).toMatchObject({
      ad_account_id: '1001',
      account_name: 'Shop ads',
    });
    expect(ctx.auditEntries).toContainEqual(
      expect.objectContaining({
        action: 'connection.account_selected',
        metadata: { provider: 'meta_ads', account: '1001' },
      }),
    );
  });

  it('refuses an inactive or unreachable account, a bad id and members', async () => {
    const choose = async (body: unknown, userId = CUSTOMER_A.id) =>
      request(ctx.app)
        .post('/api/integrations/meta/select-account')
        .set(await as(userId))
        .send(body as object);
    const closed = await choose({ ad_account_id: '1002' });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('meta_account_unavailable');
    expect(closed.body.error.message).toContain('"Closed"');
    const unknown = await choose({ ad_account_id: '9999' });
    expect(unknown.body.error.code).toBe('meta_account_unavailable');
    expect((await choose({ ad_account_id: 'act_1001' })).status).toBe(400);
    expect((await choose({ ad_account_id: '1001' }, MEMBER_A.id)).status).toBe(403);
    expect(metaConnection()!.external_account_id).toBeNull();
  });
});

describe('GET /api/meta/campaigns and /api/meta/insights', () => {
  beforeEach(async () => {
    await connect();
  });

  it("reads the chosen account's campaigns live for any member and records the read", async () => {
    const res = await get('/api/meta/campaigns', MEMBER_A.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ad_account_id: '1001',
      currency: 'USD',
      data: [{ id: '2001', name: 'Winter boots', daily_budget: '2500', lifetime_budget: null }],
    });
    expect(calls.some((c) => c.url.pathname === '/v27.0/act_1001/campaigns')).toBe(true);
    expect(metaConnection()!.last_synced_at).toBe(new Date(NOW).toISOString());
    const status = metaStatusSchema.parse(
      (await get('/api/integrations/meta/status', MEMBER_A.id)).body,
    );
    expect(status).toMatchObject({ connected: true, last_synced_at: new Date(NOW).toISOString() });
    expect(JSON.stringify(status)).not.toContain('long-token-1');
  });

  it('reads figures with spend in micros, and passes a date range', async () => {
    const res = await get(
      '/api/meta/insights?since=2026-11-01&until=2026-11-30&daily=true',
      MEMBER_A.id,
    );
    expect(res.status).toBe(200);
    const body = metaInsightsResponseSchema.parse(res.body);
    expect(body.data[0]).toEqual({
      campaign_id: '2001',
      campaign_name: 'Winter boots',
      date_start: '2026-11-04',
      date_stop: '2026-12-03',
      spend_micros: 5_339_500_000,
      impressions: 361324,
      clicks: 1200,
      ctr: 0.33,
      cpc: 4.45,
      actions: [{ action_type: 'purchase', value: 12 }],
    });
    const call = calls.find((c) => c.url.pathname === '/v27.0/act_1001/insights')!;
    expect(JSON.parse(call.url.searchParams.get('time_range')!)).toEqual({
      since: '2026-11-01',
      until: '2026-11-30',
    });
    expect(call.url.searchParams.get('time_increment')).toBe('1');
    expect(call.url.searchParams.get('level')).toBe('campaign');
  });

  it('uses last_30d by default and refuses bad queries', async () => {
    await get('/api/meta/insights', MEMBER_A.id);
    const call = calls.find((c) => c.url.pathname === '/v27.0/act_1001/insights')!;
    expect(call.url.searchParams.get('date_preset')).toBe('last_30d');
    for (const query of [
      'since=2026-11-01',
      'date_preset=lifetime',
      'since=2026-11-30&until=2026-11-01',
      'since=2020-01-01&until=2020-02-01',
      'date_preset=last_7d&since=2026-11-01&until=2026-11-02',
      'until=2027-01-01&since=2026-12-01',
      'extra=1',
    ]) {
      expect((await get(`/api/meta/insights?${query}`, MEMBER_A.id)).status, query).toBe(400);
    }
  });

  it('asks for an account first when none is chosen', async () => {
    await ctx.repos.connections.setAccount(metaConnection()!.id, {
      external_account_id: null,
      account_name: null,
      login_account_id: null,
    });
    const res = await get('/api/meta/campaigns', MEMBER_A.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('meta_account_unavailable');
  });

  it('says the sign-in expired when Meta refuses the token, and marks the connection', async () => {
    meta.adAccount = metaRefusal(190, 'Error validating access token: Session has expired.');
    const res = await get('/api/meta/campaigns', MEMBER_A.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('meta_token_expired');
    expect(metaConnection()!.status).toBe('error');
    expect(ctx.metaGrants[0]!.last_error).toBe(
      'Meta no longer accepts the sign-in. Connect Meta again.',
    );
  });

  it('refuses without calling Meta once the stored expiry has passed', async () => {
    ctx.metaGrants[0]!.access_token_expires_at = new Date(NOW - 1000).toISOString();
    calls = [];
    const res = await get('/api/meta/campaigns', MEMBER_A.id);
    expect(res.body.error.code).toBe('meta_token_expired');
    expect(calls).toEqual([]);
    expect(metaConnection()!.status).toBe('error');
  });

  it('tells a missing permission apart from an account the sign-in lost', async () => {
    meta.adAccount = metaRefusal(200, 'Permissions error', 403);
    const lost = await get('/api/meta/campaigns', MEMBER_A.id);
    expect(lost.status).toBe(409);
    expect(lost.body.error.code).toBe('meta_account_unavailable');

    meta.permissions = granted('ads_management', 'business_management');
    const missing = await get('/api/meta/campaigns', MEMBER_A.id);
    expect(missing.status).toBe(403);
    expect(missing.body.error.code).toBe('meta_permission_missing');
    expect(missing.body.error.message).toContain('ads_read');
  });

  it('reports rate limits and Meta failures plainly', async () => {
    meta.campaigns = metaRefusal(17, 'User request limit reached');
    expect((await get('/api/meta/campaigns', MEMBER_A.id)).status).toBe(429);
    meta.campaigns = 'unreachable';
    const down = await get('/api/meta/campaigns', MEMBER_A.id);
    expect(down.status).toBe(502);
    expect(down.body.error.code).toBe('meta_api_failed');
    // The failed address carried the token; it is never logged.
    expect(logged.join('\n')).not.toContain('long-token-1');
  });

  it('refuses changes to Meta campaigns: they are not built', async () => {
    const headers = await as(CUSTOMER_A.id);
    for (const res of [
      await request(ctx.app).post('/api/meta/campaigns').set(headers).send({ name: 'x' }),
      await request(ctx.app).patch('/api/meta/campaigns/2001').set(headers).send({}),
      await request(ctx.app).delete('/api/meta/campaigns/2001').set(headers),
    ]) {
      expect(res.status).toBe(501);
      expect(res.body.error.code).toBe('not_implemented');
    }
    expect(calls.some((c) => c.method !== 'GET' && c.url.pathname.includes('campaign'))).toBe(
      false,
    );
  });

  it('refuses another organization and anyone not signed in', async () => {
    expect((await request(ctx.app).get('/api/meta/campaigns')).status).toBe(401);
    expect((await get('/api/meta/campaigns', ADMIN.id)).status).toBe(403);
  });
});

describe('DELETE /api/integrations/meta/disconnect', () => {
  it('withdraws the access at Meta, deletes the token and grant, audited', async () => {
    await connect();
    const id = metaConnection()!.id;
    const member = await request(ctx.app)
      .delete('/api/integrations/meta/disconnect')
      .set(await as(MEMBER_A.id));
    expect(member.status).toBe(403);

    const res = await request(ctx.app)
      .delete('/api/integrations/meta/disconnect')
      .set(await as(CUSTOMER_A.id));
    expect(res.status).toBe(204);
    const revoke = calls.find((c) => c.method === 'DELETE')!;
    expect(revoke.url.searchParams.get('access_token')).toBe('long-token-1');
    expect(metaConnection()).toBeUndefined();
    expect(ctx.metaGrants).toEqual([]);
    expect(ctx.auditEntries).toContainEqual(
      expect.objectContaining({ action: 'connection.disconnected', target_id: id }),
    );
    const status = await get('/api/integrations/meta/status', CUSTOMER_A.id);
    expect(status.body.connected).toBe(false);
  });

  it('still disconnects when Meta cannot be reached', async () => {
    await connect();
    meta.revoke = 'unreachable';
    const res = await request(ctx.app)
      .delete('/api/integrations/meta/disconnect')
      .set(await as(CUSTOMER_A.id));
    expect(res.status).toBe(204);
    expect(metaConnection()).toBeUndefined();
  });
});

describe('Meta helpers and settings', () => {
  it('converts spend to micros without floating point', () => {
    expect(decimalToMicros('5339.5')).toBe(5_339_500_000);
    expect(decimalToMicros('0.29')).toBe(290_000);
    expect(decimalToMicros('12')).toBe(12_000_000);
    expect(decimalToMicros('1.1234567')).toBe(1_123_456);
    expect(decimalToMicros('-1')).toBeNull();
    expect(decimalToMicros(undefined)).toBeNull();
  });

  it("maps Meta's error codes", () => {
    expect(metaErrorKind(190)).toBe('token');
    expect(metaErrorKind(10)).toBe('permission');
    expect(metaErrorKind(273)).toBe('permission');
    expect(metaErrorKind(80004)).toBe('rate_limited');
    expect(metaErrorKind(100)).toBe('invalid');
    expect(metaErrorKind(1)).toBe('failed');
  });

  it('checks the Meta settings', () => {
    const base = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
      CORS_ORIGIN: 'http://localhost:5173',
    };
    expect(() =>
      parseEnv({
        ...base,
        META_REDIRECT_URI: 'http://api.example.com/api/integrations/meta/callback',
      }),
    ).toThrow();
    expect(() => parseEnv({ ...base, META_API_VERSION: '27' })).toThrow();
    const env = parseEnv({
      ...base,
      META_REDIRECT_URI: 'http://localhost:4000/api/integrations/meta/callback',
      META_API_VERSION: 'v27.0',
    });
    expect(env.META_API_VERSION).toBe('v27.0');
  });
});

/** A signed_request as Meta builds it (its guide's PHP example, reversed). */
function signedRequest(payload: Record<string, unknown>, secret = APP_SECRET): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${signature}.${encoded}`;
}
/** A minute before the tests' clock, in seconds, as Meta writes it. */
const ISSUED_AT = Math.floor(NOW / 1000) - 60;
const deletionFor = (userId: string, secret = APP_SECRET) =>
  signedRequest(
    { algorithm: 'HMAC-SHA256', user_id: userId, issued_at: ISSUED_AT, expires: ISSUED_AT + 3600 },
    secret,
  );
const askDeletion = (body: string, path = '/api/meta/data-deletion') =>
  request(ctx.app).post(path).type('form').send(body);

describe('parseSignedRequest', () => {
  it('reads a request signed with the app secret', () => {
    expect(parseSignedRequest(deletionFor('218471'), APP_SECRET)).toEqual({
      userId: '218471',
      issuedAt: ISSUED_AT,
    });
  });

  it('refuses one issued more than a day ago or in the future, when given the time', () => {
    const at = (issuedAt: number) =>
      signedRequest({ algorithm: 'HMAC-SHA256', user_id: '1', issued_at: issuedAt });
    const nowSeconds = Math.floor(NOW / 1000);
    expect(parseSignedRequest(at(nowSeconds - 60), APP_SECRET, NOW)).not.toBeNull();
    expect(parseSignedRequest(at(nowSeconds - 25 * 3600), APP_SECRET, NOW)).toBeNull();
    expect(parseSignedRequest(at(nowSeconds + 3600), APP_SECRET, NOW)).toBeNull();
    // Meta's guide does not promise issued_at, so a request without one still works.
    expect(
      parseSignedRequest(
        signedRequest({ algorithm: 'HMAC-SHA256', user_id: '1' }),
        APP_SECRET,
        NOW,
      ),
    ).not.toBeNull();
  });

  it('refuses another secret, an altered payload, another algorithm or no user', () => {
    expect(parseSignedRequest(deletionFor('218471', 'other'), APP_SECRET)).toBeNull();
    const [signature] = deletionFor('218471').split('.');
    const altered = Buffer.from(
      JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: '999' }),
    ).toString('base64url');
    expect(parseSignedRequest(`${signature}.${altered}`, APP_SECRET)).toBeNull();
    expect(
      parseSignedRequest(signedRequest({ algorithm: 'none', user_id: '1' }), APP_SECRET),
    ).toBeNull();
    expect(parseSignedRequest(signedRequest({ algorithm: 'HMAC-SHA256' }), APP_SECRET)).toBeNull();
    expect(parseSignedRequest('no-dot', APP_SECRET)).toBeNull();
    expect(parseSignedRequest(undefined, APP_SECRET)).toBeNull();
  });
});

describe('POST /api/meta/data-deletion', () => {
  it('keeps the Meta user id of whoever connected', async () => {
    await connect();
    expect(ctx.metaGrants[0]!.meta_user_id).toBe('5550001');
  });

  it("deletes that person's Meta connection and answers Meta with a status address and code", async () => {
    await connect();
    expect(metaConnection()).toBeDefined();
    const res = await askDeletion(`signed_request=${encodeURIComponent(deletionFor('5550001'))}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.confirmation_code).toMatch(/^[A-F0-9]{20}$/);
    expect(res.body.url).toBe(
      `http://localhost:5173/data-deletion?code=${res.body.confirmation_code}`,
    );
    expect(metaConnection()).toBeUndefined();
    expect(ctx.metaGrants).toHaveLength(0);
    expect(logged.join(' ')).not.toContain('5550001');

    const status = await request(ctx.app).get(
      `/api/v1/meta/data-deletion/${res.body.confirmation_code.toLowerCase()}`,
    );
    expect(status.status).toBe(200);
    expect(metaDataDeletionStatusSchema.strict().parse(status.body)).toEqual({
      confirmation_code: res.body.confirmation_code,
      status: 'completed',
      requested_at: new Date(NOW).toISOString(),
      completed_at: new Date(NOW).toISOString(),
    });
  });

  it('answers with a code when nothing is held for that person, under /api/v1 too', async () => {
    await connect();
    const res = await askDeletion(
      `signed_request=${encodeURIComponent(deletionFor('42'))}`,
      '/api/v1/meta/data-deletion',
    );
    expect(res.status).toBe(200);
    expect(res.body.confirmation_code).toBeTruthy();
    expect(metaConnection()).toBeDefined();
  });

  it('refuses a request not signed by this app and deletes nothing', async () => {
    await connect();
    const forged = await askDeletion(
      `signed_request=${encodeURIComponent(deletionFor('5550001', 'guess'))}`,
    );
    expect(forged.status).toBe(400);
    expect((await askDeletion('')).status).toBe(400);
    expect(metaConnection()).toBeDefined();
  });

  it('refuses a captured request replayed days later', async () => {
    await connect();
    const old = signedRequest({
      algorithm: 'HMAC-SHA256',
      user_id: '5550001',
      issued_at: Math.floor(NOW / 1000) - 3 * 24 * 3600,
    });
    const res = await askDeletion(`signed_request=${encodeURIComponent(old)}`);
    expect(res.status).toBe(400);
    expect(metaConnection()).toBeDefined();
  });

  it('says when a confirmation code is unknown', async () => {
    const res = await request(ctx.app).get('/api/meta/data-deletion/ABCDEF123456');
    expect(res.status).toBe(404);
    expect((await request(ctx.app).get('/api/meta/data-deletion/x')).status).toBe(404);
  });
});
