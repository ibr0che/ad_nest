import { randomBytes } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../config/env';
import { createSecretBox } from '../lib/secretBox';
import { tiktokStatusSchema } from '@adnest/shared';
import { createTikTokClient, TikTokError } from '../lib/tiktok';
import { createTikTokAccountService } from '../services/tiktokAccountService';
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

const AUTHORIZATION_URL =
  'https://business-api.tiktok.com/portal/auth?app_id=app-1&state=your_custom_params&redirect_uri=https%3A%2F%2Fapi.example.com%2Fapi%2Ftiktok%2Fcallback';
const TOKEN_URL = 'https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/';
const REVOKE_URL = 'https://business-api.tiktok.com/open_api/v1.3/oauth2/revoke_token/';
const WEB = 'http://localhost:5173/settings/connections?tiktok=';
const box = createSecretBox(randomBytes(32).toString('base64'));

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
/** What the pretend TikTok answers; tests change these. */
let tiktok: {
  token: { status: number; body: unknown; raw?: string };
  revoke: { status: number; body: unknown };
};
let calls: Array<{ url: string; body: Record<string, unknown>; accessToken: string | null }>;
let logged: string[];

const tiktokFetch = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  calls.push({
    url,
    body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    accessToken: new Headers(init?.headers).get('Access-Token'),
  });
  // `raw` is the answer's exact text, for numbers JSON.stringify would round.
  const json = (answer: { status: number; body: unknown; raw?: string }) =>
    new Response(answer.raw ?? JSON.stringify(answer.body), { status: answer.status });
  if (url === TOKEN_URL) return json(tiktok.token);
  if (url === REVOKE_URL) return json(tiktok.revoke);
  throw new Error(`Unexpected request to ${url}`);
});

