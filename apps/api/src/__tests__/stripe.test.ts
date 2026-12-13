import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stripeRevenueResponseSchema, type Connection } from '@adnest/shared';
import { createSecretBox } from '../lib/secretBox';
import { createStripeClient } from '../lib/stripe';
import { stripeRevenue } from '../metrics/stripe';
import {
  MAX_SLICE_PAGES,
  OVERLAP_DAYS,
  RUNNING_FOR_MS,
  type StripeDeps,
} from '../services/stripeService';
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

const KEY = 'sk_test_fakeplatformkey1';
const APP_ID = 'app_123';
const ACCOUNT = 'acct_1AdNest';
const REDIRECT = 'https://api.example.com/api/integrations/stripe/callback';
const PAGE = 'http://localhost:5173/settings/connections?stripe=';
const CODE = 'ac_FakeOneTimeCode1';
const EMAIL = 'jane@example.com';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.parse('2026-12-12T12:00:00.000Z');
const box = createSecretBox(randomBytes(32).toString('base64'));

type Call = {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: URLSearchParams;
};
type Answer = { status: number; body: unknown };
type Row = Record<string, unknown> & { id: string; created?: number };

let ctx: Awaited<ReturnType<typeof createTestContext>>;
let clock: number;
let calls: Call[];
/** Everything given to the logger, with the raw error objects, and every line it wrote. */
let logged: unknown[];
/** The pretend Stripe account. Lists are newest first, as Stripe's are. */
let stripe: {
  transactions: Row[];
  invoicePayments: Row[];
  subscriptions: Row[];
  pageSize: number;
  grant: Record<string, unknown>;
  /** The access tokens Stripe accepts, and the one refresh token that still works. */
  accepted: Set<string>;
  refreshToken: string;
  /** Answers instead of the account when it returns something; may wait or throw. */
  intercept: (call: Call) => Answer | undefined | void | Promise<Answer | undefined | void>;
};

const refusal = (status: number, error: unknown): Answer => ({ status, body: { error } });
const seconds = (ms: number) => Math.floor(ms / 1000);
const at = (daysAgo: number) => seconds(NOW - daysAgo * DAY);

let issued = 0;
function issueTokens() {
  issued += 1;
  stripe.refreshToken = `refresh-secret-${issued}`;
  stripe.accepted.add(`access-secret-${issued}`);
  return { access_token: `access-secret-${issued}`, refresh_token: stripe.refreshToken };
}

function answer(call: Call): Answer {
  if (call.path === '/v1/oauth/token') {
    if (call.body.get('grant_type') === 'authorization_code') {
      return { status: 200, body: { ...issueTokens(), ...stripe.grant } };
    }
    return call.body.get('refresh_token') === stripe.refreshToken
      ? { status: 200, body: issueTokens() }
      : refusal(400, 'invalid_grant');
  }
  if (call.path === '/v1/apps/installs') return { status: 200, body: { data: [{ id: 'ins_1' }] } };
  if (call.path === '/v1/apps/installs/ins_1/uninstall') return { status: 200, body: {} };

  const lists: Record<string, Row[]> = {
    '/v1/balance_transactions': stripe.transactions,
    '/v1/invoice_payments': stripe.invoicePayments,
    '/v1/subscriptions': stripe.subscriptions,
  };
  const list = lists[call.path];
  if (!list) throw new Error(`Unexpected request to ${call.path}`);
  if (!stripe.accepted.has((call.headers.get('authorization') ?? '').replace('Bearer ', ''))) {
    return refusal(401, { type: 'invalid_request_error', message: 'Invalid API Key provided' });
  }
  const from = Number(call.query.get('created[gte]') ?? -Infinity);
  const to = Number(call.query.get('created[lt]') ?? Infinity);
  const rows = list
    .filter((row) => (row.created ?? 0) >= from && (row.created ?? 0) < to)
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  const after = call.query.get('starting_after');
  const start = after ? rows.findIndex((row) => row.id === after) + 1 : 0;
  const data = rows.slice(start, start + stripe.pageSize);
  return { status: 200, body: { data, has_more: start + stripe.pageSize < rows.length } };
}

const stripeFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.origin !== 'https://api.stripe.com') throw new Error(`Not Stripe: ${url.origin}`);
  const call: Call = {
    method: init?.method ?? 'GET',
    path: url.pathname,
    query: url.searchParams,
    headers: new Headers(init?.headers),
    body: new URLSearchParams(init?.body as URLSearchParams | undefined),
  };
  calls.push(call);
  const { status, body } = (await stripe.intercept(call)) ?? answer(call);
  return new Response(JSON.stringify(body), { status });
};

const deps = (secretKey = KEY): StripeDeps => ({
  client: createStripeClient({
    clientId: 'ca_client1',
    secretKey,
    appId: APP_ID,
    fetch: stripeFetch,
  }),
  box,
  redirectUri: REDIRECT,
});

beforeEach(async () => {
  clock = NOW;
  calls = [];
  logged = [];
  stripe = {
    transactions: [],
    invoicePayments: [],
    subscriptions: [],
    pageSize: 100,
    grant: { livemode: false, stripe_user_id: ACCOUNT },
    accepted: new Set(),
    refreshToken: '',
    intercept: () => undefined,
  };
  ctx = await createTestContext({
    now: () => clock,
    stripe: deps(),
    logger: pino(
      {
        level: 'debug',
        hooks: {
          logMethod(args, method) {
            logged.push(
              // The request log's own objects (the test's server and sockets) are never written.
              args.map((arg: unknown) =>
                typeof arg === 'object' && arg !== null && 'res' in arg ? '(request)' : arg,
              ),
            );
            method.apply(this, args);
          },
        },
      },
      { write: (line: string) => logged.push(line) },
    ),
  });
  ctx.clock.now = () => clock;
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const send = async (method: 'get' | 'post', path: string, userId: string = CUSTOMER_A.id) =>
  request(ctx.app)
    [method](`/api/integrations/stripe/${path}`)
    .set('Authorization', await ctx.bearer(userId));
const sync = (userId?: string) => send('post', 'sync', userId);

const stateFor = async (userId: string) =>
  new URL((await send('get', 'connect', userId)).body.url).searchParams.get('state')!;
/** Stripe's redirect, then the web app finishing it signed in as `userId`. */
const callback = async (query: Record<string, string>, userId: string = CUSTOMER_A.id) =>
  (
    await followConnectCallback(
      ctx,
      userId,
      await request(ctx.app).get('/api/integrations/stripe/callback').query(query),
    )
  ).headers.location;
const connect = async (userId: string = CUSTOMER_A.id) =>
  callback({ code: CODE, state: await stateFor(userId) }, userId);

const connection = (organizationId = ORG_A.id) =>
  ctx.connections.find((c) => c.provider === 'stripe' && c.organization_id === organizationId)!;
const stored = () =>
  JSON.parse(box.decrypt(ctx.connectionCredentials.get(connection().id)!)) as {
    accessToken: string;
    refreshToken: string;
    accessExpiresAt: number;
  };
const tokenCalls = (grantType: string) =>
  calls.filter((c) => c.body.get('grant_type') === grantType);
const callsTo = (path: string) => calls.filter((c) => c.path === path);
const copied = () => [...ctx.stripeTransactions.values()];
const lastRun = () => ctx.syncRuns.at(-1)!;

const transaction = (id: string, daysAgo: number, fields: Record<string, unknown> = {}): Row => ({
  id: `txn_${id}`,
  created: at(daysAgo),
  reporting_category: 'charge',
  currency: 'usd',
  amount: 1000,
  fee: 59,
  description: 'Order for Jane Doe',
  source: {
    object: 'charge',
    id: `ch_${id}`,
    payment_intent: `pi_${id}`,
    customer: 'cus_1',
    billing_details: { email: EMAIL, name: 'Jane Doe' },
    receipt_email: EMAIL,
  },
  ...fields,
});
const subscription = (id: string, status = 'active'): Row => ({
  id,
  status,
  start_date: at(100),
  customer_email: EMAIL,
});

describe('connecting Stripe', () => {
  it('sends an owner to Stripe with an encrypted state and no scope', async () => {
    const res = await send('get', 'connect');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const url = new URL(res.body.url);
    expect(url.origin + url.pathname).toBe('https://marketplace.stripe.com/oauth/v2/authorize');
    expect([...url.searchParams.keys()].sort()).toEqual(['client_id', 'redirect_uri', 'state']);
    expect(url.searchParams.get('client_id')).toBe('ca_client1');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    const state = url.searchParams.get('state')!;
    expect(state).not.toContain(ORG_A.id);
    expect(JSON.parse(box.decrypt(state))).toEqual({
      provider: 'stripe',
      organizationId: ORG_A.id,
      userId: CUSTOMER_A.id,
      expiresAt: NOW + 10 * MINUTE,
    });
    expect(res.body.url).not.toContain(KEY);
  });

  it.each([
    ['get', 'connect'],
    ['post', 'sync'],
    ['post', 'disconnect'],
  ] as const)('refuses members, admins and signed-out callers: %s %s', async (method, path) => {
    await connect();
    calls = [];
    expect((await send(method, path, MEMBER_A.id)).status).toBe(403);
    expect((await send(method, path, ADMIN.id)).status).toBe(403);
    expect((await request(ctx.app)[method](`/api/integrations/stripe/${path}`)).status).toBe(401);
    expect(calls).toEqual([]);
    expect(connection().status).toBe('connected');
  });

  it('says so when the server is not set up for Stripe', async () => {
    const configured = ctx;
    ctx = await createTestContext();
    const list = async () =>
      (
        await request(ctx.app)
          .get('/api/v1/org/connections')
          .set('Authorization', await ctx.bearer(CUSTOMER_A.id))
      ).body.connectable;
    const res = await send('get', 'connect');
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Connecting Stripe is not set up on this server');
    expect((await sync()).status).toBe(409);
    expect(await callback({ code: CODE })).toBe(`${PAGE}failed`);
    expect(await list()).not.toContain('stripe');
    ctx = configured;
    expect(await list()).toContain('stripe');
  });

  it('stores nothing at the callback: it hands the web app a sealed ticket', async () => {
    const res = await request(ctx.app)
      .get('/api/integrations/stripe/callback')
      .query({ code: CODE, state: await stateFor(CUSTOMER_A.id) });
    expect(res.status).toBe(303);
    const address = new URL(res.headers.location!);
    expect(address.origin + address.pathname).toBe('http://localhost:5173/settings/connections');
    expect([...address.searchParams.keys()]).toEqual(['finish']);
    expect(res.headers.location).not.toContain(CODE);
    expect(ctx.connections).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('connects the account when the same owner finishes it, with the tokens encrypted', async () => {
    expect(await connect()).toBe(`${PAGE}connected`);
    expect(connection()).toMatchObject({
      organization_id: ORG_A.id,
      status: 'connected',
      external_account_id: ACCOUNT,
      connected_by: CUSTOMER_A.id,
    });
    const tokens = stored();
    expect(tokens).toEqual({
      accessToken: expect.stringContaining('access-secret-'),
      refreshToken: stripe.refreshToken,
      accessExpiresAt: NOW + 60 * MINUTE,
    });
    expect(ctx.connectionCredentials.get(connection().id)).not.toMatch(/-secret-/);

    expect(calls).toHaveLength(1);
    const [exchange] = calls;
    expect(`${exchange!.method} ${exchange!.path}`).toBe('POST /v1/oauth/token');
    expect(exchange!.headers.get('authorization')).toBe(
      `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`,
    );
    expect(Object.fromEntries(exchange!.body)).toEqual({
      grant_type: 'authorization_code',
      code: CODE,
    });

    expect(ctx.auditEntries).toHaveLength(1);
    expect(ctx.auditEntries[0]).toMatchObject({
      action: 'connection.connected',
      actor_id: CUSTOMER_A.id,
      organization_id: ORG_A.id,
      metadata: { provider: 'stripe' },
    });
    const list = await request(ctx.app)
      .get('/api/v1/org/connections')
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id));
    expect(list.body.data).toHaveLength(1);
    expect(JSON.stringify([list.body, ctx.auditEntries])).not.toMatch(/-secret-|credentials/);
  });

  const alter = (state: string) => {
    const i = state.length - 6;
    return state.slice(0, i) + (state[i] === 'A' ? 'B' : 'A') + state.slice(i + 1);
  };
  const sealed = (state: object) =>
    box.encrypt(
      JSON.stringify({
        organizationId: ORG_A.id,
        userId: CUSTOMER_A.id,
        expiresAt: NOW + MINUTE,
        ...state,
      }),
    );
  const owner = { ...CUSTOMER_A };
  it.each<[string, (state: string) => string | void, string?]>([
    ['another member finishes it', () => undefined, MEMBER_A.id],
    ['another organization’s owner finishes it', () => undefined, CUSTOMER_B.id],
    ['the state was altered', alter],
    ['the state is missing', () => ''],
    ['the state has expired', () => void (clock += 10 * MINUTE + 1)],
    ['the state was made for Meta', () => sealed({})],
    ['the state names another provider', () => sealed({ provider: 'meta_ads' })],
    [
      'the owner was demoted meanwhile',
      () => void ctx.profiles.set(owner.id, { ...owner, org_role: 'member' }),
    ],
    [
      'the owner moved to another organization meanwhile',
      () => void ctx.profiles.set(owner.id, { ...owner, organization_id: ORG_B.id }),
    ],
  ])('connects nothing when %s', async (_what, change, finisher) => {
    const state = await stateFor(CUSTOMER_A.id);
    const changed = change(state) ?? state;
    expect(await callback({ code: CODE, state: changed }, finisher)).toBe(`${PAGE}failed`);
    expect(ctx.connections).toEqual([]);
    expect(ctx.auditEntries).toEqual([]);
    // The code was not even used.
    expect(calls).toEqual([]);
  });

  it('says the owner refused when Stripe answers access_denied', async () => {
    const state = await stateFor(CUSTOMER_A.id);
    expect(await callback({ error: 'access_denied', state })).toBe(`${PAGE}denied`);
    expect(ctx.connections).toEqual([]);
    expect(calls).toEqual([]);
  });

  it.each<[string, () => void]>([
    ['the account is in the other mode', () => void (stripe.grant.livemode = true)],
    ['the mode is not told', () => void delete stripe.grant.livemode],
    ['the account id is malformed', () => void (stripe.grant.stripe_user_id = 'acct_1/../x')],
    ['a token is missing', () => void (stripe.grant.refresh_token = '')],
    ['the code is refused', () => void (stripe.intercept = () => refusal(400, 'invalid_grant'))],
    ['Stripe has an error', () => void (stripe.intercept = () => refusal(500, {}))],
    [
      'Stripe cannot be reached',
      () =>
        void (stripe.intercept = () => {
          throw new TypeError('fetch failed');
        }),
    ],
  ])('connects nothing, using the code once, when %s', async (_what, change) => {
    change();
    expect(await connect()).toBe(`${PAGE}failed`);
    expect(ctx.connections).toEqual([]);
    expect(ctx.auditEntries).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('replaces the connection and drops the old copy when connecting again', async () => {
    await connect();
    stripe.transactions = [transaction('old', 1)];
    stripe.subscriptions = [subscription('sub_old')];
    await sync();
    expect(copied()).toHaveLength(1);
    const before = connection().id;

    stripe.grant.stripe_user_id = 'acct_2Other';
    expect(await connect()).toBe(`${PAGE}connected`);
    expect(ctx.connections).toHaveLength(1);
    expect(connection().id).not.toBe(before);
    expect(connection()).toMatchObject({
      external_account_id: 'acct_2Other',
      last_synced_at: null,
    });
    expect(ctx.connectionCredentials.has(before)).toBe(false);
    expect(copied()).toEqual([]);
    expect(ctx.stripeSubscriptions.size).toBe(0);
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'connection.connected',
      metadata: { provider: 'stripe', replaced: true },
    });
  });
});

describe('Stripe’s tokens', () => {
  beforeEach(async () => {
    await connect();
    stripe.transactions = [transaction('1', 2), transaction('2', 1)];
    calls = [];
  });

  it('refreshes a token about to expire before using it, and keeps the new refresh token', async () => {
    const old = stored();
    clock += 59 * MINUTE + 1;
    expect((await sync()).status).toBe(200);
    expect(calls[0]!.path).toBe('/v1/oauth/token');
    expect(Object.fromEntries(calls[0]!.body)).toEqual({
      grant_type: 'refresh_token',
      refresh_token: old.refreshToken,
    });
    expect(tokenCalls('refresh_token')).toHaveLength(1);
    const fresh = stored();
    expect(fresh.refreshToken).toBe(stripe.refreshToken);
    expect(fresh.refreshToken).not.toBe(old.refreshToken);
    expect(fresh.accessExpiresAt).toBe(clock + 60 * MINUTE);
    const reads = calls.slice(1);
    expect(
      reads.every((c) => c.headers.get('authorization') === `Bearer ${fresh.accessToken}`),
    ).toBe(true);
  });

  it('refreshes once and goes on when the token is refused between two pages', async () => {
    stripe.pageSize = 1;
    stripe.intercept = (call) => {
      if (call.query.get('starting_after') && tokenCalls('refresh_token').length === 0) {
        stripe.accepted.clear();
      }
    };
    expect((await sync()).body).toEqual({ count: 2 });
    expect(copied().map((t) => t.transaction_id)).toEqual(['txn_1', 'txn_2']);
    expect(tokenCalls('refresh_token')).toHaveLength(1);
    expect(connection().status).toBe('connected');
    expect(lastRun()).toMatchObject({ status: 'succeeded', error: null });
  });

  it('asks to connect again when a fresh token is refused too', async () => {
    stripe.intercept = (call) =>
      call.method === 'GET' ? refusal(401, { type: 'invalid_request_error' }) : undefined;
    expect((await sync()).status).toBe(409);
    expect(connection().status).toBe('error');
  });

  it.each([
    ['invalid_client', 401, 502, 'connected', /not set up correctly on AdNest’s side/],
    ['invalid_grant', 400, 409, 'error', /An owner needs to connect Stripe again/],
  ])(
    'a refresh refused with %s answers as it should',
    async (code, stripeStatus, status, connectionStatus, message) => {
      const old = stored();
      clock += 60 * MINUTE;
      stripe.intercept = () => refusal(stripeStatus, code);
      const res = await sync();
      expect(res.status).toBe(status);
      expect(res.body.error.message).toMatch(message);
      expect(connection().status).toBe(connectionStatus);
      expect(stored()).toEqual(old);
      expect(lastRun()).toMatchObject({ status: 'failed', error: res.body.error.message });
    },
  );

  it('uses the tokens another process stored meanwhile', async () => {
    clock += 60 * MINUTE;
    stripe.intercept = (call) => {
      if (call.path !== '/v1/oauth/token') return undefined;
      // The other process was faster: the refresh token sent here no longer works.
      const { access_token, refresh_token } = issueTokens();
      ctx.connectionCredentials.set(
        connection().id,
        box.encrypt(
          JSON.stringify({
            accessToken: access_token,
            refreshToken: refresh_token,
            accessExpiresAt: clock + 60 * MINUTE,
          }),
        ),
      );
      return undefined;
    };
    expect((await sync()).body).toEqual({ count: 2 });
    expect(tokenCalls('refresh_token')).toHaveLength(1);
    expect(connection().status).toBe('connected');
    expect(lastRun()).toMatchObject({ status: 'succeeded', error: null });
    expect(stored().refreshToken).toBe(stripe.refreshToken);
  });

  it('keeps the new tokens when saving them fails once', async () => {
    clock += 60 * MINUTE;
    const save = vi
      .spyOn(ctx.repos.connections, 'setCredentials')
      .mockRejectedValueOnce(new Error('the database is away'));
    expect((await sync()).status).toBe(200);
    expect(save).toHaveBeenCalledTimes(2);
    expect(tokenCalls('refresh_token')).toHaveLength(1);
    expect(stored().refreshToken).toBe(stripe.refreshToken);
  });

  it('marks the connection when Stripe says the account took the access away', async () => {
    stripe.intercept = (call) =>
      call.path === '/v1/oauth/token'
        ? undefined
        : refusal(403, { type: 'invalid_request_error', code: 'account_invalid' });
    expect((await sync()).status).toBe(409);
    expect(connection().status).toBe('error');
    expect(tokenCalls('refresh_token')).toEqual([]);
    // It is not tried again until an owner connects.
    calls = [];
    clock += 2 * MINUTE;
    expect((await sync()).status).toBe(409);
    expect(calls).toEqual([]);
  });
});

describe('syncing Stripe', () => {
  beforeEach(async () => {
    await connect();
    ctx.auditEntries.length = 0;
    calls = [];
  });
  const syncAgain = () => {
    clock += 2 * MINUTE;
    return sync();
  };

  it('copies the ledger and the subscriptions, without personal details', async () => {
    stripe.transactions = [
      transaction('charge', 5, { amount: 4999, fee: 175 }),
      transaction('email', 4, {
        source: { object: 'charge', id: 'ch_email', payment_intent: 'pi_email', customer: EMAIL },
      }),
      ...(['refund', 'dispute', 'fee', 'payout'] as const).map((category) =>
        transaction(category, 3, {
          reporting_category: category,
          currency: 'eur',
          amount: -300,
          fee: 0,
          source: { object: category, id: `x_${category}`, customer: 'cus_9' },
        }),
      ),
    ];
    stripe.invoicePayments = [
      {
        id: 'inpay_1',
        created: at(5),
        payment: { payment_intent: 'pi_charge' },
        invoice: {
          customer_email: EMAIL,
          parent: { subscription_details: { subscription: 'sub_1' } },
        },
      },
      // A one-off invoice links nothing.
      { id: 'inpay_2', created: at(4), payment: { payment_intent: 'pi_email' }, invoice: {} },
    ];
    stripe.subscriptions = [subscription('sub_1'), subscription('sub_2', 'past_due')];

    expect((await sync()).body).toEqual({ count: 6 });
    const base = {
      organization_id: ORG_A.id,
      connection_id: connection().id,
      synced_at: new Date(NOW).toISOString(),
    };
    expect(ctx.stripeTransactions.get(`${ORG_A.id}|txn_charge`)).toEqual({
      ...base,
      transaction_id: 'txn_charge',
      category: 'charge',
      currency: 'USD',
      amount_minor: 4999,
      fee_minor: 175,
      subscription_id: 'sub_1',
      customer_id: 'cus_1',
      occurred_at: new Date(NOW - 5 * DAY).toISOString(),
    });
    // An old account's own customer ids can be email addresses.
    expect(ctx.stripeTransactions.get(`${ORG_A.id}|txn_email`)).toMatchObject({
      customer_id: null,
      subscription_id: null,
    });
    for (const category of ['refund', 'dispute', 'fee', 'payout']) {
      expect(ctx.stripeTransactions.get(`${ORG_A.id}|txn_${category}`)).toMatchObject({
        category,
        currency: 'EUR',
        amount_minor: -300,
        fee_minor: 0,
        customer_id: null,
      });
    }
    expect([...ctx.stripeSubscriptions.values()]).toEqual([
      { ...base, subscription_id: 'sub_1', status: 'active', started_at: expect.any(String) },
      { ...base, subscription_id: 'sub_2', status: 'past_due', started_at: expect.any(String) },
    ]);
    const everything = inspect([ctx.stripeTransactions, ctx.stripeSubscriptions], { depth: 9 });
    expect(everything).not.toMatch(/jane|doe|order for/i);

    // Only reads, with the connection's own token and the pinned version.
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    for (const call of calls) {
      expect(call.headers.get('authorization')).toBe(`Bearer ${stored().accessToken}`);
      expect(call.headers.get('stripe-version')).toBe('2026-11-18.endive');
    }
    expect(connection().last_synced_at).toBe(new Date(NOW).toISOString());
    expect(lastRun()).toMatchObject({
      provider: 'stripe',
      status: 'succeeded',
      records: 6,
      automatic: false,
      error: null,
    });
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        action: 'connection.synced',
        actor_id: CUSTOMER_A.id,
        metadata: { provider: 'stripe', transactions: 6 },
      }),
    ]);
  });

  it('reads 90 days first, follows every page, then only the last days, without duplicates', async () => {
    stripe.pageSize = 2;
    stripe.transactions = [1, 2, 3, 4, 5].map((n) => transaction(String(n), 1 + n / 10));
    stripe.transactions.push(transaction('early', 89), transaction('older', 91));
    expect((await sync()).body).toEqual({ count: 6 });
    const reads = () => callsTo('/v1/balance_transactions');
    expect(Math.min(...reads().map((c) => Number(c.query.get('created[gte]'))))).toBe(at(90));
    expect(
      reads()
        .map((c) => c.query.get('starting_after'))
        .filter(Boolean),
    ).toEqual(['txn_2', 'txn_4']);

    calls = [];
    stripe.transactions.push(transaction('new', 0.5));
    expect((await syncAgain()).body).toEqual({ count: 6 });
    expect(copied()).toHaveLength(7);
    expect(Number(reads()[0]!.query.get('created[gte]'))).toBe(
      at(1.1) - (OVERLAP_DAYS * DAY) / 1000,
    );
  });

  it('removes subscriptions Stripe no longer lists', async () => {
    stripe.subscriptions = [subscription('sub_1'), subscription('sub_2')];
    await sync();
    stripe.subscriptions = [subscription('sub_2', 'past_due')];
    await syncAgain();
    expect([...ctx.stripeSubscriptions.values()]).toMatchObject([
      { subscription_id: 'sub_2', status: 'past_due' },
    ]);
  });

  it('halves a period with too many pages and still copies all of it', async () => {
    stripe.pageSize = 1;
    const many = MAX_SLICE_PAGES + 10;
    stripe.transactions = Array.from({ length: many }, (_, i) =>
      transaction(String(i), 1 + (i * 5) / many),
    );
    expect((await sync()).body).toEqual({ count: many });
    expect(copied()).toHaveLength(many);
    expect(lastRun()).toMatchObject({ status: 'succeeded', error: null });
    // The too-long period was given up after MAX_SLICE_PAGES pages.
    const perPeriod = new Map<string, number>();
    for (const { query } of callsTo('/v1/balance_transactions')) {
      const period = `${query.get('created[gte]')}-${query.get('created[lt]')}`;
      perPeriod.set(period, (perPeriod.get(period) ?? 0) + 1);
    }
    expect(Math.max(...perPeriod.values())).toBe(MAX_SLICE_PAGES);
  });

  it('stops after its time budget and goes on from there next time, with no gap', async () => {
    stripe.transactions = Array.from({ length: 30 }, (_, i) => transaction(String(i), 3 * i + 0.5));
    stripe.intercept = (call) => {
      if (call.path === '/v1/balance_transactions') clock += MINUTE;
    };
    expect((await sync()).status).toBe(200);
    expect(lastRun()).toMatchObject({
      status: 'failed',
      error: 'Stripe has more payments to copy; the rest follows on the next sync.',
    });
    const first = copied().map((t) => t.occurred_at);
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThan(30);
    // Oldest first: everything before the newest stored one is there.
    expect(first).toEqual(
      stripe.transactions
        .map((t) => new Date(t.created! * 1000).toISOString())
        .sort()
        .slice(0, first.length),
    );

    for (let i = 0; i < 5 && lastRun().status === 'failed'; i += 1) await syncAgain();
    expect(lastRun()).toMatchObject({ status: 'succeeded', error: null });
    expect(copied()).toHaveLength(30);
  });

  it.each([
    ['/v1/invoice_payments', /^The payments were updated, but which payments were for subscr/],
    ['/v1/subscriptions', /^The payments were updated, but the subscriptions were not/],
  ])('keeps the payments, and what was stored, when %s is refused', async (path, error) => {
    stripe.transactions = [transaction('1', 1)];
    stripe.subscriptions = [subscription('sub_1')];
    stripe.invoicePayments = [
      {
        id: 'inpay_1',
        created: at(1),
        payment: { charge: 'ch_1' },
        invoice: { parent: { subscription_details: { subscription: 'sub_1' } } },
      },
    ];
    await sync();
    stripe.transactions.push(transaction('2', 0.5));
    stripe.intercept = (call) =>
      call.path === path ? refusal(403, { type: 'invalid_request_error' }) : undefined;
    expect((await syncAgain()).body).toEqual({ count: 2 });
    expect(lastRun()).toMatchObject({ status: 'failed', records: 2 });
    expect(lastRun().error).toMatch(error);
    expect(copied().map((t) => [t.transaction_id, t.subscription_id ?? null])).toEqual([
      ['txn_1', 'sub_1'],
      ['txn_2', null],
    ]);
    expect(ctx.stripeSubscriptions.size).toBe(1);
    expect(connection().status).toBe('connected');
  });

  it('answers 0 for an account without payments', async () => {
    const res = await sync();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 0 });
    expect(lastRun()).toMatchObject({ status: 'succeeded', records: 0 });
  });

  it.each<[string, number, () => Answer]>([
    ['429', 429, () => refusal(429, { type: 'invalid_request_error', code: 'rate_limit' })],
    ['403', 403, () => refusal(403, { type: 'invalid_request_error' })],
    ['500', 502, () => refusal(500, { type: 'api_error' })],
    ['400', 502, () => refusal(400, { type: 'invalid_request_error' })],
    [
      'nothing (unreachable)',
      502,
      () => {
        throw new TypeError('fetch failed');
      },
    ],
    ['no list', 502, () => ({ status: 200, body: { object: 'list' } })],
    [
      'an amount that is not whole',
      502,
      () => ({ status: 200, body: { data: [transaction('1', 1, { amount: 10.5 })] } }),
    ],
    [
      'more rows without saying from where',
      502,
      () => ({ status: 200, body: { data: [], has_more: true } }),
    ],
  ])('when Stripe answers %s, AdNest answers %i', async (_what, status, reply) => {
    stripe.intercept = (call) => (call.path === '/v1/balance_transactions' ? reply() : undefined);
    const res = await sync();
    expect(res.status).toBe(status);
    expect(lastRun()).toMatchObject({ status: 'failed', error: res.body.error.message });
    expect(copied()).toEqual([]);
    expect(ctx.auditEntries).toEqual([]);
    // Not a reason to connect again.
    expect(connection()).toMatchObject({ status: 'connected', last_synced_at: null });
  });

  it('answers 409 without a connection', async () => {
    expect((await sync(CUSTOMER_B.id)).status).toBe(409);
    expect(calls).toEqual([]);
  });

  /** Holds the first read of the ledger until `release`; `reached` when it got there. */
  function hold() {
    let release!: () => void;
    let reached!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const arrived = new Promise<void>((resolve) => (reached = resolve));
    let held = false;
    stripe.intercept = async (call) => {
      if (
        held ||
        call.path !== '/v1/balance_transactions' ||
        call.query.get('created[lt]') !== String(seconds(NOW))
      )
        return undefined;
      held = true;
      reached();
      await released;
      return undefined;
    };
    return { release, arrived };
  }

  it('runs only one of two syncs started at the same time', async () => {
    stripe.transactions = [transaction('1', 1)];
    // The first has not been recorded in the sync history yet when the second arrives.
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const history = vi
      .spyOn(ctx.repos.syncRuns, 'latestByConnections')
      .mockImplementationOnce(() => released.then(() => []));
    const first = sync();
    await vi.waitFor(() => expect(history).toHaveBeenCalled());
    const second = await sync();
    expect(second.status).toBe(409);
    expect(second.body.error.message).toMatch(/already running/);
    release();
    expect((await first).body).toEqual({ count: 1 });
    expect(ctx.syncRuns).toHaveLength(1);
    expect(callsTo('/v1/subscriptions')).toHaveLength(1);
  });

  it.each(['disconnect', 'reconnect'])(
    'leaves nothing of the old account when owners %s during a sync',
    async (what) => {
      stripe.transactions = [transaction('1', 1)];
      stripe.subscriptions = [subscription('sub_1')];
      const { release, arrived } = hold();
      const before = connection().id;
      const running = sync();
      await arrived;
      if (what === 'disconnect') expect((await send('post', 'disconnect')).status).toBe(204);
      else expect(await connect()).toBe(`${PAGE}connected`);
      release();
      expect((await running).status).toBeGreaterThanOrEqual(400);
      expect(copied()).toEqual([]);
      expect(ctx.stripeSubscriptions.size).toBe(0);
      expect(ctx.connectionCredentials.has(before)).toBe(false);
      if (what === 'reconnect') {
        expect(connection()).toMatchObject({ status: 'connected', last_synced_at: null });
      } else expect(ctx.connections).toEqual([]);
    },
  );

  it('waits for another process’s sync, but not for one that crashed', async () => {
    await ctx.repos.syncRuns.start({
      organization_id: ORG_A.id,
      connection_id: connection().id,
      provider: 'stripe',
      automatic: true,
      started_at: new Date(NOW).toISOString(),
    });
    clock = NOW + RUNNING_FOR_MS - 1;
    expect((await sync()).status).toBe(409);
    clock = NOW + 15 * MINUTE;
    expect((await sync()).status).toBe(200);
  });

  it('lets the button start one sync a minute', async () => {
    await sync();
    calls = [];
    clock += 59_000;
    expect((await sync()).status).toBe(429);
    expect(calls).toEqual([]);
    clock += 1_000;
    expect((await sync()).status).toBe(200);
  });
});