beforeEach(async () => {
  tiktok = {
    token: {
      status: 200,
      body: {
        code: 0,
        message: 'OK',
        data: { access_token: 'tiktok-token-1', scope: [4], advertiser_ids: ['7001'] },
      },
    },
    revoke: { status: 200, body: { code: 0, message: 'OK', data: {} } },
  };
  calls = [];
  logged = [];
  tiktokFetch.mockClear();
  ctx = await createTestContext({
    logger: pino({ level: 'debug' }, { write: (line: string) => logged.push(line) }),
    tiktok: {
      client: createTikTokClient({ appId: 'app-1', secret: 'app-secret-1', fetch: tiktokFetch }),
      box,
      authorizationUrl: AUTHORIZATION_URL,
    },
  });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const start = async (userId: string) =>
  request(ctx.app)
    .get('/api/tiktok/connect')
    .set(await as(userId));
const stateFor = async (userId: string) =>
  new URL((await start(userId)).body.url).searchParams.get('state')!;
/** TikTok's redirect, then the web app finishing it signed in as `userId`. */
const callback = async (
  query: Record<string, string>,
  path = '/api/tiktok/callback',
  userId: string = CUSTOMER_A.id,
) => followConnectCallback(ctx, userId, await request(ctx.app).get(path).query(query));
const connect = async (userId: string) =>
  callback({ auth_code: 'auth-code-1', state: await stateFor(userId) }, undefined, userId);
const disconnect = async (userId: string) =>
  request(ctx.app)
    .post('/api/tiktok/disconnect')
    .set(await as(userId));
const tiktokConnections = () => ctx.connections.filter((c) => c.provider === 'tiktok_ads');

describe('GET /api/tiktok/connect', () => {
  it("answers an owner with the app's TikTok page, carrying an opaque state", async () => {
    const res = await start(CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');

    const url = new URL(res.body.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://business-api.tiktok.com/portal/auth');
    expect(url.searchParams.get('app_id')).toBe('app-1');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.example.com/api/tiktok/callback',
    );
    // The state says who started the flow, but only the API can read it.
    const state = url.searchParams.get('state')!;
    expect(state).not.toBe('your_custom_params');
    expect(state).not.toContain(ORG_A.id);
    expect(JSON.parse(box.decrypt(state))).toMatchObject({
      organizationId: ORG_A.id,
      userId: CUSTOMER_A.id,
    });
    expect(res.body.url).not.toContain('app-secret-1');
  });

  it('is the same route under /api/v1', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/tiktok/connect')
      .set(await as(CUSTOMER_A.id));
    expect(res.status).toBe(200);
    expect(res.body.url).toContain('https://business-api.tiktok.com/portal/auth');
  });

  it('refuses members, admins and anyone not signed in', async () => {
    expect((await start(MEMBER_A.id)).status).toBe(403);
    expect((await start(ADMIN.id)).status).toBe(403);
    expect((await request(ctx.app).get('/api/tiktok/connect')).status).toBe(401);
  });

  it('answers clearly when the server is not set up for TikTok', async () => {
    const plain = await createTestContext();
    const res = await request(plain.app)
      .get('/api/tiktok/connect')
      .set('Authorization', await plain.bearer(CUSTOMER_A.id));
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Connecting TikTok is not set up on this server');
    const back = await request(plain.app).get('/api/tiktok/callback');
    expect(back.headers.location).toBe(`${WEB}failed`);
    const list = await request(plain.app)
      .get('/api/v1/org/connections')
      .set('Authorization', await plain.bearer(CUSTOMER_A.id));
    expect(list.body.connectable).not.toContain('tiktok_ads');
  });

  it('lists TikTok as connectable when it is set up', async () => {
    const list = await request(ctx.app)
      .get('/api/v1/org/connections')
      .set(await as(CUSTOMER_A.id));
    expect(list.body.connectable).toContain('tiktok_ads');
  });
});

describe('GET /api/tiktok/callback', () => {
  it('exchanges the code, stores the token encrypted and records it', async () => {
    const res = await connect(CUSTOMER_A.id);
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(`${WEB}connected`);
    expect(res.headers['cache-control']).toBe('no-store');

    expect(calls).toEqual([
      {
        url: TOKEN_URL,
        body: { app_id: 'app-1', secret: 'app-secret-1', auth_code: 'auth-code-1' },
        accessToken: null,
      },
    ]);

    const [connection] = tiktokConnections();
    expect(connection).toMatchObject({
      organization_id: ORG_A.id,
      provider: 'tiktok_ads',
      status: 'connected',
      external_account_id: '7001',
      pending_account_ids: ['7001'],
      connected_by: CUSTOMER_A.id,
    });
    const stored = ctx.connectionCredentials.get(connection!.id)!;
    expect(stored).not.toContain('tiktok-token-1');
    expect(JSON.parse(box.decrypt(stored))).toEqual({ access_token: 'tiktok-token-1' });

    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'connection.connected',
        metadata: { provider: 'tiktok_ads', accounts: 1 },
      }),
    ]);

    // The API never returns the token.
    const list = await request(ctx.app)
      .get('/api/v1/org/connections')
      .set(await as(CUSTOMER_A.id));
    expect(JSON.stringify(list.body)).not.toContain('tiktok-token-1');
    expect(JSON.stringify(list.body)).not.toContain('credentials');
  });

  it('works at the address first registered, and reads `code` when `auth_code` is absent', async () => {
    const res = await callback(
      { code: 'auth-code-2', state: await stateFor(CUSTOMER_A.id) },
      '/api/v1/connections/tiktok/callback',
    );
    expect(res.headers.location).toBe(`${WEB}connected`);
    expect(calls[0]!.body.auth_code).toBe('auth-code-2');
  });

  it('leaves no ad account chosen when the grant reaches several', async () => {
    tiktok.token.body = {
      code: 0,
      message: 'OK',
      data: { access_token: 'tiktok-token-1', advertiser_ids: ['7001', 7002] },
    };
    await connect(CUSTOMER_A.id);
    expect(tiktokConnections()[0]).toMatchObject({
      external_account_id: null,
      pending_account_ids: ['7001', '7002'],
    });
  });

  it('stores nothing and withdraws the grant when it reaches no ad account', async () => {
    tiktok.token.body = {
      code: 0,
      message: 'OK',
      data: { access_token: 'tiktok-token-1', advertiser_ids: [] },
    };
    const res = await connect(CUSTOMER_A.id);
    expect(res.headers.location).toBe(`${WEB}no_accounts`);
    expect(tiktokConnections()).toHaveLength(0);
    expect(calls.map((call) => call.url)).toEqual([TOKEN_URL, REVOKE_URL]);
  });

  it('reports a refusal when TikTok sends no code', async () => {
    const res = await callback({ state: await stateFor(CUSTOMER_A.id) });
    expect(res.headers.location).toBe(`${WEB}denied`);
    expect(calls).toHaveLength(0);
    expect(tiktokConnections()).toHaveLength(0);
  });

  it.each([
    ['a missing state', undefined],
    ['a state that is not ours', 'your_custom_params'],
    ['a state made with another key', 'other-key'],
  ])('refuses %s without asking TikTok', async (_name, state) => {
    const foreign = createSecretBox(randomBytes(32).toString('base64')).encrypt(
      JSON.stringify({
        organizationId: ORG_A.id,
        userId: CUSTOMER_A.id,
        expiresAt: Date.now() + 1e6,
      }),
    );
    const res = await callback({
      auth_code: 'auth-code-1',
      ...(state ? { state: state === 'other-key' ? foreign : state } : {}),
    });
    expect(res.headers.location).toBe(`${WEB}failed`);
    expect(calls).toHaveLength(0);
    expect(tiktokConnections()).toHaveLength(0);
  });

  it('refuses a state that has expired', async () => {
    let clock = Date.now();
    const timed = await createTestContext({
      now: () => clock,
      tiktok: {
        client: createTikTokClient({ appId: 'app-1', secret: 'app-secret-1', fetch: tiktokFetch }),
        box,
        authorizationUrl: AUTHORIZATION_URL,
        now: () => clock,
      },
    });
    const started = await request(timed.app)
      .get('/api/tiktok/connect')
      .set('Authorization', await timed.bearer(CUSTOMER_A.id));
    const state = new URL(started.body.url).searchParams.get('state')!;
    clock += 11 * 60 * 1000;
    const res = await followConnectCallback(
      timed,
      CUSTOMER_A.id,
      await request(timed.app)
        .get('/api/tiktok/callback')
        .query({ auth_code: 'auth-code-1', state }),
    );
    expect(res.headers.location).toBe(`${WEB}failed`);
    expect(calls).toHaveLength(0);
  });

  it('stores nothing at the callback itself and lets only the starter finish', async () => {
    const state = await stateFor(CUSTOMER_A.id);
    const raw = await request(ctx.app)
      .get('/api/tiktok/callback')
      .query({ auth_code: 'auth-code-1', state });
    expect(raw.status).toBe(303);
    expect(new URL(raw.headers.location!).searchParams.get('finish')).toMatch(/^v1./);
    expect(raw.headers.location).not.toContain('auth-code-1');
    expect(ctx.connections).toHaveLength(0);

    // The link approved in another person's browser: they are signed in as themselves.
    for (const other of [CUSTOMER_B.id, MEMBER_A.id]) {
      const res = await callback({ auth_code: 'auth-code-1', state }, undefined, other);
      expect(res.headers.location).toBe(`${WEB}failed`);
    }
    expect(ctx.connections).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('refuses when the person stopped being an owner while at TikTok', async () => {
    const state = await stateFor(CUSTOMER_A.id);
    ctx.profiles.set(CUSTOMER_A.id, { ...ctx.profiles.get(CUSTOMER_A.id)!, org_role: 'member' });
    const res = await callback({ auth_code: 'auth-code-1', state });
    expect(res.headers.location).toBe(`${WEB}failed`);
    expect(calls).toHaveLength(0);
  });

  it('reports a failure TikTok answers inside a 200, and logs no secret, code or token', async () => {
    tiktok.token.body = { code: 40105, message: 'Auth code is invalid or expired', data: {} };
    const res = await connect(CUSTOMER_A.id);
    expect(res.headers.location).toBe(`${WEB}failed`);
    expect(tiktokConnections()).toHaveLength(0);
    expect(ctx.auditEntries).toHaveLength(0);

    const log = logged.join('\n');
    expect(log).toContain('Connecting TikTok failed');
    expect(log).toContain('40105');
    for (const secret of ['app-secret-1', 'auth-code-1', 'tiktok-token-1']) {
      expect(log).not.toContain(secret);
    }
  });

  it('never puts what it was sent into the address it redirects to', async () => {
    const res = await connect(CUSTOMER_A.id);
    expect(res.headers.location).not.toContain('auth-code-1');
    expect(logged.join('\n')).not.toContain('auth-code-1');
  });

  it("keeps organizations apart: one owner's grant is not another's", async () => {
    await connect(CUSTOMER_A.id);
    const list = await request(ctx.app)
      .get('/api/v1/org/connections')
      .set(await as(CUSTOMER_B.id));
    expect(list.body.data).toEqual([]);
    expect(tiktokConnections().map((c) => c.organization_id)).toEqual([ORG_A.id]);
    expect((await disconnect(CUSTOMER_B.id)).status).toBe(409);
    expect(tiktokConnections()).toHaveLength(1);
    expect(ORG_B.id).not.toBe(ORG_A.id);
  });
});