describe('what Stripe says never leaves', () => {
  const texts = `${CODE} ${KEY} ${EMAIL} refresh-secret-9`;
  const secrets = /ac_Fake|sk_test_fake|c2tfdGVzdF9mYWtl|jane@|-secret-\d/;

  it.each<[string, () => Answer]>([
    ...[400, 401, 403, 429, 500].map((status): [string, () => Answer] => [
      `${status}`,
      () =>
        refusal(status, {
          type: texts,
          code: KEY,
          message: texts,
          error_description: texts,
          param: texts,
        }),
    ]),
    ['a token refusal', () => ({ status: 400, body: { error: texts, error_description: texts } })],
    ['an unexpected answer', () => ({ status: 200, body: { data: texts, error: texts } })],
    [
      'a network error',
      () => {
        throw Object.assign(new TypeError(`fetch failed for ${texts}`), { cause: texts });
      },
    ],
  ])('logs, sync history and answers hold no secret after %s', async (_what, reply) => {
    const bodies: unknown[] = [];
    const listConnections = async () =>
      (
        await request(ctx.app)
          .get('/api/v1/org/connections')
          .set('Authorization', await ctx.bearer(CUSTOMER_A.id))
      ).body;
    stripe.intercept = reply;
    bodies.push(await connect());
    stripe.intercept = () => undefined;
    expect(await connect()).toBe(`${PAGE}connected`);
    stripe.intercept = (call) => (call.method === 'GET' ? reply() : undefined);
    bodies.push((await sync()).body, await listConnections());
    ctx.connections[0]!.status = 'connected';
    // Now the refresh is refused.
    stripe.intercept = reply;
    clock += 61 * MINUTE;
    bodies.push((await sync()).body, await listConnections());
    // And the uninstall.
    bodies.push((await send('post', 'disconnect')).body);

    expect(ctx.syncRuns).toHaveLength(2);
    expect(ctx.syncRuns.every((run) => run.status === 'failed' && run.error)).toBe(true);
    const log = inspect(logged, {
      depth: 12,
      showHidden: true,
      maxStringLength: null,
      maxArrayLength: null,
    });
    expect(log).toMatch(/Connecting Stripe failed/);
    expect(callsTo('/v1/apps/installs')).toHaveLength(1);
    expect(log).toMatch(/StripeError/);
    expect(log).not.toMatch(secrets);
    expect(inspect([bodies, ctx.syncRuns, ctx.auditEntries], { depth: 12 })).not.toMatch(secrets);
  });
});

/** A connection stored earlier, without going through Stripe. */
const linked = (organizationId: string, overrides: Partial<Connection> = {}): Connection => ({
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

describe('GET /api/integrations/stripe/revenue', () => {
  type Stored = [category: string, amount: number, extra?: Record<string, unknown>];
  const store = (organizationId: string, rows: Stored[]) => {
    const owner = linked(organizationId);
    ctx.connections.push(owner);
    return ctx.repos.stripe.upsertTransactions(
      owner,
      rows.map(([category, amount, extra], i) => ({
        transaction_id: `txn_${i}`,
        category,
        currency: 'USD',
        amount_minor: amount,
        fee_minor: 0,
        subscription_id: null,
        customer_id: null,
        occurred_at: '2026-12-10T09:00:00.000Z',
        ...extra,
      })),
      new Date(NOW).toISOString(),
    );
  };
  const spend = async (currency: string, micros: number) => {
    const id = crypto.randomUUID();
    ctx.campaigns.set(id, {
      id,
      organization_id: ORG_A.id,
      source: 'google_ads',
      external_id: '11',
      name: 'Shoes',
      status: 'enabled',
      currency,
      daily_budget_micros: null,
      spend_month_micros: 0,
      clicks_month: 0,
      conversions_month: 0,
      synced_at: new Date(NOW).toISOString(),
      created_at: new Date(NOW).toISOString(),
    });
    const date = '2026-12-10';
    const day = { impressions: 9, clicks: 1, conversions: 0, conversion_value_micros: 0 };
    await ctx.repos.metricsDaily.replaceRange(
      ORG_A.id,
      date,
      date,
      [{ campaign_id: id, date, cost_micros: micros, ...day }],
      new Date(NOW).toISOString(),
    );
  };
  const revenue = async (query = '', userId: string = MEMBER_A.id) =>
    send('get', `revenue${query}`, userId);

  it('gives a member the figures, each currency apart, every day, and nobody else’s', async () => {
    await store(ORG_A.id, [
      ['charge', 10_000, { fee_minor: 320, customer_id: 'cus_1', subscription_id: 'sub_1' }],
      ['charge', 5_001, { fee_minor: 175, customer_id: 'cus_1' }],
      ['charge', 2_000, { fee_minor: 88, occurred_at: '2026-12-12T11:00:00.000Z' }],
      ['refund', -1_000],
      ['dispute', -2_000, { fee_minor: 1_500 }],
      ['fee', -250],
      ['payout', -9_999],
      ['charge', 700, { currency: 'EUR', fee_minor: 30 }],
      // The day before the period.
      ['charge', 50_000, { occurred_at: '2026-11-12T23:59:59.000Z' }],
    ]);
    await store(ORG_B.id, [['charge', 777_777]]);
    await ctx.repos.stripe.upsertSubscriptions(
      connection(),
      [
        { subscription_id: 'sub_1', status: 'active', started_at: '2026-01-01T00:00:00.000Z' },
        { subscription_id: 'sub_2', status: 'past_due', started_at: '2026-01-01T00:00:00.000Z' },
      ],
      new Date(NOW).toISOString(),
    );
    await spend('USD', 50_000_000);

    const res = await revenue();
    expect(res.status).toBe(200);
    const body = stripeRevenueResponseSchema.parse(res.body);
    expect(body).toMatchObject({
      period: { from: '2026-11-13', to: '2026-12-12', days: 30 },
      active_subscriptions: 1,
    });
    expect(body.currencies.map((c) => c.currency)).toEqual(['EUR', 'USD']);
    const [eur, usd] = body.currencies;
    expect(usd).toMatchObject({
      transactions: 3,
      customers: 1,
      gross_minor: 17_001,
      refunds_minor: 1_000,
      disputes_minor: 2_000,
      fees_minor: 320 + 175 + 88 + 1_500 + 250,
      net_minor: 17_001 - 1_000 - 2_000 - 2_333,
      average_order_minor: 5_667,
      subscription_minor: 10_000,
      revenue_per_ad_spend: 3.4,
    });
    // Google Ads is paid in dollars, and nothing is converted.
    expect(eur).toMatchObject({ gross_minor: 700, net_minor: 670, revenue_per_ad_spend: null });
    expect(usd!.days).toHaveLength(30);
    expect(usd!.days[0]).toEqual({ date: '2026-11-13', gross_minor: 0, net_minor: 0 });
    expect(usd!.days.at(-1)).toEqual({ date: '2026-12-12', gross_minor: 2_000, net_minor: 1_912 });
    expect(new Set(usd!.days.map((d) => d.date)).size).toBe(30);
    expect(usd!.days.reduce((sum, d) => sum + d.net_minor, 0)).toBe(usd!.net_minor);
  });

  it('gives no average without payments, and no ratio without spend', async () => {
    await store(ORG_A.id, [['refund', -500]]);
    expect((await revenue()).body.currencies).toMatchObject([
      { transactions: 0, average_order_minor: null, net_minor: -500, revenue_per_ad_spend: null },
    ]);
  });

  it.each([
    ['USD', 10],
    ['JPY', 1000],
    ['KWD', 1],
    ['ISK', 10],
  ])('reads 100,000 smallest units of %s with its own decimals', (currency, ratio) => {
    const total = {
      day: null,
      currency,
      payments: 1,
      customers: 1,
      gross_minor: 100_000,
      refunds_minor: 0,
      disputes_minor: 0,
      fees_minor: 0,
      net_minor: 100_000,
      subscription_minor: 0,
    };
    const { currencies } = stripeRevenue({
      rows: [total],
      from: '2026-12-12',
      days: 1,
      spend: { micros: 100_000_000, currency },
      activeSubscriptions: 0,
      lastSyncedAt: null,
    });
    expect(currencies[0]).toMatchObject({ gross_minor: 100_000, revenue_per_ad_spend: ratio });
  });

  it('takes 1 to 90 days', async () => {
    await store(ORG_A.id, [['charge', 100, { occurred_at: '2026-12-12T09:00:00.000Z' }]]);
    for (const days of [1, 90]) {
      const res = await revenue(`?days=${days}`);
      expect(res.body.period.days).toBe(days);
      expect(res.body.currencies[0].days).toHaveLength(days);
    }
    for (const days of ['0', '91', '1.5', 'x']) {
      expect((await revenue(`?days=${days}`)).status).toBe(400);
    }
  });

  it('is for members of a connected organization', async () => {
    expect((await revenue()).status).toBe(409);
    expect((await revenue('', ADMIN.id)).status).toBe(403);
    expect((await request(ctx.app).get('/api/integrations/stripe/revenue')).status).toBe(401);
  });
});

describe('disconnecting Stripe', () => {
  beforeEach(async () => {
    await connect();
    stripe.transactions = [transaction('1', 1)];
    stripe.subscriptions = [subscription('sub_1')];
    await sync();
    ctx.auditEntries.length = 0;
    calls = [];
  });
  const expectGone = (status: number) => {
    expect(status).toBe(204);
    expect(ctx.connections.filter((c) => c.organization_id === ORG_A.id)).toEqual([]);
    expect(ctx.connectionCredentials.size).toBe(0);
    expect(copied()).toEqual([]);
    expect(ctx.stripeSubscriptions.size).toBe(0);
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        action: 'connection.disconnected',
        actor_id: CUSTOMER_A.id,
        metadata: { provider: 'stripe' },
      }),
    ]);
  };

  it('deletes everything and uninstalls the app on that account', async () => {
    expectGone((await send('post', 'disconnect')).status);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /v1/apps/installs',
      'POST /v1/apps/installs/ins_1/uninstall',
    ]);
    expect(Object.fromEntries(calls[0]!.query)).toMatchObject({ app: APP_ID, status: 'installed' });
    for (const call of calls) {
      expect(call.headers.get('stripe-account')).toBe(ACCOUNT);
      expect(call.headers.get('authorization')).toBe(`Bearer ${KEY}`);
    }
    expect((await send('post', 'disconnect')).status).toBe(409);
  });

  it('leaves the app installed while another organization uses the account', async () => {
    ctx.connections.push(linked(ORG_B.id));
    expectGone((await send('post', 'disconnect')).status);
    expect(calls).toEqual([]);
    expect(connection(ORG_B.id).status).toBe('connected');
  });

  it('still disconnects when the uninstall fails', async () => {
    stripe.intercept = () => refusal(500, {});
    expectGone((await send('post', 'disconnect')).status);
    expect(calls).toHaveLength(1);
  });

  it('shows the copy and disconnects on a server without Stripe settings', async () => {
    ctx = await createTestContext();
    ctx.connections.push(linked(ORG_A.id));
    expect((await send('get', 'revenue')).status).toBe(200);
    expectGone((await send('post', 'disconnect')).status);
    expect(calls).toEqual([]);
  });
});