describe('POST /api/tiktok/disconnect', () => {
  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;
    calls = [];
  });

  it('withdraws the token at TikTok, deletes the stored one and records it', async () => {
    const res = await disconnect(CUSTOMER_A.id);
    expect(res.status).toBe(204);
    expect(calls).toEqual([
      {
        url: REVOKE_URL,
        body: { app_id: 'app-1', secret: 'app-secret-1', access_token: 'tiktok-token-1' },
        accessToken: 'tiktok-token-1',
      },
    ]);
    expect(tiktokConnections()).toHaveLength(0);
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        actor_id: CUSTOMER_A.id,
        action: 'connection.disconnected',
        metadata: { provider: 'tiktok_ads' },
      }),
    ]);
  });

  it('still deletes the stored token when TikTok refuses the revoke', async () => {
    tiktok.revoke.body = { code: 40001, message: 'Access token is invalid', data: {} };
    expect((await disconnect(CUSTOMER_A.id)).status).toBe(204);
    expect(tiktokConnections()).toHaveLength(0);
    expect(logged.join('\n')).not.toContain('tiktok-token-1');
  });

  it('refuses members and anyone not signed in, and says so when nothing is connected', async () => {
    expect((await disconnect(MEMBER_A.id)).status).toBe(403);
    expect((await request(ctx.app).post('/api/tiktok/disconnect')).status).toBe(401);
    expect(tiktokConnections()).toHaveLength(1);

    await disconnect(CUSTOMER_A.id);
    const again = await disconnect(CUSTOMER_A.id);
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe('TikTok is not connected');
  });
});