describe('the worker’s Stripe sync', () => {
  const tick = () =>
    createWorker({
      repos: ctx.repos,
      logger: pino({ level: 'silent' }),
      now: () => clock,
      handlers: createJobHandlers({
        repos: ctx.repos,
        logger: pino({ level: 'silent' }),
        env: {
          SHOPIFY_SYNC_INTERVAL_MINUTES: 0,
          GOOGLE_ADS_SYNC_INTERVAL_MINUTES: 0,
          STRIPE_SYNC_INTERVAL_MINUTES: 360,
        },
        stripe: deps(),
        now: () => clock,
      }),
    }).tick();
  const inMinutes = (minutes: number) => new Date(clock + minutes * MINUTE).toISOString();

  beforeEach(async () => {
    await connect();
    ctx.auditEntries.length = 0;
    calls = [];
    stripe.transactions = [transaction('1', 1)];
  });

  it('copies a new connection at once, then every interval, without an audit entry', async () => {
    expect(await tick()).toEqual({ ran: 1, failed: 0 });
    expect(copied()).toHaveLength(1);
    expect(lastRun()).toMatchObject({ automatic: true, status: 'succeeded', records: 1 });
    expect(ctx.auditEntries).toEqual([]);
    expect(ctx.jobs).toMatchObject([
      { kind: 'stripe.sync', organization_id: ORG_A.id, run_at: inMinutes(360), attempts: 0 },
    ]);
  });

  it('tries again soon when part of the copy failed', async () => {
    stripe.intercept = (call) => (call.path === '/v1/subscriptions' ? refusal(500, {}) : undefined);
    expect(await tick()).toEqual({ ran: 1, failed: 1 });
    expect(copied()).toHaveLength(1);
    expect(ctx.jobs).toMatchObject([{ run_at: inMinutes(1), attempts: 1 }]);
    expect(ctx.jobs[0]!.last_error).toMatch(/the subscriptions were not/);
    // The button waits a minute between syncs; the worker does not.
    stripe.intercept = () => undefined;
    clock += MINUTE / 2;
    ctx.jobs[0]!.run_at = inMinutes(0);
    expect(await tick()).toEqual({ ran: 1, failed: 0 });
    expect(ctx.jobs[0]).toMatchObject({ attempts: 0, last_error: null });
  });

  it('drops the job of a connection that is gone', async () => {
    await ctx.repos.jobs.ensure('stripe.sync', ORG_A.id, inMinutes(0));
    await ctx.repos.connections.delete(connection().id);
    await tick();
    expect(ctx.jobs).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('asks Stripe nothing for a connection that needs connecting again', async () => {
    await ctx.repos.connections.setStatus(connection().id, 'error');
    expect(await tick()).toEqual({ ran: 1, failed: 0 });
    expect(calls).toEqual([]);
    expect(ctx.syncRuns).toEqual([]);
    expect(connection().status).toBe('error');
  });
});