describe('what is kept about a TikTok grant', () => {
  const status = async (userId: string) =>
    request(ctx.app)
      .get('/api/tiktok/status')
      .set(await as(userId));
  const service = () =>
    createTikTokAccountService(ctx.repos, { logger: pino({ level: 'silent' }) });

  it('stores who approved, the permissions exactly as sent, and a row per ad account', async () => {
    // The long scope id is one JSON parsing would round.
    tiktok.token.raw =
      '{"code":0,"message":"OK","data":{"access_token":"tiktok-token-1","scope":[4, 7043626160646946818],"advertiser_ids":["7001","7002"]}}';
    await connect(CUSTOMER_A.id);
    const connectionId = tiktokConnections()[0]!.id;

    expect(ctx.tiktokGrants).toEqual([
      expect.objectContaining({
        connection_id: connectionId,
        organization_id: ORG_A.id,
        granted_by: CUSTOMER_A.id,
        scopes: ['4', '7043626160646946818'],
        access_token_expires_at: null,
        has_refresh_token: false,
        refresh_token_expires_at: null,
        last_error: null,
      }),
    ]);
    expect(ctx.tiktokAdAccounts).toEqual(
      ['7001', '7002'].map((advertiser_id) =>
        expect.objectContaining({
          connection_id: connectionId,
          organization_id: ORG_A.id,
          advertiser_id,
          connected_by: CUSTOMER_A.id,
          status: 'connected',
          last_synced_at: null,
          last_error: null,
        }),
      ),
    );
  });

  it('keeps a refresh token encrypted, and the expiry, when TikTok sends them', async () => {
    tiktok.token.body = {
      code: 0,
      message: 'OK',
      data: {
        access_token: 'tiktok-token-1',
        refresh_token: 'tiktok-refresh-1',
        expires_in: 3600,
        refresh_token_expires_in: 86400,
        scope: [4],
        advertiser_ids: ['7001'],
      },
    };
    const before = Date.now();
    await connect(CUSTOMER_A.id);

    const stored = ctx.connectionCredentials.get(tiktokConnections()[0]!.id)!;
    expect(stored).not.toContain('tiktok-refresh-1');
    expect(JSON.parse(box.decrypt(stored))).toEqual({
      access_token: 'tiktok-token-1',
      refresh_token: 'tiktok-refresh-1',
    });
    const grant = ctx.tiktokGrants[0]!;
    expect(grant.has_refresh_token).toBe(true);
    const expires = Date.parse(grant.access_token_expires_at!);
    expect(expires).toBeGreaterThanOrEqual(before + 3600_000);
    expect(expires).toBeLessThan(before + 3700_000);
    expect(Date.parse(grant.refresh_token_expires_at!)).toBeGreaterThan(expires);
    // No token is in the tables customers can read.
    expect(JSON.stringify([ctx.tiktokGrants, ctx.tiktokAdAccounts])).not.toMatch(
      /tiktok-(token|refresh)/,
    );
  });

  it('still connects when the details cannot be saved', async () => {
    vi.spyOn(ctx.repos.tiktokAccounts, 'saveGrant').mockRejectedValueOnce(
      new Error('relation "tiktok_grants" does not exist'),
    );
    const res = await connect(CUSTOMER_A.id);
    expect(res.headers.location).toBe(`${WEB}connected`);
    expect(tiktokConnections()).toHaveLength(1);
    expect(logged.join('\n')).toContain('Could not save the TikTok grant details');
  });

  it('shows any member the grant and ad accounts, never a token, and nothing across organizations', async () => {
    await connect(CUSTOMER_A.id);
    const res = await status(MEMBER_A.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      connected: true,
      status: 'connected',
      grant: { granted_by: CUSTOMER_A.id, scopes: ['4'], access_token_expires_at: null },
      accounts: [{ advertiser_id: '7001', status: 'connected', connected_by: CUSTOMER_A.id }],
    });
    expect(tiktokStatusSchema.safeParse(res.body).success).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('tiktok-token-1');
    expect(JSON.stringify(res.body)).not.toContain('organization_id');

    expect((await status(CUSTOMER_B.id)).body).toEqual({
      connected: false,
      status: null,
      grant: null,
      accounts: [],
    });
    expect((await status(ADMIN.id)).status).toBe(403);
    expect((await request(ctx.app).get('/api/tiktok/status')).status).toBe(401);
  });

  it('records a successful sync, then an API error, per ad account', async () => {
    tiktok.token.body = {
      code: 0,
      message: 'OK',
      data: { access_token: 'tiktok-token-1', advertiser_ids: ['7001', '7002'] },
    };
    await connect(CUSTOMER_A.id);
    const connectionId = tiktokConnections()[0]!.id;

    await service().recordSynced(connectionId, '7001');
    const synced = ctx.tiktokAdAccounts.find((a) => a.advertiser_id === '7001')!;
    expect(synced.last_synced_at).not.toBeNull();
    expect(tiktokConnections()[0]!.last_synced_at).toBe(synced.last_synced_at);

    await service().recordApiError(
      connectionId,
      '7002',
      new TikTokError('Reading campaigns failed (code 40002): No permission', 200, 40002),
    );
    expect(ctx.tiktokAdAccounts.find((a) => a.advertiser_id === '7002')).toMatchObject({
      status: 'error',
      last_error: 'Reading campaigns failed (code 40002): No permission',
      last_error_code: 40002,
    });
    // The other account and the connection are untouched.
    expect(synced.status).toBe('connected');
    expect(tiktokConnections()[0]!.status).toBe('connected');
    expect(ctx.tiktokGrants[0]!.last_error).toBeNull();

    // A later good sync clears the error but keeps nothing of it.
    await service().recordSynced(connectionId, '7002');
    expect(ctx.tiktokAdAccounts.find((a) => a.advertiser_id === '7002')).toMatchObject({
      status: 'connected',
      last_error: null,
      last_error_code: null,
    });
  });

  it('marks the connection as needing attention when TikTok rejects the token', async () => {
    await connect(CUSTOMER_A.id);
    const connectionId = tiktokConnections()[0]!.id;
    await service().recordApiError(
      connectionId,
      null,
      new TikTokError(
        'Reading ad accounts failed (code 40105): Access token is invalid',
        200,
        40105,
      ),
      { tokenRejected: true },
    );
    expect(ctx.tiktokGrants[0]).toMatchObject({ last_error_code: 40105 });
    expect(tiktokConnections()[0]!.status).toBe('error');
    expect((await status(CUSTOMER_A.id)).body.status).toBe('error');
  });

  it('keeps only a plain sentence for an error that is not TikTok’s own answer', async () => {
    await connect(CUSTOMER_A.id);
    await service().recordApiError(
      tiktokConnections()[0]!.id,
      '7001',
      new Error('fetch failed for https://business-api.tiktok.com/?secret=app-secret-1'),
    );
    const account = ctx.tiktokAdAccounts[0]!;
    expect(account.last_error).toBe('TikTok could not be reached. AdNest will try again.');
    expect(account.last_error_code).toBeNull();
  });

  it('says whether the access token has run out', async () => {
    await connect(CUSTOMER_A.id);
    expect(await service().tokenExpired(ORG_A.id)).toBe(false);
    ctx.tiktokGrants[0]!.access_token_expires_at = new Date(Date.now() - 1000).toISOString();
    expect(await service().tokenExpired(ORG_A.id)).toBe(true);
  });

  it('connecting again drops ad accounts the new grant no longer reaches and clears errors', async () => {
    tiktok.token.body = {
      code: 0,
      message: 'OK',
      data: { access_token: 'tiktok-token-1', advertiser_ids: ['7001', '7002'] },
    };
    await connect(CUSTOMER_A.id);
    const connectionId = tiktokConnections()[0]!.id;
    await service().recordSynced(connectionId, '7001');
    const firstSync = ctx.tiktokAdAccounts.find((a) => a.advertiser_id === '7001')!.last_synced_at;
    await service().recordApiError(connectionId, '7001', new TikTokError('Failed', 200, 1));

    tiktok.token.body = {
      code: 0,
      message: 'OK',
      data: { access_token: 'tiktok-token-2', advertiser_ids: ['7001'] },
    };
    await connect(CUSTOMER_A.id);
    expect(tiktokConnections()).toHaveLength(1);
    expect(ctx.tiktokGrants).toHaveLength(1);
    expect(ctx.tiktokAdAccounts).toEqual([
      expect.objectContaining({
        advertiser_id: '7001',
        status: 'connected',
        last_error: null,
        last_synced_at: firstSync,
      }),
    ]);
  });

  it('removes the grant and its ad accounts on disconnect', async () => {
    await connect(CUSTOMER_A.id);
    expect((await disconnect(CUSTOMER_A.id)).status).toBe(204);
    expect(ctx.tiktokGrants).toHaveLength(0);
    expect(ctx.tiktokAdAccounts).toHaveLength(0);
    expect((await status(CUSTOMER_A.id)).body.connected).toBe(false);
  });
});

describe('the TikTok settings', () => {
  const base = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    CORS_ORIGIN: 'http://localhost:5173',
  };

  it('accepts an https address on tiktok.com and nothing else', () => {
    expect(
      parseEnv({ ...base, TIKTOK_AUTHORIZATION_URL: AUTHORIZATION_URL }).TIKTOK_AUTHORIZATION_URL,
    ).toBe(AUTHORIZATION_URL);
    expect(parseEnv({ ...base, TIKTOK_AUTHORIZATION_URL: '' }).TIKTOK_AUTHORIZATION_URL).toBe(
      undefined,
    );
    for (const bad of [
      'http://business-api.tiktok.com/portal/auth',
      'https://tiktok.com.example.org/portal/auth',
      'https://nottiktok.com/auth',
      'portal/auth',
    ]) {
      expect(() => parseEnv({ ...base, TIKTOK_AUTHORIZATION_URL: bad })).toThrow(
        'TIKTOK_AUTHORIZATION_URL',
      );
    }
  });
});
