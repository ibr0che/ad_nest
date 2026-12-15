import { createHash } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_ACCESS_TOKEN_SECONDS,
  OAUTH_CODE_SECONDS,
  OAUTH_REFRESH_GRACE_SECONDS,
  OAUTH_REFRESH_TOKEN_PREFIX,
  OUTBOUND_EVENT_TYPES,
  externalEventPageSchema,
  oauthConsentSchema,
  oauthDecisionResultSchema,
  oauthErrorSchema,
  oauthTokenResponseSchema,
  outboundEventListSchema,
  zapierStatusSchema,
  type ApprovalRequest,
  type Campaign,
  type OAuthTokenResponse,
} from '@adnest/shared';
import { EnvValidationError, parseEnv } from '../config/env';
import type { AiClient } from '../lib/ai';
import { createLogger } from '../lib/logger';
import { hashCustomerRef } from '../zapier/normalize';
import { generateAccessToken, generateRefreshToken, hashSecret } from '../zapier/tokens';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createTestContext,
} from './helpers';

/**
 * The Zapier routes against the real app with in-memory repositories. Nothing here talks to
 * Zapier, Google Ads or Shopify, and no test may change a campaign or an approval request by
 * sending events: `untouched()` is compared before and after. Every access token is obtained
 * the way Zapier obtains one: an owner allows, the code is exchanged at /oauth/token.
 */

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
/** The time the API and the fake database both read. */
let nowMs: number;

const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MISSING_ID = '99999999-9999-4999-8999-999999999999';

/** The OAuth client this test server lets in. */
const REDIRECT = 'https://zapier.com/dashboard/auth/oauth/return/App123CLIAPI/';
const REDIRECT_WITH_QUERY = 'https://zapier.example/return?app=123&kept=yes';
const OAUTH = {
  clientId: 'adnest-zapier-test',
  clientSecret: 'test-client-secret-0123456789-abcdefghij',
  redirectUris: [REDIRECT, REDIRECT_WITH_QUERY],
};

const setup = async (options: Parameters<typeof createTestContext>[0] = {}) => {
  nowMs = NOW;
  ctx = await createTestContext({ now: () => nowMs, zapierOAuth: OAUTH, ...options });
  ctx.clock.now = () => nowMs;
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
};
beforeEach(() => setup());

const session = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const withKey = (token: string) => ({ Authorization: `Bearer ${token}` });
const v1 = (path: string) => `/api/v1${path}`;

/** What Zapier puts in the consent page's address. */
const asked = (over: object = {}) => ({
  response_type: 'code',
  client_id: OAUTH.clientId,
  redirect_uri: REDIRECT,
  state: 'zapier-state-1',
  ...over,
});
const consent = async (userId: string, over: object = {}) =>
  request(ctx.app)
    .get(v1('/org/oauth/authorize'))
    .query(asked(over))
    .set(await session(userId));
const decide = async (userId: string, decision: 'allow' | 'deny' = 'allow', over: object = {}) =>
  request(ctx.app)
    .post(v1('/org/oauth/authorize'))
    .set(await session(userId))
    .send({ ...asked(over), decision });
const codeIn = (res: { body: { redirect_to: string } }) =>
  new URL(res.body.redirect_to).searchParams.get('code')!;
/** An owner allows and hands back the code Zapier would receive. */
const codeFor = async (userId: string = CUSTOMER_A.id, over: object = {}) => {
  const res = await decide(userId, 'allow', over);
  expect(res.status).toBe(200);
  return codeIn(res);
};

const CLIENT = { client_id: OAUTH.clientId, client_secret: OAUTH.clientSecret };
/** POST /oauth/token the way Zapier sends it: form-encoded, credentials in the body. */
const tokenCall = (body: object) =>
  request(ctx.app)
    .post(v1('/oauth/token'))
    .type('form')
    .send({ ...CLIENT, ...body });
const exchange = (code: string, over: object = {}) =>
  tokenCall({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, ...over });
const refreshWith = (refreshToken: string, over: object = {}) =>
  tokenCall({ grant_type: 'refresh_token', refresh_token: refreshToken, ...over });
const revokeCall = (token: string, over: object = {}) =>
  request(ctx.app)
    .post(v1('/oauth/revoke'))
    .type('form')
    .send({ ...CLIENT, token, ...over });

/** The whole flow: an owner allows, Zapier exchanges the code. */
const connect = async (userId: string = CUSTOMER_A.id): Promise<OAuthTokenResponse> => {
  const res = await exchange(await codeFor(userId));
  expect(res.status).toBe(200);
  return oauthTokenResponseSchema.parse(res.body);
};
/** An access token for the user's organization (a new connection each time). */
const keyFor = async (userId: string = CUSTOMER_A.id) => (await connect(userId)).access_token;

const me = (token: string) => request(ctx.app).get(v1('/zapier/me')).set(withKey(token));
const send = (key: string, body: unknown) =>
  request(ctx.app)
    .post(v1('/zapier/events'))
    .set(withKey(key))
    .send(body as object);
const trigger = (key: string, type: string) =>
  request(ctx.app)
    .get(v1(`/zapier/triggers/${type}`))
    .set(withKey(key));
const status = async (userId: string) =>
  request(ctx.app)
    .get(v1('/org/zapier'))
    .set(await session(userId));
const events = async (userId: string, query = '') =>
  request(ctx.app)
    .get(v1(`/org/zapier/events${query}`))
    .set(await session(userId));
const endGrant = async (userId: string, id: string) =>
  request(ctx.app)
    .delete(v1(`/org/zapier/grants/${id}`))
    .set(await session(userId));
const disconnect = async (userId: string) =>
  request(ctx.app)
    .delete(v1('/org/zapier'))
    .set(await session(userId));

/** A refusal of the token endpoints: OAuth's shape, never kept by anyone. */
const expectOAuthError = (
  res: { status: number; body: unknown; headers: Record<string, string> },
  error: string,
  httpStatus = 400,
) => {
  expect(res.status).toBe(httpStatus);
  expect(oauthErrorSchema.parse(res.body).error).toBe(error);
  expect(Object.keys(res.body as object).sort()).toEqual(['error', 'error_description']);
  expect(res.headers['cache-control']).toBe('no-store');
};

/** Every secret a set of token answers holds, and its stored hash. */
const secretsOf = (...answers: OAuthTokenResponse[]) =>
  answers.flatMap((a) => [
    a.access_token,
    a.refresh_token,
    a.access_token.slice(OAUTH_ACCESS_TOKEN_PREFIX.length),
    a.refresh_token.slice(OAUTH_REFRESH_TOKEN_PREFIX.length),
    hashSecret(a.access_token),
    hashSecret(a.refresh_token),
  ]);

const campaign = (over: Partial<Campaign> = {}): Campaign => ({
  id: '11111111-0000-4000-8000-000000000001',
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: '9001',
  name: 'Running Shoes',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: new Date(NOW - HOUR).toISOString(),
  created_at: '2026-01-01T00:00:00.000Z',
  ...over,
});
const GOOGLE_A = campaign();
const GOOGLE_B = campaign({
  id: '11111111-0000-4000-8000-000000000002',
  organization_id: ORG_B.id,
  external_id: '9002',
  name: 'Other Org Boots',
});
/** A sample campaign whose id happens to look like a Google campaign id. */
const SAMPLE_A = campaign({
  id: '11111111-0000-4000-8000-000000000003',
  source: 'sample',
  external_id: '7777',
  name: 'Brand search',
});
const seedCampaigns = () => {
  for (const c of [GOOGLE_A, GOOGLE_B, SAMPLE_A]) ctx.campaigns.set(c.id, { ...c });
};

/** Everything an event must never change. */
const untouched = () =>
  JSON.stringify({
    campaigns: [...ctx.campaigns],
    approvals: [...ctx.approvals],
    changeActions: ctx.changeActions,
    connections: ctx.connections,
  });

const event = (over: object = {}) => ({
  type: 'lead',
  external_id: 'rec-1',
  source_app: 'HubSpot',
  ...over,
});
const stored = (organizationId: string = ORG_A.id) =>
  ctx.externalEvents.filter((e) => e.organization_id === organizationId);

describe('the consent page (GET /org/oauth/authorize)', () => {
  it('tells an owner and a member what Zapier asks for, and who may allow it', async () => {
    const owner = await consent(CUSTOMER_A.id);
    expect(owner.status).toBe(200);
    expect(oauthConsentSchema.parse(owner.body)).toEqual({
      client_name: 'Zapier',
      organization_name: ORG_A.name,
      scopes: ['events:write', 'events:read'],
      can_authorize: true,
    });
    expect(owner.headers['cache-control']).toBe('no-store');

    const member = await consent(MEMBER_A.id);
    expect(member.status).toBe(200);
    expect(member.body).toMatchObject({ organization_name: ORG_A.name, can_authorize: false });

    // Only the scopes asked for, in AdNest's own order; PKCE is accepted.
    const narrow = await consent(CUSTOMER_A.id, {
      scope: 'events:read',
      code_challenge: 'c'.repeat(43),
      code_challenge_method: 'S256',
    });
    expect(narrow.body.scopes).toEqual(['events:read']);
    expect(
      (await consent(CUSTOMER_A.id, { scope: 'events:read  events:write' })).body.scopes,
    ).toEqual(['events:write', 'events:read']);
    // Looking changes nothing.
    expect(ctx.oauthCodes).toEqual([]);
    expect(ctx.oauthGrants).toEqual([]);
    expect(ctx.auditEntries).toEqual([]);
  });

  it('refuses an admin and a missing session', async () => {
    const admin = await consent(ADMIN.id);
    expect(admin.status).toBe(403);
    expect((await request(ctx.app).get(v1('/org/oauth/authorize')).query(asked())).status).toBe(
      401,
    );
    expect((await request(ctx.app).post(v1('/org/oauth/authorize')).send(asked())).status).toBe(
      401,
    );
  });

  it('answers 400 in AdNest’s own shape for a request that is not the registered client’s', async () => {
    const wrong: object[] = [
      { client_id: 'someone-else' },
      { client_id: `${OAUTH.clientId}x` },
      { redirect_uri: 'https://evil.example/return' },
      // Exact text only: no prefix, no extra path, no other case, no added query, no http.
      { redirect_uri: `${REDIRECT}extra` },
      { redirect_uri: REDIRECT.slice(0, -1) },
      { redirect_uri: REDIRECT.replace('zapier.com', 'ZAPIER.com') },
      { redirect_uri: `${REDIRECT}?next=https://evil.example` },
      { redirect_uri: REDIRECT.replace('https:', 'http:') },
      { redirect_uri: `https://zapier.com.evil.example/dashboard/auth/oauth/return/App123CLIAPI/` },
      { response_type: 'token' },
      { response_type: undefined },
      { scope: 'events:read approvals:write' },
      { scope: 'admin' },
      { scope: ' ' },
      { code_challenge: 'c'.repeat(43) },
      { code_challenge: 'c'.repeat(43), code_challenge_method: 'plain' },
      { code_challenge: 'short', code_challenge_method: 'S256' },
    ];
    for (const over of wrong) {
      const shown = await consent(CUSTOMER_A.id, over);
      expect(shown.status, JSON.stringify(over)).toBe(400);
      expect(shown.body.error.code).toBe('validation_error');
      for (const decision of ['allow', 'deny'] as const) {
        const decided = await decide(CUSTOMER_A.id, decision, over);
        expect(decided.status, JSON.stringify(over)).toBe(400);
        // The browser is sent nowhere: there is no address in the answer at all.
        expect(decided.body).not.toHaveProperty('redirect_to');
        expect(JSON.stringify(decided.body)).not.toContain('evil.example');
      }
    }
    expect(ctx.oauthCodes).toEqual([]);
    expect(ctx.auditEntries).toEqual([]);
  });
});

describe('the decision (POST /org/oauth/authorize)', () => {
  it('an owner allows: the browser goes back to Zapier with a one-time code and the state', async () => {
    const res = await decide(CUSTOMER_A.id, 'allow', { state: 'a state & more=1' });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { redirect_to: redirectTo } = oauthDecisionResultSchema.parse(res.body);
    const url = new URL(redirectTo);
    expect(`${url.origin}${url.pathname}`).toBe(REDIRECT);
    expect([...url.searchParams.keys()].sort()).toEqual(['code', 'state']);
    expect(url.searchParams.get('state')).toBe('a state & more=1');
    const code = url.searchParams.get('code')!;
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Stored only as a hash, for five minutes, with what was allowed.
    expect(ctx.oauthCodes).toEqual([
      {
        code_hash: hashSecret(code),
        organization_id: ORG_A.id,
        user_id: CUSTOMER_A.id,
        client_id: OAUTH.clientId,
        redirect_uri: REDIRECT,
        scopes: ['events:write', 'events:read'],
        code_challenge: null,
        expires_at: new Date(NOW + OAUTH_CODE_SECONDS * 1000).toISOString(),
        used_at: null,
        grant_id: null,
      },
    ]);
    expect(JSON.stringify(ctx.oauthCodes)).not.toContain(code);

    // Nothing is connected until Zapier exchanges the code.
    expect(ctx.oauthGrants).toEqual([]);
    expect(ctx.oauthTokens).toEqual([]);
    expect((await status(CUSTOMER_A.id)).body).toMatchObject({ connected: false, grants: [] });
  });

  it('keeps the query the registered address already has, and leaves out a state that was not sent', async () => {
    const res = await decide(CUSTOMER_A.id, 'allow', {
      redirect_uri: REDIRECT_WITH_QUERY,
      state: undefined,
    });
    const url = new URL(res.body.redirect_to);
    expect(`${url.origin}${url.pathname}`).toBe('https://zapier.example/return');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      app: '123',
      kept: 'yes',
      code: expect.any(String),
    });
    const denied = await decide(CUSTOMER_A.id, 'deny', { redirect_uri: REDIRECT_WITH_QUERY });
    expect(Object.fromEntries(new URL(denied.body.redirect_to).searchParams)).toEqual({
      app: '123',
      kept: 'yes',
      error: 'access_denied',
      state: 'zapier-state-1',
    });
  });

  it('a member cannot allow, and an admin has no organization to allow for', async () => {
    for (const userId of [MEMBER_A.id, ADMIN.id]) {
      const res = await decide(userId, 'allow');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect(res.body).not.toHaveProperty('redirect_to');
    }
    expect((await decide(ADMIN.id, 'deny')).status).toBe(403);
    for (const body of [asked(), { ...asked(), decision: 'maybe' }, { decision: 'allow' }]) {
      const res = await request(ctx.app)
        .post(v1('/org/oauth/authorize'))
        .set(await session(CUSTOMER_A.id))
        .send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(ctx.oauthCodes).toEqual([]);
    expect(ctx.auditEntries).toEqual([]);
  });

  it('denying sends the browser back with access_denied and makes nothing', async () => {
    for (const userId of [CUSTOMER_A.id, MEMBER_A.id]) {
      const res = await decide(userId, 'deny');
      expect(res.status).toBe(200);
      const url = new URL(res.body.redirect_to);
      expect(`${url.origin}${url.pathname}`).toBe(REDIRECT);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        error: 'access_denied',
        state: 'zapier-state-1',
      });
    }
    expect(ctx.oauthCodes).toEqual([]);
    expect(ctx.oauthGrants).toEqual([]);
    expect(ctx.auditEntries).toEqual([]);
  });
});

describe('POST /oauth/token: exchanging the code', () => {
  it('gives Zapier an access token and a refresh token, stored only as hashes', async () => {
    const code = await codeFor();
    nowMs += 60_000;
    const res = await exchange(code);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.pragma).toBe('no-cache');
    const tokens = oauthTokenResponseSchema.parse(res.body);
    expect(Object.keys(res.body).sort()).toEqual(
      ['access_token', 'expires_in', 'refresh_token', 'scope', 'token_type'].sort(),
    );
    expect(tokens).toMatchObject({
      token_type: 'Bearer',
      expires_in: OAUTH_ACCESS_TOKEN_SECONDS,
      scope: 'events:write events:read',
    });
    expect(tokens.access_token).toMatch(/^adn_at_[A-Za-z0-9_-]{43}$/);
    expect(tokens.refresh_token).toMatch(/^adn_rt_[A-Za-z0-9_-]{43}$/);

    // The connection is made now, for the owner who allowed it.
    expect(ctx.oauthGrants).toEqual([
      {
        id: expect.any(String),
        organization_id: ORG_A.id,
        client_id: OAUTH.clientId,
        authorized_by: CUSTOMER_A.id,
        scopes: ['events:write', 'events:read'],
        created_at: new Date(nowMs).toISOString(),
        last_used_at: null,
        revoked_at: null,
        revoked_by: null,
      },
    ]);
    const grantId = ctx.oauthGrants[0]!.id;
    expect(ctx.oauthCodes[0]).toMatchObject({
      used_at: new Date(nowMs).toISOString(),
      grant_id: grantId,
    });
    expect(ctx.oauthTokens).toEqual([
      {
        id: expect.any(String),
        grant_id: grantId,
        kind: 'access',
        token_hash: hashSecret(tokens.access_token),
        expires_at: new Date(nowMs + OAUTH_ACCESS_TOKEN_SECONDS * 1000).toISOString(),
        superseded_at: null,
      },
      {
        id: expect.any(String),
        grant_id: grantId,
        kind: 'refresh',
        token_hash: hashSecret(tokens.refresh_token),
        expires_at: null,
        superseded_at: null,
      },
    ]);
    const kept = JSON.stringify([ctx.oauthGrants, ctx.oauthCodes, ctx.oauthTokens]);
    for (const secret of [code, tokens.access_token, tokens.refresh_token, OAUTH.clientSecret]) {
      expect(kept).not.toContain(secret);
    }

    expect((await me(tokens.access_token)).body).toEqual({
      organization_id: ORG_A.id,
      organization_name: ORG_A.name,
    });
  });

  it('takes the body as a form or as JSON, and the client as Basic or in the body', async () => {
    const basic = `Basic ${Buffer.from(`${OAUTH.clientId}:${OAUTH.clientSecret}`).toString('base64')}`;
    const body = async () => ({
      grant_type: 'authorization_code',
      code: await codeFor(),
      redirect_uri: REDIRECT,
    });
    const token = () => request(ctx.app).post(v1('/oauth/token'));
    const calls = [
      token()
        .type('form')
        .send({ ...(await body()), ...CLIENT }),
      token().send({ ...(await body()), ...CLIENT }),
      token()
        .type('form')
        .set('Authorization', basic)
        .send(await body()),
      token()
        .set('Authorization', basic)
        .send(await body()),
      // Basic with the client also named in the body, as some clients send it.
      token()
        .type('form')
        .set('Authorization', basic)
        .send({ ...(await body()), client_id: OAUTH.clientId }),
    ];
    for (const call of calls) {
      const res = await call;
      expect(res.status).toBe(200);
      expect((await me(oauthTokenResponseSchema.parse(res.body).access_token)).status).toBe(200);
    }
    expect(ctx.oauthGrants).toHaveLength(calls.length);

    // Refreshing as JSON with Basic works the same way.
    const tokens = await connect();
    const refreshed = await token()
      .set('Authorization', basic)
      .send({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
    expect(refreshed.status).toBe(200);
  });

  it('refuses a wrong or missing client with 401 invalid_client, and makes nothing', async () => {
    const code = await codeFor();
    const base = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT };
    const token = () => request(ctx.app).post(v1('/oauth/token')).type('form');
    const basic = (id: string, secret: string) =>
      `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
    const calls = [
      token().send(base),
      token().send({ ...base, client_id: OAUTH.clientId }),
      token().send({ ...base, client_secret: OAUTH.clientSecret }),
      token().send({ ...base, ...CLIENT, client_id: 'someone-else' }),
      token().send({ ...base, ...CLIENT, client_secret: 'x'.repeat(40) }),
      token().send({ ...base, ...CLIENT, client_secret: `${OAUTH.clientSecret}x` }),
      token().send({ ...base, ...CLIENT, client_secret: OAUTH.clientSecret.slice(0, -1) }),
      token().send({ ...base, ...CLIENT, client_secret: '' }),
      token().set('Authorization', basic(OAUTH.clientId, 'wrong-secret')).send(base),
      token().set('Authorization', basic('someone-else', OAUTH.clientSecret)).send(base),
      token().set('Authorization', 'Basic not-base64-with-a-colon').send(base),
      // A wrong Basic is not rescued by right values in the body.
      token()
        .set('Authorization', basic(OAUTH.clientId, 'wrong-secret'))
        .send({ ...base, ...CLIENT }),
      // Right Basic, but the body names another client.
      token()
        .set('Authorization', basic(OAUTH.clientId, OAUTH.clientSecret))
        .send({ ...base, client_id: 'someone-else' }),
      // A session token is not a client.
      token()
        .set(await session(CUSTOMER_A.id))
        .send(base),
      request(ctx.app).post(v1('/oauth/token')),
      request(ctx.app).post(v1('/oauth/token')).send([CLIENT]),
    ];
    for (const call of calls) {
      const res = await call;
      expectOAuthError(res, 'invalid_client', 401);
      expect(res.headers['www-authenticate']).toMatch(/^Basic /);
      expect(JSON.stringify(res.body)).not.toContain(OAUTH.clientSecret);
    }
    expect(ctx.oauthGrants).toEqual([]);
    expect(ctx.oauthTokens).toEqual([]);
    // None of that used the code up: the real client still gets its tokens.
    expect((await exchange(code)).status).toBe(200);
  });

  it('refuses a request it cannot read, in OAuth’s error shape', async () => {
    const code = await codeFor();
    expectOAuthError(await tokenCall({}), 'invalid_request');
    expectOAuthError(await tokenCall({ grant_type: '' }), 'invalid_request');
    for (const grantType of ['password', 'client_credentials', 'implicit']) {
      expectOAuthError(await tokenCall({ grant_type: grantType, code }), 'unsupported_grant_type');
    }
    const missing = [
      { grant_type: 'authorization_code', code },
      { grant_type: 'authorization_code', redirect_uri: REDIRECT },
      { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: 'short' },
      { grant_type: 'refresh_token' },
      { grant_type: 'refresh_token', code, redirect_uri: REDIRECT },
    ];
    for (const body of missing) {
      const res = await tokenCall(body);
      expectOAuthError(res, 'invalid_request');
      // What was sent is not repeated back.
      expect(JSON.stringify(res.body)).not.toContain(code);
    }
    // A code sent twice in one form is not a code.
    const twice = await request(ctx.app)
      .post(v1('/oauth/token'))
      .type('form')
      .send(
        `grant_type=authorization_code&code=${code}&code=${code}&redirect_uri=${encodeURIComponent(REDIRECT)}` +
          `&client_id=${OAUTH.clientId}&client_secret=${OAUTH.clientSecret}`,
      );
    expectOAuthError(twice, 'invalid_request');
    expect(ctx.oauthGrants).toEqual([]);

    // Only POST, and only these two addresses, exist under /oauth.
    expect((await request(ctx.app).get(v1('/oauth/token'))).status).toBe(404);
    expect((await request(ctx.app).post(v1('/oauth/authorize')).send(asked())).status).toBe(404);
    expect((await request(ctx.app).get(v1('/oauth/authorize')).query(asked())).status).toBe(404);
  });

  it('refuses a code that is unknown, of the wrong shape, or a token', async () => {
    const tokens = await connect();
    for (const code of [
      'not-a-code',
      'x'.repeat(43),
      tokens.access_token,
      tokens.refresh_token,
      hashSecret(tokens.access_token),
    ]) {
      expectOAuthError(await exchange(code), 'invalid_grant');
    }
    expect(ctx.oauthGrants).toHaveLength(1);
  });

  it('a code works once: a second use fails and ends the connection the first one made', async () => {
    const code = await codeFor();
    const first = oauthTokenResponseSchema.parse((await exchange(code)).body);
    expect((await me(first.access_token)).status).toBe(200);
    const other = await connect();

    const second = await exchange(code);
    expectOAuthError(second, 'invalid_grant');
    expect(second.body).not.toHaveProperty('access_token');

    // Whoever holds the first answer may not be Zapier: it is ended, with nobody named.
    expect(ctx.oauthGrants[0]).toMatchObject({
      revoked_at: new Date(NOW).toISOString(),
      revoked_by: null,
    });
    expect((await me(first.access_token)).status).toBe(401);
    expectOAuthError(await refreshWith(first.refresh_token), 'invalid_grant');
    expect(ctx.oauthTokens.filter((t) => t.grant_id === ctx.oauthGrants[0]!.id)).toEqual([]);
    // Another connection of the same organization is left alone.
    expect((await me(other.access_token)).status).toBe(200);
    expect((await status(CUSTOMER_A.id)).body.grants).toHaveLength(1);
    // And a third try is refused the same way.
    expectOAuthError(await exchange(code), 'invalid_grant');
  });

  it('a code expires after five minutes', async () => {
    const late = await codeFor();
    nowMs += OAUTH_CODE_SECONDS * 1000;
    expectOAuthError(await exchange(late), 'invalid_grant');
    expect(ctx.oauthGrants).toEqual([]);
    expect(ctx.oauthCodes[0]!.used_at).toBeNull();

    const inTime = await codeFor();
    nowMs += OAUTH_CODE_SECONDS * 1000 - 1000;
    expect((await exchange(inTime)).status).toBe(200);
  });

  it('the redirect address must be the one the code was given for', async () => {
    const code = await codeFor();
    for (const redirectUri of [
      REDIRECT_WITH_QUERY,
      'https://evil.example/return',
      `${REDIRECT}x`,
    ]) {
      expectOAuthError(await exchange(code, { redirect_uri: redirectUri }), 'invalid_grant');
    }
    expect(ctx.oauthGrants).toEqual([]);
    // The right address still works: a wrong guess did not use the code up.
    expect((await exchange(code)).status).toBe(200);

    const other = await codeFor(CUSTOMER_A.id, { redirect_uri: REDIRECT_WITH_QUERY });
    expectOAuthError(await exchange(other), 'invalid_grant');
    expect((await exchange(other, { redirect_uri: REDIRECT_WITH_QUERY })).status).toBe(200);
  });

  it('checks PKCE when a challenge was sent: the right verifier, a wrong one, none', async () => {
    const verifier = 'v'.repeat(30) + 'ERIFIER-0123456789._~';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const pkce = { code_challenge: challenge, code_challenge_method: 'S256' };

    const code = await codeFor(CUSTOMER_A.id, pkce);
    expect(ctx.oauthCodes[0]!.code_challenge).toBe(challenge);
    expectOAuthError(await exchange(code), 'invalid_grant');
    expectOAuthError(await exchange(code, { code_verifier: 'w'.repeat(51) }), 'invalid_grant');
    // The challenge itself is not the verifier.
    expectOAuthError(await exchange(code, { code_verifier: challenge }), 'invalid_grant');
    expect(ctx.oauthGrants).toEqual([]);
    const good = await exchange(code, { code_verifier: verifier });
    expect(good.status).toBe(200);
    expect((await me(good.body.access_token)).status).toBe(200);

    // A verifier for a code that was given without a challenge is refused too.
    const plain = await codeFor();
    expectOAuthError(await exchange(plain, { code_verifier: verifier }), 'invalid_grant');
    expect((await exchange(plain)).status).toBe(200);
  });

  it('gives only the scopes that were allowed, and they limit what the token may do', async () => {
    const readOnly = oauthTokenResponseSchema.parse(
      (await exchange(await codeFor(CUSTOMER_A.id, { scope: 'events:read' }))).body,
    );
    expect(readOnly.scope).toBe('events:read');
    expect((await me(readOnly.access_token)).status).toBe(200);
    const refused = await send(readOnly.access_token, event());
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('forbidden');
    expect(ctx.externalEvents).toEqual([]);

    const writeOnly = oauthTokenResponseSchema.parse(
      (await exchange(await codeFor(CUSTOMER_A.id, { scope: 'events:write' }))).body,
    );
    expect((await send(writeOnly.access_token, event())).status).toBe(201);
    expect((await me(writeOnly.access_token)).status).toBe(403);
    expect((await trigger(writeOnly.access_token, 'recommendation_created')).status).toBe(403);
    // Refreshing never widens it.
    const refreshed = await refreshWith(readOnly.refresh_token);
    expect(refreshed.body.scope).toBe('events:read');
    expect((await send(refreshed.body.access_token, event({ external_id: 'rec-2' }))).status).toBe(
      403,
    );
  });
});

describe('POST /oauth/token: refreshing', () => {
  it('rotates: a new access token and a new refresh token every time', async () => {
    const first = await connect();
    nowMs += 30 * 60 * 1000;
    const res = await refreshWith(first.refresh_token);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const second = oauthTokenResponseSchema.parse(res.body);
    expect(second.access_token).not.toBe(first.access_token);
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(second).toMatchObject({ expires_in: OAUTH_ACCESS_TOKEN_SECONDS, scope: first.scope });

    // Still one connection; the used refresh token is marked, the new one is not.
    expect(ctx.oauthGrants).toHaveLength(1);
    const row = (token: string) => ctx.oauthTokens.find((t) => t.token_hash === hashSecret(token))!;
    expect(row(first.refresh_token).superseded_at).toBe(new Date(nowMs).toISOString());
    expect(row(second.refresh_token).superseded_at).toBeNull();
    expect(row(second.access_token).expires_at).toBe(
      new Date(nowMs + OAUTH_ACCESS_TOKEN_SECONDS * 1000).toISOString(),
    );
    // Both access tokens work until each one's own hour is over.
    expect((await me(first.access_token)).status).toBe(200);
    expect((await me(second.access_token)).status).toBe(200);
    nowMs += 30 * 60 * 1000 + 1000;
    expect((await me(first.access_token)).status).toBe(401);
    expect((await me(second.access_token)).status).toBe(200);

    // The chain goes on, and expired access tokens are cleared away as it does.
    const third = oauthTokenResponseSchema.parse((await refreshWith(second.refresh_token)).body);
    expect((await me(third.access_token)).status).toBe(200);
    expect(
      ctx.oauthTokens.find((t) => t.token_hash === hashSecret(first.access_token)),
    ).toBeUndefined();
  });

  it('an access token stops after an hour with a plain 401, and a refresh gives a working one', async () => {
    const tokens = await connect();
    nowMs += OAUTH_ACCESS_TOKEN_SECONDS * 1000 - 1000;
    expect((await me(tokens.access_token)).status).toBe(200);
    nowMs += 1000;
    for (const res of [
      await me(tokens.access_token),
      await send(tokens.access_token, event()),
      await trigger(tokens.access_token, 'recommendation_created'),
    ]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        error: { code: 'unauthorized', message: 'Invalid or expired access token' },
      });
    }
    expect(ctx.externalEvents).toEqual([]);

    nowMs += 30 * DAY;
    const refreshed = await refreshWith(tokens.refresh_token);
    expect(refreshed.status).toBe(200);
    expect((await me(refreshed.body.access_token)).status).toBe(200);
    expect((await send(refreshed.body.access_token, event())).status).toBe(201);
  });

  it('the refresh token that was just used keeps working for the grace time', async () => {
    const first = await connect();
    const second = oauthTokenResponseSchema.parse((await refreshWith(first.refresh_token)).body);

    // Zapier lost the answer, or two of its workers refreshed at once.
    nowMs += OAUTH_REFRESH_GRACE_SECONDS * 1000;
    const again = await refreshWith(first.refresh_token);
    expect(again.status).toBe(200);
    const third = oauthTokenResponseSchema.parse(again.body);
    expect(third.refresh_token).not.toBe(second.refresh_token);
    // The grace time is counted from the first use, not from each later one.
    expect(
      ctx.oauthTokens.find((t) => t.token_hash === hashSecret(first.refresh_token))!.superseded_at,
    ).toBe(new Date(NOW).toISOString());

    // Nothing broke: every answer handed out still works.
    expect(ctx.oauthGrants[0]!.revoked_at).toBeNull();
    for (const answer of [first, second, third]) {
      expect((await me(answer.access_token)).status).toBe(200);
    }
    expect((await refreshWith(second.refresh_token)).status).toBe(200);
    expect((await refreshWith(third.refresh_token)).status).toBe(200);
  });

  it('a replaced refresh token used after the grace time ends the whole connection', async () => {
    const first = await connect();
    const other = await connect();
    const second = oauthTokenResponseSchema.parse((await refreshWith(first.refresh_token)).body);
    nowMs += OAUTH_REFRESH_GRACE_SECONDS * 1000 + 1000;

    const reused = await refreshWith(first.refresh_token);
    expectOAuthError(reused, 'invalid_grant');
    expect(reused.body).not.toHaveProperty('access_token');

    expect(ctx.oauthGrants[0]).toMatchObject({
      revoked_at: new Date(nowMs).toISOString(),
      revoked_by: null,
    });
    // The newest tokens die with it: whoever holds them may not be Zapier.
    expect((await me(first.access_token)).status).toBe(401);
    expect((await me(second.access_token)).status).toBe(401);
    expectOAuthError(await refreshWith(second.refresh_token), 'invalid_grant');
    expect(ctx.oauthTokens.filter((t) => t.grant_id === ctx.oauthGrants[0]!.id)).toEqual([]);
    expect((await status(CUSTOMER_A.id)).body.grants.map((g: { id: string }) => g.id)).toEqual([
      ctx.oauthGrants[1]!.id,
    ]);
    // The organization's other connection is untouched, and nobody "did" this in the log.
    expect((await me(other.access_token)).status).toBe(200);
    expect((await refreshWith(other.refresh_token)).status).toBe(200);
    expect(ctx.auditEntries.map((e) => e.action)).toEqual(['zapier.connected', 'zapier.connected']);
  });

  it('refuses anything that is not a live refresh token', async () => {
    const tokens = await connect();
    for (const value of [
      'nonsense',
      tokens.access_token,
      generateRefreshToken().value,
      hashSecret(tokens.refresh_token),
      `${tokens.refresh_token}x`,
      'x'.repeat(200),
    ]) {
      expectOAuthError(await refreshWith(value), 'invalid_grant');
    }
    // A refresh token is no access token either.
    expect((await me(tokens.refresh_token)).status).toBe(401);
    expect(ctx.oauthGrants[0]!.revoked_at).toBeNull();
    expect((await refreshWith(tokens.refresh_token)).status).toBe(200);
  });
});

describe('POST /oauth/revoke', () => {
  it('ends the connection an access token or a refresh token belongs to', async () => {
    for (const pick of ['access_token', 'refresh_token'] as const) {
      const tokens = await connect();
      const other = await connect();
      const grant = ctx.oauthGrants.at(-2)!;

      const res = await revokeCall(tokens[pick], { token_type_hint: pick });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
      expect(res.headers['cache-control']).toBe('no-store');

      expect(grant).toMatchObject({ revoked_at: new Date(NOW).toISOString(), revoked_by: null });
      expect((await me(tokens.access_token)).status).toBe(401);
      expectOAuthError(await refreshWith(tokens.refresh_token), 'invalid_grant');
      expect((await me(other.access_token)).status).toBe(200);
      // Revoking it again, or something unknown, is answered the same way.
      expect((await revokeCall(tokens[pick])).body).toEqual({});
      expect((await revokeCall(tokens[pick])).status).toBe(200);
    }
    expect((await status(CUSTOMER_A.id)).body.grants).toHaveLength(2);
    // Zapier did it, not a person: logged, not audited.
    expect(ctx.auditEntries.every((e) => e.action === 'zapier.connected')).toBe(true);
  });

  it('answers 200 for a known client whatever the token, and 401 for anyone else', async () => {
    const tokens = await connect();
    for (const token of ['nonsense', generateAccessToken().value, generateRefreshToken().value]) {
      const res = await revokeCall(token);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
    }
    const json = await request(ctx.app)
      .post(v1('/oauth/revoke'))
      .send({ ...CLIENT, token: 'nonsense' });
    expect(json.status).toBe(200);
    expectOAuthError(await revokeCall(''), 'invalid_request');
    expectOAuthError(
      await request(ctx.app).post(v1('/oauth/revoke')).type('form').send(CLIENT),
      'invalid_request',
    );

    for (const over of [{ client_secret: 'x'.repeat(40) }, { client_id: 'someone-else' }]) {
      expectOAuthError(await revokeCall(tokens.access_token, over), 'invalid_client', 401);
    }
    // The token alone is not enough to end its own connection.
    expectOAuthError(
      await request(ctx.app)
        .post(v1('/oauth/revoke'))
        .set(withKey(tokens.access_token))
        .type('form')
        .send({ token: tokens.access_token }),
      'invalid_client',
      401,
    );
    expect(ctx.oauthGrants[0]!.revoked_at).toBeNull();
    expect((await me(tokens.access_token)).status).toBe(200);
  });
});

describe('connections in AdNest (GET and DELETE /org/zapier)', () => {
  it('lists the connections that are not ended, newest first, with who allowed each', async () => {
    ctx.profiles.set(CUSTOMER_A.id, { ...CUSTOMER_A, full_name: 'Avery Owner' });
    const first = await connect();
    nowMs += 1000;
    const second = await connect();

    for (const userId of [CUSTOMER_A.id, MEMBER_A.id]) {
      const res = await status(userId);
      expect(res.status).toBe(200);
      const body = zapierStatusSchema.parse(res.body);
      expect(body).toMatchObject({ connected: true, oauth_available: true });
      expect(body.grants).toEqual([
        {
          id: ctx.oauthGrants[1]!.id,
          client_name: 'Zapier',
          authorized_by_name: 'Avery Owner',
          scopes: ['events:write', 'events:read'],
          created_at: new Date(NOW + 1000).toISOString(),
          last_used_at: null,
        },
        expect.objectContaining({
          id: ctx.oauthGrants[0]!.id,
          created_at: new Date(NOW).toISOString(),
        }),
      ]);
      // Never a token, a hash, the client id or its secret.
      const text = JSON.stringify(res.body);
      for (const secret of [...secretsOf(first, second), OAUTH.clientSecret, OAUTH.clientId]) {
        expect(text).not.toContain(secret);
      }
      expect(text).not.toMatch(/token|hash|secret|client_id/);
    }
    // Organization B sees none of it.
    expect((await status(CUSTOMER_B.id)).body).toMatchObject({ connected: false, grants: [] });
  });

  it('shows no name for an owner who has none, has left the team or is gone', async () => {
    await connect();
    expect((await status(MEMBER_A.id)).body.grants[0].authorized_by_name).toBeNull();
    ctx.profiles.set(CUSTOMER_A.id, { ...CUSTOMER_A, full_name: 'Avery Owner' });
    expect((await status(MEMBER_A.id)).body.grants[0].authorized_by_name).toBe('Avery Owner');
    ctx.profiles.set(CUSTOMER_A.id, {
      ...CUSTOMER_A,
      full_name: 'Avery Owner',
      organization_id: ORG_B.id,
    });
    expect((await status(MEMBER_A.id)).body.grants[0].authorized_by_name).toBeNull();
    ctx.profiles.delete(CUSTOMER_A.id);
    expect((await status(MEMBER_A.id)).body.grants[0].authorized_by_name).toBeNull();
  });

  it('an owner ends one connection: its tokens stop at once, and only its own', async () => {
    const first = await connect();
    const second = await connect();
    const id = ctx.oauthGrants[0]!.id;
    expect((await me(first.access_token)).status).toBe(200);

    const res = await endGrant(CUSTOMER_A.id, id);
    expect(res.status).toBe(204);

    const after = await me(first.access_token);
    expect(after.status).toBe(401);
    expect(after.body).toEqual({
      error: { code: 'unauthorized', message: 'Invalid or expired access token' },
    });
    expect((await send(first.access_token, event())).status).toBe(401);
    expect((await trigger(first.access_token, 'recommendation_created')).status).toBe(401);
    expectOAuthError(await refreshWith(first.refresh_token), 'invalid_grant');
    expect(ctx.externalEvents).toEqual([]);
    expect((await me(second.access_token)).status).toBe(200);
    expect((await refreshWith(second.refresh_token)).status).toBe(200);

    // The row is kept, with who ended it and when; its tokens are gone; the list drops it.
    expect(ctx.oauthGrants[0]).toMatchObject({
      revoked_at: new Date(NOW).toISOString(),
      revoked_by: CUSTOMER_A.id,
    });
    expect(ctx.oauthTokens.filter((t) => t.grant_id === id)).toEqual([]);
    expect((await status(CUSTOMER_A.id)).body.grants.map((g: { id: string }) => g.id)).toEqual([
      ctx.oauthGrants[1]!.id,
    ]);
    // Ending it again is a missing connection.
    expect((await endGrant(CUSTOMER_A.id, id)).status).toBe(404);
  });

  it('refuses a member, an admin and a missing session', async () => {
    const tokens = await connect();
    const id = ctx.oauthGrants[0]!.id;
    const before = ctx.auditEntries.length;
    for (const userId of [MEMBER_A.id, ADMIN.id]) {
      expect((await endGrant(userId, id)).status).toBe(403);
      expect((await disconnect(userId)).status).toBe(403);
    }
    expect((await request(ctx.app).delete(v1(`/org/zapier/grants/${id}`))).status).toBe(401);
    expect((await request(ctx.app).delete(v1('/org/zapier'))).status).toBe(401);
    expect((await status(ADMIN.id)).status).toBe(403);
    expect((await events(ADMIN.id)).status).toBe(403);
    expect((await request(ctx.app).get(v1('/org/zapier'))).status).toBe(401);
    expect(ctx.auditEntries).toHaveLength(before);
    expect(ctx.oauthGrants[0]!.revoked_at).toBeNull();
    expect((await me(tokens.access_token)).status).toBe(200);
  });

  it('reports another organization’s connection exactly like a missing one, and leaves it working', async () => {
    const tokens = await connect(CUSTOMER_A.id);
    const idA = ctx.oauthGrants[0]!.id;

    const other = await endGrant(CUSTOMER_B.id, idA);
    const missing = await endGrant(CUSTOMER_B.id, MISSING_ID);
    expect(other.status).toBe(404);
    expect(other.body).toEqual({ error: { ...missing.body.error } });
    expect((await endGrant(CUSTOMER_B.id, 'not-a-uuid')).status).toBe(400);
    // Disconnecting organization B ends nothing of organization A's.
    expect((await disconnect(CUSTOMER_B.id)).status).toBe(204);

    expect(ctx.oauthGrants[0]!.revoked_at).toBeNull();
    expect((await me(tokens.access_token)).status).toBe(200);
    expect(ctx.auditEntries.filter((e) => e.action === 'zapier.connection_revoked')).toEqual([]);
    expect((await status(CUSTOMER_B.id)).body).toMatchObject({ connected: false, grants: [] });
  });

  it('disconnecting ends every connection of this organization only and keeps the events', async () => {
    const mine = [await connect(), await connect()];
    const theirs = await connect(CUSTOMER_B.id);
    expect((await send(mine[0]!.access_token, event())).status).toBe(201);
    expect((await status(CUSTOMER_A.id)).body.connected).toBe(true);

    const res = await disconnect(CUSTOMER_A.id);
    expect(res.status).toBe(204);

    for (const tokens of mine) {
      expect((await me(tokens.access_token)).status).toBe(401);
      expectOAuthError(await refreshWith(tokens.refresh_token), 'invalid_grant');
    }
    expect((await me(theirs.access_token)).status).toBe(200);
    expect((await refreshWith(theirs.refresh_token)).status).toBe(200);
    expect(ctx.oauthTokens.every((t) => t.grant_id === ctx.oauthGrants[2]!.id)).toBe(true);
    const after = await status(CUSTOMER_A.id);
    expect(after.body).toMatchObject({
      connected: false,
      grants: [],
      last_event_at: new Date(NOW).toISOString(),
    });
    expect(after.body.summary.total).toBe(1);
    expect(stored()).toHaveLength(1);
    expect((await events(CUSTOMER_A.id)).body.total).toBe(1);
    // Zapier can be connected again afterwards.
    expect((await me((await connect()).access_token)).status).toBe(200);
  });

  it('records what people did in the activity log, with no code, token, hash or secret', async () => {
    const allowed = await decide(CUSTOMER_A.id, 'allow', { state: 'STATE-VALUE-771' });
    const code = codeIn(allowed);
    const first = oauthTokenResponseSchema.parse((await exchange(code)).body);
    const second = await connect();
    const refreshed = oauthTokenResponseSchema.parse(
      (await refreshWith(second.refresh_token)).body,
    );
    await decide(CUSTOMER_A.id, 'deny');
    await endGrant(CUSTOMER_A.id, ctx.oauthGrants[0]!.id);
    await disconnect(CUSTOMER_A.id);

    expect(ctx.auditEntries).toEqual([
      {
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'zapier.connected',
        target_type: 'organization',
        target_id: ORG_A.id,
        metadata: { client: 'Zapier', scopes: ['events:write', 'events:read'] },
      },
      expect.objectContaining({ action: 'zapier.connected' }),
      {
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'zapier.connection_revoked',
        target_type: 'oauth_grant',
        target_id: ctx.oauthGrants[0]!.id,
        metadata: { client: 'Zapier' },
      },
      {
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'zapier.disconnected',
        target_type: 'organization',
        target_id: ORG_A.id,
        metadata: { connections_revoked: 1 },
      },
    ]);
    const log = JSON.stringify(ctx.auditEntries);
    for (const secret of [
      ...secretsOf(first, second, refreshed),
      code,
      hashSecret(code),
      OAUTH.clientSecret,
      OAUTH.clientId,
      'STATE-VALUE-771',
      REDIRECT,
      OAUTH_ACCESS_TOKEN_PREFIX,
      OAUTH_REFRESH_TOKEN_PREFIX,
    ]) {
      expect(log).not.toContain(secret);
    }
  });
});

describe('a server where OAuth is not set up', () => {
  beforeEach(() => setup({ zapierOAuth: undefined }));

  it('says so on the status page and refuses the consent page clearly', async () => {
    const shown = await status(CUSTOMER_A.id);
    expect(shown.status).toBe(200);
    expect(zapierStatusSchema.parse(shown.body)).toMatchObject({
      connected: false,
      grants: [],
      oauth_available: false,
    });
    for (const res of [await consent(CUSTOMER_A.id), await decide(CUSTOMER_A.id, 'allow')]) {
      expect(res.status).toBe(409);
      expect(res.body.error).toEqual({
        code: 'conflict',
        message: 'Connecting other tools is not set up on this server',
      });
      expect(res.body).not.toHaveProperty('redirect_to');
    }
    // Not even a refusal is sent to the address in the request.
    expect((await decide(CUSTOMER_A.id, 'deny')).status).toBe(409);
    expect(ctx.oauthCodes).toEqual([]);
  });

  it('refuses every client at the token endpoints, and every token on /zapier', async () => {
    for (const res of [
      await exchange('x'.repeat(43)),
      await refreshWith(generateRefreshToken().value),
      await revokeCall(generateAccessToken().value),
      await tokenCall({ grant_type: 'authorization_code', client_id: '', client_secret: '' }),
      await request(ctx.app).post(v1('/oauth/token')),
    ]) {
      expectOAuthError(res, 'invalid_client', 401);
    }
    expect((await me(generateAccessToken().value)).status).toBe(401);
    expect(ctx.oauthGrants).toEqual([]);
  });
});

describe('the OAuth client’s settings', () => {
  const valid = {
    NODE_ENV: 'test',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-for-tests-only',
    CORS_ORIGIN: 'http://localhost:5173',
  };
  const all = {
    ZAPIER_OAUTH_CLIENT_ID: 'adnest-zapier',
    ZAPIER_OAUTH_CLIENT_SECRET: 's'.repeat(32),
    ZAPIER_OAUTH_REDIRECT_URIS: ` ${REDIRECT} , ${REDIRECT_WITH_QUERY},`,
  };
  const problems = (source: Record<string, string>) => {
    try {
      parseEnv({ ...valid, ...source });
      return [];
    } catch (error) {
      if (error instanceof EnvValidationError) return error.problems;
      throw error;
    }
  };

  it('are all three or none', () => {
    expect(problems({})).toEqual([]);
    expect(
      problems({
        ZAPIER_OAUTH_CLIENT_ID: '',
        ZAPIER_OAUTH_CLIENT_SECRET: ' ',
        ZAPIER_OAUTH_REDIRECT_URIS: '',
      }),
    ).toEqual([]);
    expect(parseEnv(valid)).toMatchObject({ ZAPIER_RATE_LIMIT_PER_MINUTE: 120 });
    expect(parseEnv(valid).ZAPIER_OAUTH_CLIENT_ID).toBeUndefined();
    expect(parseEnv(valid).ZAPIER_OAUTH_REDIRECT_URIS).toBeUndefined();
    expect(parseEnv({ ...valid, ...all })).toMatchObject({
      ZAPIER_OAUTH_CLIENT_ID: 'adnest-zapier',
      ZAPIER_OAUTH_CLIENT_SECRET: 's'.repeat(32),
      ZAPIER_OAUTH_REDIRECT_URIS: [REDIRECT, REDIRECT_WITH_QUERY],
    });
    for (const name of Object.keys(all) as Array<keyof typeof all>) {
      const said = problems({ ...all, [name]: '' }).join(' ');
      expect(said).toContain(name);
      expect(said).toMatch(/is missing|is needed with/);
      const only = problems({ [name]: all[name] }).join(' ');
      for (const other of Object.keys(all).filter((n) => n !== name)) {
        expect(only).toContain(other);
      }
    }
  });

  it('need a long secret and https addresses, and never repeat the secret in the problem', () => {
    const short = problems({
      ...all,
      ZAPIER_OAUTH_CLIENT_SECRET: 'short-secret-value-31-chars-xxxx'.slice(0, 31),
    });
    expect(short.join(' ')).toMatch(/ZAPIER_OAUTH_CLIENT_SECRET.*at least 32/);
    expect(short.join(' ')).not.toContain('short-secret-value');
    for (const uris of [
      'http://zapier.com/return',
      `${REDIRECT},http://localhost:3000/return`,
      'zapier.com/return',
      `${REDIRECT},not an address`,
      `${REDIRECT}#fragment`,
    ]) {
      expect(problems({ ...all, ZAPIER_OAUTH_REDIRECT_URIS: uris }).join(' '), uris).toMatch(
        /ZAPIER_OAUTH_REDIRECT_URIS/,
      );
    }
  });
});

describe('who may call what', () => {
  const zapierCalls = (auth: Record<string, string>) => [
    request(ctx.app).get(v1('/zapier/me')).set(auth),
    request(ctx.app).post(v1('/zapier/events')).set(auth).send(event()),
    request(ctx.app).get(v1('/zapier/triggers/recommendation_created')).set(auth),
    request(ctx.app).get(v1('/zapier/anything-else')).set(auth),
  ];

  it('refuses a session token on every /zapier route', async () => {
    await keyFor();
    for (const userId of [CUSTOMER_A.id, MEMBER_A.id, ADMIN.id]) {
      for (const res of await Promise.all(zapierCalls(await session(userId)))) {
        expect(res.status).toBe(401);
        expect(res.body).toEqual({
          error: { code: 'unauthorized', message: 'Invalid access token' },
        });
      }
    }
    expect(ctx.externalEvents).toEqual([]);
  });

  it('refuses an access token and a refresh token on every session route', async () => {
    const tokens = await connect();
    const id = ctx.oauthGrants[0]!.id;
    const calls = () => [
      request(ctx.app).get(v1('/me')),
      request(ctx.app).get(v1('/org')),
      request(ctx.app).get(v1('/org/campaigns')),
      request(ctx.app).get(v1('/org/approvals')),
      request(ctx.app).get(v1('/org/zapier')),
      request(ctx.app).get(v1('/org/zapier/events')),
      request(ctx.app).get(v1('/org/oauth/authorize')).query(asked()),
      request(ctx.app)
        .post(v1('/org/oauth/authorize'))
        .send({ ...asked(), decision: 'allow' }),
      request(ctx.app).delete(v1(`/org/zapier/grants/${id}`)),
      request(ctx.app).delete(v1('/org/zapier')),
      request(ctx.app).post(v1('/org/approvals/suggest')),
      request(ctx.app).get(v1('/admin/organizations')),
    ];
    for (const token of [tokens.access_token, tokens.refresh_token]) {
      for (const call of calls()) {
        const res = await call.set(withKey(token));
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('unauthorized');
        expect(JSON.stringify(res.body)).not.toContain(token);
      }
    }
    // A connection cannot make another connection, or end itself through the people's routes.
    expect(ctx.oauthCodes).toHaveLength(1);
    expect(ctx.oauthGrants).toHaveLength(1);
    expect(ctx.oauthGrants[0]!.revoked_at).toBeNull();
  });

  it('answers a missing, malformed or unknown token with 401 and the standard body', async () => {
    const tokens = await connect();
    const key = tokens.access_token;
    const unknown = generateAccessToken().value;
    const wrong: Array<[string | null, string]> = [
      [null, 'Missing access token'],
      ['', 'Missing access token'],
      ['Bearer', 'Missing access token'],
      [key, 'Missing access token'],
      [`Basic ${key}`, 'Missing access token'],
      [`Token ${key}`, 'Missing access token'],
      [`Bearer ${key} extra`, 'Missing access token'],
      ['Bearer adn_at_short', 'Invalid access token'],
      [`Bearer ${key.slice(0, -1)}`, 'Invalid access token'],
      [`Bearer ${key}x`, 'Invalid access token'],
      [`Bearer ${key.toUpperCase()}`, 'Invalid access token'],
      [`Bearer ${key.replace('adn_at_', 'adn_')}`, 'Invalid access token'],
      // A refresh token, the client secret and a stored hash are not access tokens.
      [`Bearer ${tokens.refresh_token}`, 'Invalid access token'],
      [`Bearer ${OAUTH.clientSecret}`, 'Invalid access token'],
      [`Bearer ${hashSecret(key)}`, 'Invalid access token'],
      // The right shape, but no such token.
      [`Bearer ${unknown}`, 'Invalid or expired access token'],
      // A refresh token dressed up as an access token finds nothing either.
      [
        `Bearer ${tokens.refresh_token.replace('adn_rt_', 'adn_at_')}`,
        'Invalid or expired access token',
      ],
    ];
    for (const [header, message] of wrong) {
      for (const path of ['/zapier/me', '/zapier/triggers/performance_alert']) {
        const call = request(ctx.app).get(v1(path));
        const res = await (header === null ? call : call.set('Authorization', header));
        expect(res.status, String(header)).toBe(401);
        expect(res.body).toEqual({ error: { code: 'unauthorized', message } });
        expect(JSON.stringify(res.body)).not.toContain(key);
        expect(JSON.stringify(res.body)).not.toContain(unknown);
      }
    }
    // The scheme's case does not matter; the token's does.
    expect(
      (await request(ctx.app).get(v1('/zapier/me')).set('Authorization', `bearer ${key}`)).status,
    ).toBe(200);
    // The token is never accepted from anywhere but the header.
    const elsewhere = await request(ctx.app)
      .post(v1(`/zapier/events?access_token=${key}`))
      .send(event({ access_token: key }));
    expect(elsewhere.status).toBe(401);
    expect(ctx.externalEvents).toEqual([]);
  });

  it('answers an unknown /zapier route with 404 for a token, never a session route', async () => {
    const key = await keyFor();
    for (const path of ['/zapier', '/zapier/grants', '/zapier/org/zapier', '/zapier/events/1']) {
      const res = await request(ctx.app).get(v1(path)).set(withKey(key));
      expect(res.status, path).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    }
    expect((await request(ctx.app).get(v1('/zapier/events')).set(withKey(key))).status).toBe(404);
  });

  it('never writes a code, a token, a hash, the client secret, a state, a customer reference or a click id to the log', async () => {
    const lines: string[] = [];
    await setup({
      logger: createLogger(
        { NODE_ENV: 'development', LOG_LEVEL: 'debug' },
        { write: (text: string) => void lines.push(text) },
      ),
    });
    seedCampaigns();
    const state = 'STATE-IN-THE-ADDRESS-5521';
    await consent(CUSTOMER_A.id, { state });
    await consent(CUSTOMER_A.id, { state, redirect_uri: 'https://evil.example/SECRET-PATH' });
    const code = codeIn(await decide(CUSTOMER_A.id, 'allow', { state }));
    await exchange(code, { client_secret: 'WRONG-SECRET-VALUE-0000000000000000000000' });
    const tokens = oauthTokenResponseSchema.parse((await exchange(code)).body);
    const key = tokens.access_token;
    const unknown = generateAccessToken().value;
    const refreshed = oauthTokenResponseSchema.parse(
      (await refreshWith(tokens.refresh_token)).body,
    );
    await refreshWith(generateRefreshToken().value);

    await me(key);
    await send(
      key,
      event({
        customer_ref: 'cus_SECRET_9981',
        amount: '1234.56',
        currency: 'USD',
        attribution: { gclid: 'Cj0KCQ_SECRET_CLICK', google_campaign_id: '9001' },
      }),
    );
    await send(key, { type: 'nonsense', customer_ref: 'cus_SECRET_9981' });
    await request(ctx.app).get(v1(`/zapier/me?access_token=${key}`));
    await me(unknown);
    await request(ctx.app).get(v1('/me')).set(withKey(key));
    // A second use of the code, a reused refresh token and a revocation are all logged.
    const again = await connect();
    await exchange(code);
    nowMs += OAUTH_REFRESH_GRACE_SECONDS * 1000 + 1000;
    const stale = await connect();
    const next = oauthTokenResponseSchema.parse((await refreshWith(stale.refresh_token)).body);
    nowMs += OAUTH_REFRESH_GRACE_SECONDS * 1000 + 1000;
    await refreshWith(stale.refresh_token);
    await revokeCall(again.refresh_token);
    await me(key);

    const log = lines.join('');
    // The requests, the received event and the ended connections were logged at all.
    expect(log).toContain('Received an event through Zapier');
    expect(log).toContain('Zapier connected');
    expect(log).toContain('its authorization code was used a second time');
    expect(log).toContain('a refresh token was used again after it was replaced');
    expect(log).toContain('Zapier revoked it');
    expect(log).toMatch(/GET \/api\/v1\/zapier\/me 401/);
    expect(log).toMatch(/POST \/api\/v1\/oauth\/token 401/);
    expect(log).toMatch(/POST \/api\/v1\/oauth\/token 400/);
    expect(log).toMatch(/GET \/api\/v1\/org\/oauth\/authorize 400/);
    for (const secret of [
      ...secretsOf(tokens, refreshed, again, stale, next),
      unknown,
      code,
      hashSecret(code),
      OAUTH.clientSecret,
      'WRONG-SECRET-VALUE',
      state,
      'SECRET-PATH',
      'cus_SECRET_9981',
      hashCustomerRef(ORG_A.id, 'cus_SECRET_9981'),
      'Cj0KCQ_SECRET_CLICK',
      '1234.56',
      '1234560000',
    ]) {
      expect(log).not.toContain(secret);
    }
  });
});

describe('tenant isolation', () => {
  let keyA: string;
  let keyB: string;
  beforeEach(async () => {
    seedCampaigns();
    keyA = await keyFor(CUSTOMER_A.id);
    keyB = await keyFor(CUSTOMER_B.id);
  });

  it('a token speaks for its own organization only', async () => {
    const who = async (key: string) => (await me(key)).body;
    expect(await who(keyA)).toEqual({
      organization_id: ORG_A.id,
      organization_name: ORG_A.name,
    });
    expect(await who(keyB)).toEqual({
      organization_id: ORG_B.id,
      organization_name: ORG_B.name,
    });
  });

  it('ignores an organization named in the request: the event goes to the token’s own', async () => {
    const res = await request(ctx.app)
      .post(v1(`/zapier/events?organization_id=${ORG_A.id}`))
      .set(withKey(keyB))
      .set('X-Organization-Id', ORG_A.id)
      .send(
        event({
          organization_id: ORG_A.id,
          organizationId: ORG_A.id,
          oauth_grant_id: ctx.oauthGrants[0]!.id,
          campaign_id: GOOGLE_A.id,
          attribution: 'campaign',
          has_customer: true,
          customer_hash: 'f'.repeat(64),
        }),
      );
    // `attribution` must be an object: a caller cannot state the outcome.
    expect(res.status).toBe(400);

    const sent = await request(ctx.app)
      .post(v1(`/zapier/events?organization_id=${ORG_A.id}`))
      .set(withKey(keyB))
      .send(
        event({
          organization_id: ORG_A.id,
          oauth_grant_id: ctx.oauthGrants[0]!.id,
          campaign_id: GOOGLE_A.id,
          customer_hash: 'f'.repeat(64),
          received_at: '2020-01-01T00:00:00.000Z',
          id: MISSING_ID,
        }),
      );
    expect(sent.status).toBe(201);
    expect(stored(ORG_A.id)).toEqual([]);
    expect(stored(ORG_B.id)).toEqual([
      expect.objectContaining({
        organization_id: ORG_B.id,
        oauth_grant_id: ctx.oauthGrants[1]!.id,
        campaign_id: null,
        customer_hash: null,
        attribution: 'none',
        received_at: new Date(NOW).toISOString(),
      }),
    ]);
    expect(sent.body.id).not.toBe(MISSING_ID);

    expect((await events(CUSTOMER_A.id)).body).toEqual({ data: [], total: 0 });
    expect((await status(CUSTOMER_A.id)).body).toMatchObject({
      last_event_at: null,
      summary: { total: 0, rows: [] },
    });
    expect((await events(CUSTOMER_B.id)).body.total).toBe(1);
  });

  it('never ties an event to another organization’s campaign', async () => {
    const before = untouched();
    const alone = await send(keyB, event({ attribution: { google_campaign_id: '9001' } }));
    expect(alone.body).toMatchObject({ duplicate: false, attribution: 'none' });
    const withClick = await send(
      keyB,
      event({ external_id: 'rec-2', attribution: { google_campaign_id: '9001', gclid: 'abc' } }),
    );
    expect(withClick.body.attribution).toBe('click_id');
    for (const row of stored(ORG_B.id)) expect(row.campaign_id).toBeNull();

    // Each organization's own campaign id works with its own token.
    const own = await send(
      keyB,
      event({ external_id: 'rec-3', attribution: { google_campaign_id: '9002' } }),
    );
    expect(own.body.attribution).toBe('campaign');
    expect(stored(ORG_B.id).at(-1)!.campaign_id).toBe(GOOGLE_B.id);
    const mine = await send(keyA, event({ attribution: { google_campaign_id: '9001' } }));
    expect(mine.body.attribution).toBe('campaign');
    expect(stored(ORG_A.id)[0]!.campaign_id).toBe(GOOGLE_A.id);
    const notMine = await send(
      keyA,
      event({ external_id: 'rec-2', attribution: { google_campaign_id: '9002' } }),
    );
    expect(notMine.body.attribution).toBe('none');
    expect(untouched()).toBe(before);
  });

  it('keeps each organization’s events, summary and triggers apart', async () => {
    await send(keyA, event({ type: 'sale', amount: '10', currency: 'USD', title: 'Only A' }));
    await send(keyB, event({ type: 'booking', title: 'Only B' }));
    const waiting = (organizationId: string, campaignName: string) =>
      ctx.repos.approvals.create({
        organization_id: organizationId,
        campaign_id: null,
        campaign_name: campaignName,
        kind: 'campaign.set_daily_budget',
        proposed: { daily_budget_micros: 45_000_000 },
        previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
        note: null,
        source: 'rule',
        reason: 'Sold out.',
        evidence: [],
        requested_by: null,
      });
    const forA = await waiting(ORG_A.id, 'Running Shoes');
    const forB = await waiting(ORG_B.id, 'Other Org Boots');

    const listA = (await events(CUSTOMER_A.id)).body;
    const listB = (await events(CUSTOMER_B.id)).body;
    expect(listA.data.map((e: { title: string }) => e.title)).toEqual(['Only A']);
    expect(listB.data.map((e: { title: string }) => e.title)).toEqual(['Only B']);
    expect(JSON.stringify(listA)).not.toContain('Only B');
    expect(
      (await status(CUSTOMER_A.id)).body.summary.rows.map((r: { type: string }) => r.type),
    ).toEqual(['sale']);
    expect(
      (await status(CUSTOMER_B.id)).body.summary.rows.map((r: { type: string }) => r.type),
    ).toEqual(['booking']);

    const recommendations = async (key: string) =>
      (await trigger(key, 'recommendation_created')).body as Array<{ id: string }>;
    expect((await recommendations(keyA)).map((e) => e.id)).toEqual([forA.id]);
    expect((await recommendations(keyB)).map((e) => e.id)).toEqual([forB.id]);
    for (const type of OUTBOUND_EVENT_TYPES) {
      const text = JSON.stringify((await trigger(keyB, type)).body);
      expect(text).not.toContain('Running Shoes');
      expect(text).not.toContain(GOOGLE_A.id);
      expect(text).not.toContain(ORG_A.id);
    }
  });
});

describe('POST /zapier/events', () => {
  let key: string;
  beforeEach(async () => {
    seedCampaigns();
    key = await keyFor();
  });

  it('takes a lead from a CRM with its click id and utm fields', async () => {
    const before = untouched();
    const res = await send(key, {
      type: 'lead',
      external_id: 'contact-88123',
      source_app: 'HubSpot',
      occurred_at: '2026-12-03T09:30:00Z',
      title: 'Demo request',
      attribution: {
        gclid: 'Cj0KCQiA-click',
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'winter-boots',
      },
    });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: expect.any(String), duplicate: false, attribution: 'click_id' });
    expect(stored()).toEqual([
      {
        id: res.body.id,
        organization_id: ORG_A.id,
        oauth_grant_id: ctx.oauthGrants[0]!.id,
        type: 'lead',
        source_app: 'HubSpot',
        external_id: 'contact-88123',
        occurred_at: '2026-12-03T09:30:00.000Z',
        received_at: new Date(NOW).toISOString(),
        amount_micros: null,
        currency: null,
        quantity: null,
        sku: null,
        title: 'Demo request',
        customer_hash: null,
        attribution: 'click_id',
        campaign_id: null,
        google_campaign_id: null,
        gclid: 'Cj0KCQiA-click',
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'winter-boots',
      },
    ]);
    expect(untouched()).toBe(before);
    expect(ctx.auditEntries.filter((e) => e.action !== 'zapier.connected')).toEqual([]);
  });

  it('takes a sale from a payment tool and ties it to the campaign it names', async () => {
    const before = untouched();
    const res = await send(key, {
      type: 'sale',
      external_id: 'ch_3PabcXYZ',
      source_app: 'Stripe',
      amount: '49.90',
      currency: 'USD',
      quantity: 1,
      sku: 'BOOT-42',
      title: 'Winter boots',
      attribution: { google_campaign_id: '9001', gclid: 'Cj0-sale' },
    });

    expect(res.status).toBe(201);
    expect(res.body.attribution).toBe('campaign');
    expect(stored()[0]).toMatchObject({
      type: 'sale',
      amount_micros: 49_900_000,
      currency: 'USD',
      quantity: 1,
      sku: 'BOOT-42',
      attribution: 'campaign',
      campaign_id: GOOGLE_A.id,
      google_campaign_id: '9001',
      occurred_at: new Date(NOW).toISOString(),
    });
    const listed = (await events(CUSTOMER_A.id)).body.data[0];
    expect(listed).toMatchObject({
      amount_micros: 49_900_000,
      attribution: 'campaign',
      campaign_id: GOOGLE_A.id,
    });
    expect(untouched()).toBe(before);
  });

  it('takes a booking with no attribution and invents none', async () => {
    const res = await send(key, {
      type: 'booking',
      external_id: 'evt_calendly_1',
      source_app: 'Calendly',
      occurred_at: '2026-12-04T08:00:00+01:00',
      title: 'Intro call',
    });
    expect(res.status).toBe(201);
    expect(res.body.attribution).toBe('none');
    expect(stored()[0]).toMatchObject({
      type: 'booking',
      attribution: 'none',
      campaign_id: null,
      gclid: null,
      utm_source: null,
      occurred_at: '2026-12-04T07:00:00.000Z',
    });
  });

  it('takes conversions, revenue, expenses and stock counts', async () => {
    const before = untouched();
    const sent = [
      { type: 'conversion', source_app: 'Typeform', attribution: { utm_source: 'newsletter' } },
      { type: 'revenue', source_app: 'QuickBooks', amount: 1250, currency: 'EUR' },
      { type: 'expense', source_app: 'QuickBooks', amount: '310.5', currency: 'EUR' },
      { type: 'inventory', source_app: 'Airtable', quantity: 0, sku: 'BOOT-42' },
    ];
    for (const [index, body] of sent.entries()) {
      const res = await send(key, { external_id: `row-${index}`, ...body });
      expect(res.status, body.type).toBe(201);
    }
    expect(
      stored().map((e) => [e.type, e.amount_micros, e.currency, e.quantity, e.attribution]),
    ).toEqual([
      ['conversion', null, null, null, 'utm'],
      ['revenue', 1_250_000_000, 'EUR', null, 'none'],
      ['expense', 310_500_000, 'EUR', null, 'none'],
      // Nothing in stock is a count, not a missing one.
      ['inventory', null, null, 0, 'none'],
    ]);
    expect(untouched()).toBe(before);
  });

  it('keeps a customer reference only as a hash, and returns it nowhere', async () => {
    const reference = 'cus_PRIVATE_771203';
    const res = await send(key, {
      type: 'customer',
      external_id: 'cust-1',
      source_app: 'Shopify POS',
      customer_ref: reference,
      // Not part of the contract: dropped, never stored.
      email: 'private.person@example.com',
      phone: '+15551230000',
      name: 'Private Person',
    });
    expect(res.status).toBe(201);
    await send(key, event({ external_id: 'no-customer' }));

    expect(stored()[0]!.customer_hash).toBe(hashCustomerRef(ORG_A.id, reference));
    expect(stored()[0]!.customer_hash).toMatch(/^[0-9a-f]{64}$/);
    const hash = stored()[0]!.customer_hash!;

    const list = await events(CUSTOMER_A.id);
    expect(list.body.data.map((e: { has_customer: boolean }) => e.has_customer)).toEqual([
      false,
      true,
    ]);
    const everything = JSON.stringify([
      res.body,
      list.body,
      (await status(CUSTOMER_A.id)).body,
      ctx.externalEvents,
      ctx.auditEntries,
      ctx.oauthGrants,
      ctx.oauthCodes,
      ctx.oauthTokens,
    ]);
    for (const secret of [reference, 'private.person', '5551230000', 'Private Person']) {
      expect(everything).not.toContain(secret);
    }
    // The hash stays in the store: no response carries it.
    expect(JSON.stringify([res.body, list.body, (await status(CUSTOMER_A.id)).body])).not.toContain(
      hash,
    );

    // The same customer in another organization hashes differently.
    const keyB = await keyFor(CUSTOMER_B.id);
    await send(keyB, {
      type: 'customer',
      external_id: 'c',
      source_app: 'x',
      customer_ref: reference,
    });
    expect(stored(ORG_B.id)[0]!.customer_hash).not.toBe(hash);
  });

  it('never works attribution out from names, utm text or sample campaigns', async () => {
    const attributionOf = async (attribution: object, n: number) => {
      const res = await send(key, event({ external_id: `guess-${n}`, attribution }));
      expect(res.status).toBe(201);
      return [res.body.attribution, stored().at(-1)!.campaign_id];
    };
    const cases: Array<[object, string]> = [
      // A utm_campaign equal to a campaign's name, or to its Google id.
      [{ utm_campaign: 'Running Shoes' }, 'utm'],
      [{ utm_campaign: '9001' }, 'utm'],
      [{ utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'Running Shoes' }, 'utm'],
      [{ gclid: 'Running Shoes' }, 'click_id'],
      [{ gclid: '9001' }, 'click_id'],
      // A Google campaign id AdNest has not synced.
      [{ google_campaign_id: '424242' }, 'none'],
      [{ google_campaign_id: '424242', utm_campaign: 'Running Shoes' }, 'utm'],
      [{ google_campaign_id: '424242', gclid: 'abc', utm_source: 'google' }, 'click_id'],
      // AdNest's own id for the campaign is not Google's.
      [{ google_campaign_id: '900' }, 'none'],
      // A sample campaign is not a Google Ads campaign, whatever its id.
      [{ google_campaign_id: '7777' }, 'none'],
      [{}, 'none'],
    ];
    for (const [n, [attribution, expected]] of cases.entries()) {
      expect(await attributionOf(attribution, n), JSON.stringify(attribution)).toEqual([
        expected,
        null,
      ]);
    }
    // A title or sku naming the campaign changes nothing either.
    const named = await send(key, event({ external_id: 'named', title: 'Running Shoes' }));
    expect(named.body.attribution).toBe('none');
    // A removed campaign AdNest still holds is still that campaign: the id was sent.
    ctx.campaigns.set(GOOGLE_A.id, { ...GOOGLE_A, status: 'removed' });
    const res = await send(
      key,
      event({ external_id: 'x', attribution: { google_campaign_id: '9001' } }),
    );
    expect(res.body.attribution).toBe('campaign');
  });

  it('refuses what it cannot store, with a 400 and nothing stored', async () => {
    const before = untouched();
    const ahead = (ms: number) => new Date(NOW + ms).toISOString();
    const bad: Array<[string, unknown]> = [
      ['a list', [event()]],
      ['an empty list', []],
      ['no type', { external_id: '1', source_app: 'x' }],
      ['an unknown type', event({ type: 'refund' })],
      ['no external_id', { type: 'lead', source_app: 'HubSpot' }],
      ['an empty external_id', event({ external_id: ' ' })],
      ['no source_app', { type: 'lead', external_id: '1' }],
      ['an amount without a currency', event({ amount: '10' })],
      ['a negative amount', event({ amount: '-5', currency: 'USD' })],
      ['a negative number', event({ amount: -5, currency: 'USD' })],
      ['seven decimals', event({ amount: '1.1234567', currency: 'USD' })],
      ['seven decimals as a number', event({ amount: 1.1234567, currency: 'USD' })],
      ['a float that is not exact', event({ amount: 0.1 + 0.2, currency: 'USD' })],
      ['an exponent', event({ amount: '1e3', currency: 'USD' })],
      ['a number too large to print plainly', event({ amount: 1e21, currency: 'USD' })],
      ['an amount past what micros can hold', event({ amount: '9007199255', currency: 'USD' })],
      ['a comma', event({ amount: '49,90', currency: 'USD' })],
      ['a currency symbol', event({ amount: '$49.90', currency: 'USD' })],
      ['a lower-case currency', event({ amount: '1', currency: 'usd' })],
      ['a date more than a day ahead', event({ occurred_at: ahead(DAY + 60_000) })],
      ['a date without a time zone', event({ occurred_at: '2026-12-01T10:00:00' })],
      ['a negative quantity', event({ quantity: -1 })],
      ['a campaign id that is not digits', event({ attribution: { google_campaign_id: 'abc' } })],
      ['attribution as text', event({ attribution: 'campaign' })],
    ];
    for (const [what, body] of bad) {
      const res = await send(key, body);
      expect(res.status, what).toBe(400);
      expect(res.body).toEqual({
        error: { code: 'validation_error', message: expect.any(String) },
      });
    }
    // Not JSON at all.
    const text = await request(ctx.app)
      .post(v1('/zapier/events'))
      .set(withKey(key))
      .set('Content-Type', 'application/json')
      .send('{"type": "lead", ');
    expect(text.status).toBe(400);
    const form = await request(ctx.app)
      .post(v1('/zapier/events'))
      .set(withKey(key))
      .type('form')
      .send('type=lead&external_id=1&source_app=HubSpot');
    expect(form.status).toBe(400);

    expect(ctx.externalEvents).toEqual([]);
    expect(untouched()).toBe(before);

    // The edges that are allowed.
    for (const [n, ok] of [
      event({ occurred_at: ahead(DAY - 60_000) }),
      event({ occurred_at: '2019-01-01T00:00:00Z' }),
      event({ amount: '0', currency: 'USD' }),
      event({ amount: '0.000001', currency: 'USD' }),
      event({ amount: 0.07, currency: 'USD' }),
    ].entries()) {
      expect((await send(key, { ...ok, external_id: `ok-${n}` })).status).toBe(201);
    }
    expect(stored().map((e) => e.amount_micros)).toEqual([null, null, 0, 1, 70_000]);
  });

  it('does not repeat what was sent in a validation message', async () => {
    const res = await send(key, {
      type: 'lead',
      source_app: 'HubSpot',
      customer_ref: 'cus_PRIVATE_771203',
      amount: 'SECRET-AMOUNT',
      attribution: { gclid: 'Cj0-PRIVATE-CLICK', google_campaign_id: 'PRIVATE-ID' },
    });
    expect(res.status).toBe(400);
    const body = JSON.stringify(res.body);
    for (const sent of ['cus_PRIVATE_771203', 'SECRET-AMOUNT', 'Cj0-PRIVATE-CLICK', 'PRIVATE-ID']) {
      expect(body).not.toContain(sent);
    }
    expect(body).not.toContain(key);
  });

  it('stores an event once: sending it again changes nothing and says so', async () => {
    const first = await send(key, {
      type: 'sale',
      external_id: 'order-1',
      source_app: 'Stripe',
      amount: '49.90',
      currency: 'USD',
      attribution: { google_campaign_id: '9001' },
    });
    expect(first.status).toBe(201);
    const kept = JSON.stringify(stored());

    nowMs += HOUR / 2;
    // A plain retry.
    const retry = await send(key, {
      type: 'sale',
      external_id: 'order-1',
      source_app: 'Stripe',
      amount: '49.90',
      currency: 'USD',
      attribution: { google_campaign_id: '9001' },
    });
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ id: first.body.id, duplicate: true, attribution: 'campaign' });

    // The same record with everything else different: still the first one, unchanged.
    const changed = await send(key, {
      type: 'expense',
      external_id: 'order-1',
      source_app: 'Stripe',
      amount: '999',
      currency: 'EUR',
      customer_ref: 'cus_1',
      occurred_at: '2026-11-01T00:00:00Z',
      attribution: { utm_source: 'other' },
    });
    expect(changed.status).toBe(200);
    expect(changed.body).toEqual({ id: first.body.id, duplicate: true, attribution: 'campaign' });
    expect(JSON.stringify(stored())).toBe(kept);
    expect((await status(CUSTOMER_A.id)).body.summary).toMatchObject({
      total: 1,
      rows: [expect.objectContaining({ type: 'sale', currency: 'USD', amount_micros: 49_900_000 })],
    });

    // A repeat that is not valid is refused, not answered as a duplicate.
    expect(
      (await send(key, { type: 'sale', external_id: 'order-1', source_app: 'Stripe', amount: '1' }))
        .status,
    ).toBe(400);

    // Another connection of the same organization sending the same record is still a repeat.
    const second = await keyFor(CUSTOMER_A.id);
    const viaSecond = await send(second, {
      type: 'sale',
      external_id: 'order-1',
      source_app: 'Stripe',
    });
    expect(viaSecond.status).toBe(200);
    expect(stored()).toHaveLength(1);
    expect(stored()[0]!.oauth_grant_id).toBe(ctx.oauthGrants[0]!.id);
  });

  it('treats the same id from another tool or another organization as a new event', async () => {
    const body = { type: 'sale', external_id: 'order-1', source_app: 'Stripe' };
    expect((await send(key, body)).status).toBe(201);
    const otherTool = await send(key, { ...body, source_app: 'PayPal' });
    expect(otherTool.status).toBe(201);
    expect(otherTool.body.duplicate).toBe(false);

    const keyB = await keyFor(CUSTOMER_B.id);
    const otherOrg = await send(keyB, body);
    expect(otherOrg.status).toBe(201);
    expect(otherOrg.body.duplicate).toBe(false);
    expect((await send(keyB, body)).status).toBe(200);

    expect(stored(ORG_A.id)).toHaveLength(2);
    expect(stored(ORG_B.id)).toHaveLength(1);
    expect(new Set(ctx.externalEvents.map((e) => e.id)).size).toBe(3);
  });

  it('records when a connection was last used', async () => {
    expect(ctx.oauthGrants[0]!.last_used_at).toBeNull();
    await send(key, event());
    await vi.waitFor(() =>
      expect(ctx.oauthGrants[0]!.last_used_at).toBe(new Date(NOW).toISOString()),
    );
    // Not rewritten on every call: at most once a minute.
    nowMs += 30_000;
    await send(key, event({ external_id: 'rec-2' }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ctx.oauthGrants[0]!.last_used_at).toBe(new Date(NOW).toISOString());
    nowMs += 31_000;
    await send(key, event({ external_id: 'rec-3' }));
    await vi.waitFor(() =>
      expect(ctx.oauthGrants[0]!.last_used_at).toBe(new Date(NOW + 61_000).toISOString()),
    );
    expect((await status(CUSTOMER_A.id)).body.grants[0].last_used_at).toBe(
      new Date(NOW + 61_000).toISOString(),
    );
  });
});

describe('the limit on calls per connection', () => {
  it('answers 429 with Retry-After once a connection is over its limit, and only that one', async () => {
    await setup({ zapierRateLimitPerMinute: 3 });
    const first = await keyFor(CUSTOMER_A.id);
    const second = await keyFor(CUSTOMER_A.id);
    const other = await keyFor(CUSTOMER_B.id);

    // Every route counts toward the same limit, refused ones too.
    expect((await me(first)).status).toBe(200);
    expect((await send(first, event())).status).toBe(201);
    expect((await send(first, { type: 'nonsense' })).status).toBe(400);

    for (const call of [me(first), send(first, event({ external_id: 'rec-2' }))]) {
      const limited = await call;
      expect(limited.status).toBe(429);
      expect(limited.body).toEqual({
        error: { code: 'rate_limited', message: 'Too many requests. Try again later.' },
      });
      const wait = Number(limited.headers['retry-after']);
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(60);
      expect(JSON.stringify(limited.body)).not.toContain(first);
    }
    expect(stored()).toHaveLength(1);

    // Another connection of the same organization, another organization's and the people's
    // own pages are not held back.
    expect((await me(second)).status).toBe(200);
    expect((await me(other)).status).toBe(200);
    expect((await status(CUSTOMER_A.id)).status).toBe(200);
  });

  it('does not count /zapier calls against the limit on everything else, or the reverse', async () => {
    await setup({ rateLimit: { limit: 2 }, zapierRateLimitPerMinute: 50 });
    // Allowing is a person's call and counts toward the general limit; Zapier's exchange of
    // the code at /oauth/token does not.
    const key = await keyFor();
    for (let n = 0; n < 6; n += 1) {
      expect((await request(ctx.app).get(v1('/zapier/me')).set(withKey(key))).status).toBe(200);
    }
    // The general limit (2) was used by allowing and this call; the next is refused.
    expect((await status(CUSTOMER_A.id)).status).toBe(200);
    expect((await status(CUSTOMER_A.id)).status).toBe(429);
    expect((await request(ctx.app).get(v1('/zapier/me')).set(withKey(key))).status).toBe(200);
  });

  it('slows an address that keeps sending wrong tokens', async () => {
    const unknown = generateAccessToken().value;
    let last = 0;
    for (let n = 0; n < 61; n += 1) {
      last = (await request(ctx.app).get(v1('/zapier/me')).set(withKey(unknown))).status;
      if (n < 60) expect(last).toBe(401);
    }
    expect(last).toBe(429);
  });
});

describe('GET /org/zapier and /org/zapier/events', () => {
  let key: string;
  beforeEach(async () => {
    seedCampaigns();
  });

  it('says whether Zapier is connected and whether it can be', async () => {
    const none = await status(MEMBER_A.id);
    expect(none.status).toBe(200);
    expect(zapierStatusSchema.parse(none.body)).toEqual({
      connected: false,
      grants: [],
      oauth_available: true,
      last_event_at: null,
      summary: { days: 30, total: 0, rows: [] },
    });

    // Allowing alone connects nothing; the exchange does.
    const code = await codeFor();
    expect((await status(MEMBER_A.id)).body.connected).toBe(false);
    expect((await exchange(code)).status).toBe(200);
    expect((await status(MEMBER_A.id)).body.connected).toBe(true);
    expect((await request(ctx.app).get(v1('/org/zapier'))).status).toBe(401);
  });

  it('counts the last 30 days by type and currency, never adding currencies together', async () => {
    key = await keyFor();
    const sale = (id: string, over: object) =>
      send(key, { type: 'sale', external_id: id, source_app: 'Stripe', ...over });

    // Received 31 days ago: in the list, not in the 30-day summary.
    nowMs = NOW - 31 * DAY;
    await sale('old', { amount: '1000', currency: 'USD' });
    nowMs = NOW - 2 * DAY;
    await sale('s1', {
      amount: '49.90',
      currency: 'USD',
      attribution: { google_campaign_id: '9001' },
    });
    await sale('s2', { amount: '10', currency: 'USD' });
    await sale('s3', { amount: '5', currency: 'EUR', attribution: { utm_source: 'mail' } });
    await sale('s4', { amount: 20, currency: 'EUR', attribution: { google_campaign_id: '9001' } });
    await send(key, event({ external_id: 'l1', attribution: { gclid: 'abc' } }));
    nowMs = NOW - HOUR;
    await send(key, event({ external_id: 'l2' }));
    nowMs = NOW;

    const res = await status(CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(res.body.last_event_at).toBe(new Date(NOW - HOUR).toISOString());
    expect(res.body.summary).toEqual({
      days: 30,
      total: 6,
      rows: [
        {
          type: 'lead',
          currency: null,
          count: 2,
          amount_micros: null,
          attributed_to_campaign: 0,
          unattributed: 1,
        },
        {
          type: 'sale',
          currency: 'EUR',
          count: 2,
          amount_micros: 25_000_000,
          attributed_to_campaign: 1,
          unattributed: 0,
        },
        {
          type: 'sale',
          currency: 'USD',
          count: 2,
          amount_micros: 59_900_000,
          attributed_to_campaign: 1,
          unattributed: 1,
        },
      ],
    });
    expect((await events(CUSTOMER_A.id)).body.total).toBe(7);
  });

  it('lists events newest first in pages, without the customer hash or the click id', async () => {
    key = await keyFor();
    for (let n = 1; n <= 5; n += 1) {
      nowMs = NOW + n * 1000;
      await send(
        key,
        event({
          external_id: `rec-${n}`,
          customer_ref: `cus_${n}_PRIVATE`,
          attribution: { gclid: `click-${n}-PRIVATE`, google_campaign_id: '9001' },
        }),
      );
    }

    const all = await events(MEMBER_A.id);
    expect(all.status).toBe(200);
    const page = externalEventPageSchema.parse(all.body);
    expect(page.total).toBe(5);
    expect(page.data.map((e) => e.external_id)).toEqual([
      'rec-5',
      'rec-4',
      'rec-3',
      'rec-2',
      'rec-1',
    ]);
    expect(Object.keys(all.body.data[0]).sort()).toEqual(
      [
        'amount_micros',
        'attribution',
        'campaign_id',
        'currency',
        'external_id',
        'has_customer',
        'id',
        'occurred_at',
        'quantity',
        'received_at',
        'sku',
        'source_app',
        'title',
        'type',
        'utm_campaign',
        'utm_medium',
        'utm_source',
      ].sort(),
    );
    const text = JSON.stringify(all.body);
    expect(text).not.toContain('PRIVATE');
    for (const row of ctx.externalEvents) expect(text).not.toContain(row.customer_hash!);

    const ids = async (query: string) =>
      ((await events(CUSTOMER_A.id, query)).body.data as Array<{ external_id: string }>).map(
        (e) => e.external_id,
      );
    expect(await ids('?limit=2')).toEqual(['rec-5', 'rec-4']);
    expect(await ids('?limit=2&offset=2')).toEqual(['rec-3', 'rec-2']);
    expect(await ids('?limit=2&offset=4')).toEqual(['rec-1']);
    expect(await ids('?offset=5')).toEqual([]);
    expect((await events(CUSTOMER_A.id, '?limit=2&offset=4')).body.total).toBe(5);
    for (const query of ['?limit=101', '?limit=0', '?offset=-1', '?limit=abc']) {
      expect((await events(CUSTOMER_A.id, query)).status, query).toBe(400);
    }
    expect((await request(ctx.app).get(v1('/org/zapier/events'))).status).toBe(401);
  });
});

describe('GET /zapier/triggers/:type', () => {
  let key: string;
  let serial = 0;
  const uuid = (n: number) => `22222222-0000-4000-8000-${String(n).padStart(12, '0')}`;

  /** A request placed straight in the store, as the database would hold it. */
  const seedRequest = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => {
    serial += 1;
    const seeded: ApprovalRequest = {
      id: uuid(serial),
      organization_id: ORG_A.id,
      campaign_id: GOOGLE_A.id,
      campaign_name: GOOGLE_A.name,
      kind: 'campaign.set_daily_budget',
      proposed: { daily_budget_micros: 55_000_000 },
      previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
      note: null,
      source: 'person',
      reason: null,
      evidence: null,
      status: 'approved',
      requested_by: CUSTOMER_A.id,
      decided_by: CUSTOMER_A.id,
      decided_at: '2026-12-01T10:00:00.000Z',
      decision_note: null,
      created_at: '2026-12-01T09:00:00.000Z',
      ...over,
    };
    ctx.approvals.set(seeded.id, seeded);
    return seeded;
  };
  /** An attempt to apply it in Google Ads, as `change_actions` keeps it. */
  const seedAttempt = (
    requestRow: ApprovalRequest,
    over: { status?: string; finished_at?: string | null; error?: string | null } = {},
  ) => {
    const attempt = {
      id: crypto.randomUUID(),
      organization_id: requestRow.organization_id,
      approval_request_id: requestRow.id,
      campaign_id: requestRow.campaign_id,
      kind: requestRow.kind,
      provider: 'google_ads' as const,
      executed_by: CUSTOMER_A.id,
      started_at: '2026-12-01T10:00:01.000Z',
      status: 'succeeded',
      already_applied: false,
      verified: true,
      error: null,
      finished_at: '2026-12-01T10:00:05.000Z' as string | undefined,
      ...over,
    };
    ctx.changeActions.push(attempt as (typeof ctx.changeActions)[number]);
    return attempt;
  };
  const fetched = async (type: string, withKeyValue: string = key) => {
    const res = await trigger(withKeyValue, type);
    expect(res.status).toBe(200);
    return outboundEventListSchema.parse(res.body);
  };

  beforeEach(async () => {
    serial = 0;
    seedCampaigns();
    key = await keyFor();
  });

  it('reports a budget change only once it was applied in Google Ads', async () => {
    const applied = seedRequest();
    seedAttempt(applied, {
      status: 'failed',
      error: 'Google refused',
      finished_at: '2026-12-01T10:00:02.000Z',
    });
    const succeeded = seedAttempt(applied);
    const failedOnly = seedRequest();
    seedAttempt(failedOnly, { status: 'failed', error: 'Google refused' });
    const running = seedRequest();
    const runningAttempt = seedAttempt(running, { status: 'executing', finished_at: null });
    seedRequest(); // approved, never attempted
    const rejected = seedRequest({ status: 'rejected' });
    seedAttempt(rejected);
    seedRequest({ status: 'pending', decided_at: null, decided_by: null });

    const first = await fetched('campaign_budget_changed');
    expect(first).toEqual([
      {
        id: applied.id,
        type: 'campaign_budget_changed',
        occurred_at: succeeded.finished_at,
        summary: expect.stringContaining('Running Shoes'),
        campaign_id: GOOGLE_A.id,
        campaign_name: 'Running Shoes',
        previous_daily_budget_micros: 50_000_000,
        daily_budget_micros: 55_000_000,
        currency: 'USD',
        status: null,
        source: null,
        url: 'http://localhost:5173/app/approvals',
      },
    ]);
    // Asked again: the same ids, so Zapier acts on each once.
    expect(await fetched('campaign_budget_changed')).toEqual(first);

    // The running attempt finishes: now it is reported, newest first.
    Object.assign(runningAttempt, { status: 'succeeded', finished_at: '2026-12-02T08:00:00.000Z' });
    expect((await fetched('campaign_budget_changed')).map((e) => e.id)).toEqual([
      running.id,
      applied.id,
    ]);
    // A budget change is not a status change or a new campaign.
    expect(await fetched('campaign_status_changed')).toEqual([]);
    expect(await fetched('campaign_created')).toEqual([]);
  });

  it('reports applied pauses, resumes and created campaigns each under their own trigger', async () => {
    const paused = seedRequest({ kind: 'campaign.set_status', proposed: { status: 'paused' } });
    seedAttempt(paused);
    const resumed = seedRequest({ kind: 'campaign.set_status', proposed: { status: 'enabled' } });
    seedAttempt(resumed, { finished_at: '2026-12-02T10:00:05.000Z' });
    const created = seedRequest({
      kind: 'campaign.create',
      campaign_id: null,
      campaign_name: 'Snowboards for Beginners',
      proposed: {
        campaign: {
          plan_id: 'plan-1',
          name: 'Snowboards for Beginners',
          currency: 'USD',
          daily_budget_micros: 15_000_000,
          bidding: { strategy: 'maximize_clicks', target_cpa_micros: null },
          geo_targets: [],
          language: { resource_name: 'languageConstants/1000', name: 'English' },
          final_url: 'https://example.com',
          ad_groups: [],
          negative_keywords: [],
          eu_political_advertising: 'does_not_contain',
        } as NonNullable<ApprovalRequest['proposed']['campaign']>,
      },
      previous: { daily_budget_micros: null, status: 'paused', currency: 'USD' },
    });
    seedAttempt(created);
    // A keyword change that was applied belongs to no trigger.
    const keyword = seedRequest({
      kind: 'keyword.set_status',
      proposed: {
        status: 'paused',
        keyword: { text: 'boots', match_type: 'exact' } as NonNullable<
          ApprovalRequest['proposed']['keyword']
        >,
      },
    });
    seedAttempt(keyword);

    const statusEvents = await fetched('campaign_status_changed');
    expect(statusEvents.map((e) => [e.id, e.status, e.daily_budget_micros])).toEqual([
      [resumed.id, 'enabled', null],
      [paused.id, 'paused', null],
    ]);
    expect(await fetched('campaign_created')).toEqual([
      expect.objectContaining({
        id: created.id,
        type: 'campaign_created',
        campaign_id: null,
        campaign_name: 'Snowboards for Beginners',
        daily_budget_micros: 15_000_000,
        previous_daily_budget_micros: null,
        currency: 'USD',
        // AdNest only ever creates a campaign paused.
        status: 'paused',
      }),
    ]);
    expect(await fetched('campaign_budget_changed')).toEqual([]);
  });

  it('a change approved on a sample campaign is not reported: nothing was applied in Google', async () => {
    await request(ctx.app)
      .post(v1(`/admin/organizations/${ORG_A.id}/sample-campaigns`))
      .set(await session(ADMIN.id));
    const brand = [...ctx.campaigns.values()].find(
      (c) => c.organization_id === ORG_A.id && c.external_id === 'sample-1',
    )!;
    const proposed = await request(ctx.app)
      .post(v1('/org/approvals'))
      .set(await session(CUSTOMER_A.id))
      .send({
        kind: 'campaign.set_daily_budget',
        campaign_id: brand.id,
        daily_budget_micros: Math.round(brand.daily_budget_micros! * 1.1),
      });
    expect(proposed.status).toBe(201);
    // A person's proposal is not a recommendation.
    expect(await fetched('recommendation_created')).toEqual([]);

    const decided = await request(ctx.app)
      .post(v1(`/org/approvals/${proposed.body.id}/decision`))
      .set(await session(CUSTOMER_A.id))
      .send({ decision: 'approve' });
    expect(decided.status).toBe(200);
    expect(ctx.approvals.get(proposed.body.id)!.status).toBe('approved');
    expect(await fetched('campaign_budget_changed')).toEqual([]);
  });

  it('lists what the AI and the rules proposed while it waits, never a person’s proposal', async () => {
    const waiting = { status: 'pending' as const, decided_at: null, decided_by: null };
    const fromAi = seedRequest({
      ...waiting,
      source: 'ai',
      requested_by: null,
      reason: 'Low cost per conversion.',
      created_at: '2026-12-02T09:00:00.000Z',
    });
    const fromRule = seedRequest({
      ...waiting,
      source: 'rule',
      requested_by: null,
      kind: 'campaign.set_status',
      proposed: { status: 'paused' },
      created_at: '2026-12-03T09:00:00.000Z',
    });
    seedRequest({ ...waiting, source: 'person' });
    seedRequest({ source: 'ai', status: 'rejected' });
    const appliedAi = seedRequest({ source: 'ai' });
    seedAttempt(appliedAi);

    const list = await fetched('recommendation_created');
    expect(list).toEqual([
      expect.objectContaining({
        id: fromRule.id,
        type: 'recommendation_created',
        source: 'rule',
        status: 'paused',
        daily_budget_micros: null,
        currency: null,
        occurred_at: '2026-12-03T09:00:00.000Z',
      }),
      expect.objectContaining({
        id: fromAi.id,
        source: 'ai',
        status: null,
        previous_daily_budget_micros: 50_000_000,
        daily_budget_micros: 55_000_000,
        currency: 'USD',
        summary: expect.stringMatching(/^Waiting for approval: /),
      }),
    ]);
    expect(await fetched('recommendation_created')).toEqual(list);

    // Once an owner decides, it is no longer a waiting recommendation.
    ctx.approvals.set(fromAi.id, { ...fromAi, status: 'rejected', decided_by: CUSTOMER_A.id });
    expect((await fetched('recommendation_created')).map((e) => e.id)).toEqual([fromRule.id]);
  });

  it('never returns more than 50, newest first', async () => {
    for (let n = 0; n < 60; n += 1) {
      const minute = String(n).padStart(2, '0');
      seedRequest({
        status: 'pending',
        decided_at: null,
        decided_by: null,
        source: 'ai',
        created_at: `2026-12-02T09:${minute}:00.000Z`,
      });
      seedAttempt(seedRequest(), { finished_at: `2026-12-02T10:${minute}:00.000Z` });
    }
    for (const type of ['recommendation_created', 'campaign_budget_changed']) {
      const list = await fetched(type);
      expect(list).toHaveLength(50);
      const times = list.map((e) => e.occurred_at);
      expect(times).toEqual([...times].sort().reverse());
      expect(times[0]).toMatch(/:59:00\.000Z$/);
      expect(new Set(list.map((e) => e.id)).size).toBe(50);
    }
  });

  it('turns the account audit’s findings into alerts with the same ids all day', async () => {
    // Google reports the campaign as unable to serve: a high-impact finding of the audit.
    const notServing = (campaignId: string) => ({
      campaign_id: campaignId,
      channel_type: 'SEARCH',
      bidding_strategy_type: 'TARGET_SPEND',
      primary_status: 'NOT_ELIGIBLE',
      primary_status_reasons: [],
      optimization_score: null,
      search_impression_share: null,
      search_budget_lost_impression_share: null,
      search_rank_lost_impression_share: null,
      ad_strengths: [],
    });
    await ctx.repos.accountSignals.replaceCampaignStates(
      ORG_A.id,
      [notServing(GOOGLE_A.id)],
      new Date(NOW).toISOString(),
    );
    await ctx.repos.accountSignals.replaceCampaignStates(
      ORG_B.id,
      [notServing(GOOGLE_B.id)],
      new Date(NOW).toISOString(),
    );

    const first = await fetched('performance_alert');
    expect(first).toContainEqual(
      expect.objectContaining({
        id: `campaign_not_serving:${GOOGLE_A.id}:2026-12-03`,
        source: 'high',
        campaign_id: GOOGLE_A.id,
        campaign_name: 'Running Shoes',
      }),
    );
    // The other organization's campaign is its own alert, never this one's.
    expect(JSON.stringify(first)).not.toContain(GOOGLE_B.id);
    expect(JSON.stringify(first)).not.toContain('Other Org Boots');
    for (const alert of first) {
      expect(alert).toMatchObject({
        type: 'performance_alert',
        occurred_at: '2026-12-03T00:00:00.000Z',
        url: 'http://localhost:5173/app',
      });
      expect(alert.id).toMatch(/^[a-z_]+:(account|[0-9a-f-]{36}):2026-12-03$/);
      expect(['high', 'medium']).toContain(alert.source);
      expect(alert.summary).not.toBe('');
    }
    nowMs += 3 * HOUR;
    // The access token is an hour old by now: Zapier would have refreshed it.
    key = await keyFor();
    expect(await fetched('performance_alert')).toEqual(first);
    // An organization with no Google Ads campaigns has nothing to be alerted about.
    ctx.campaigns.clear();
    expect(await fetched('performance_alert')).toEqual([]);
  });

  it('answers every trigger with a list in the contract’s shape, and changes nothing by reading', async () => {
    seedAttempt(seedRequest());
    seedAttempt(seedRequest({ kind: 'campaign.set_status', proposed: { status: 'paused' } }));
    seedRequest({ status: 'pending', decided_at: null, decided_by: null, source: 'ai' });
    await send(key, event());
    await vi.waitFor(() => expect(ctx.oauthGrants[0]!.last_used_at).not.toBeNull());

    const everything = () =>
      JSON.stringify({
        fixed: untouched(),
        oauthGrants: ctx.oauthGrants,
        oauthCodes: ctx.oauthCodes,
        oauthTokens: ctx.oauthTokens,
        externalEvents: ctx.externalEvents,
        auditEntries: ctx.auditEntries,
        aiRuns: ctx.aiRuns,
        usageEvents: ctx.usageEvents,
        jobs: ctx.jobs,
      });
    const before = everything();
    for (const type of OUTBOUND_EVENT_TYPES) {
      const res = await trigger(key, type);
      expect(res.status, type).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      const list = outboundEventListSchema.parse(res.body);
      expect(list.length).toBeLessThanOrEqual(50);
      for (const item of list) expect(item.type).toBe(type);
      expect((await trigger(key, type)).body).toEqual(res.body);
    }
    expect(everything()).toBe(before);
  });

  it('refuses a trigger it does not have', async () => {
    for (const type of [
      'campaign_deleted',
      'recommendation_created2',
      'PERFORMANCE_ALERT',
      '%20',
    ]) {
      const res = await trigger(key, type);
      expect(res.status, type).toBe(400);
      expect(res.body.error.code).toBe('validation_error');
    }
    // Triggers are read, never written.
    for (const method of ['post', 'put', 'delete'] as const) {
      const res = await request(ctx.app)
        [method](v1('/zapier/triggers/recommendation_created'))
        .set(withKey(key));
      expect(res.status).toBe(404);
    }
  });
});

describe('the AI is told about events from other tools', () => {
  const generate = vi.fn<AiClient['generate']>();
  const ai = {
    provider: 'ollama',
    local: true,
    model: 'test-model',
    generate,
  } as unknown as AiClient;
  const shown = () => {
    const { user } = generate.mock.calls.at(-1)![0];
    return JSON.parse(
      user.slice(user.indexOf('<account_data>') + 14, user.indexOf('</account_data>')),
    ) as Record<string, unknown>;
  };
  const everythingSent = () => JSON.stringify(generate.mock.calls.map(([input]) => input));
  const suggest = async (userId: string) =>
    request(ctx.app)
      .post(v1('/org/approvals/suggest'))
      .set(await session(userId));

  beforeEach(async () => {
    generate.mockReset();
    generate.mockImplementation(async () => ({
      output: { summary: 'Nothing to change.', proposals: [] } as never,
      model: 'test-model-1',
      usage: { input_tokens: 100, output_tokens: 10 },
    }));
    await setup({ ai: { ai, now: () => new Date(NOW) } });
    for (const organization of [ORG_A, ORG_B]) {
      await request(ctx.app)
        .post(v1(`/admin/organizations/${organization.id}/sample-campaigns`))
        .set(await session(ADMIN.id));
    }
    seedCampaigns();
  });

  it('says nothing about them until there are any', async () => {
    const res = await suggest(CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(generate).toHaveBeenCalled();
    expect(shown()).not.toHaveProperty('other_business_events');
    expect(everythingSent()).not.toContain('other_business_events');
  });

  it('gives it the counts by type and currency, and no customer reference or click id', async () => {
    const key = await keyFor();
    const keyB = await keyFor(CUSTOMER_B.id);
    await send(key, {
      type: 'sale',
      external_id: 'order-1',
      source_app: 'Stripe',
      amount: '49.90',
      currency: 'USD',
      customer_ref: 'cus_PRIVATE_771203',
      title: 'PRIVATE-TITLE',
      sku: 'PRIVATE-SKU',
      attribution: { google_campaign_id: '9001', gclid: 'Cj0-PRIVATE-CLICK' },
    });
    await send(key, {
      type: 'sale',
      external_id: 'order-2',
      source_app: 'Stripe',
      amount: '10.10',
      currency: 'USD',
    });
    await send(key, {
      type: 'sale',
      external_id: 'order-3',
      source_app: 'Stripe',
      amount: '5',
      currency: 'EUR',
    });
    await send(
      key,
      event({ external_id: 'PRIVATE-EXTERNAL-ID', attribution: { utm_campaign: 'PRIVATE-UTM' } }),
    );
    await send(keyB, { type: 'booking', external_id: 'b-1', source_app: 'Calendly' });
    const before = untouched();

    expect((await suggest(CUSTOMER_A.id)).status).toBe(200);
    expect(shown().other_business_events).toEqual({
      note: expect.stringContaining('must not be credited to any campaign'),
      rows: [
        {
          type: 'lead',
          count: 1,
          amount: null,
          currency: null,
          attributed_to_campaign: 0,
          without_attribution: 0,
        },
        {
          type: 'sale',
          count: 1,
          amount: 5,
          currency: 'EUR',
          attributed_to_campaign: 0,
          without_attribution: 1,
        },
        {
          type: 'sale',
          count: 2,
          amount: 60,
          currency: 'USD',
          attributed_to_campaign: 1,
          without_attribution: 1,
        },
      ],
    });
    const sent = everythingSent();
    for (const secret of [
      'PRIVATE',
      hashCustomerRef(ORG_A.id, 'cus_PRIVATE_771203'),
      key,
      'booking',
      'Calendly',
    ]) {
      expect(sent).not.toContain(secret);
    }
    // The other organization's AI sees its own event only.
    expect((await suggest(CUSTOMER_B.id)).status).toBe(200);
    expect((shown().other_business_events as { rows: unknown[] }).rows).toEqual([
      expect.objectContaining({ type: 'booking', count: 1 }),
    ]);
    // Reading them for the AI proposed and changed nothing.
    expect(untouched()).toBe(before);
  });

  it('still answers when the events cannot be read', async () => {
    const key = await keyFor();
    await send(key, event());
    vi.spyOn(ctx.repos.externalEvents, 'listSince').mockRejectedValue(new Error('no table'));
    const res = await suggest(CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(shown()).not.toHaveProperty('other_business_events');
  });
});

describe('wrong tokens and the limits of the token endpoints', () => {
  it('slows the wrong token that keeps coming, never a working one from the same address', async () => {
    const good = await keyFor();
    const wrong = generateAccessToken().value;

    for (let i = 0; i < 60; i += 1) expect((await me(wrong)).status).toBe(401);
    const slowed = await me(wrong);
    expect(slowed.status).toBe(429);
    expect(slowed.headers['retry-after']).toBeDefined();

    // Zapier shares its addresses: another organization's working token is not held back.
    expect((await me(good)).status).toBe(200);
    // Nor is a different wrong token refused as "too many": it is simply wrong.
    expect((await me(generateAccessToken().value)).status).toBe(401);
  });

  it('slows a dead refresh token that keeps coming, never another connection’s refresh', async () => {
    const good = await connect();
    const dead = generateRefreshToken().value;
    for (let i = 0; i < 60; i += 1) expectOAuthError(await refreshWith(dead), 'invalid_grant');
    const slowed = await refreshWith(dead);
    expect(slowed.status).toBe(429);
    expect(slowed.body).toEqual({
      error: 'temporarily_unavailable',
      error_description: 'Too many requests. Try again later.',
    });
    expect(Number(slowed.headers['retry-after'])).toBeGreaterThan(0);
    expect(slowed.headers['cache-control']).toBe('no-store');

    // The same address (Zapier's) still refreshes, exchanges and revokes for everyone else.
    const refreshed = await refreshWith(good.refresh_token);
    expect(refreshed.status).toBe(200);
    expect((await exchange(await codeFor(CUSTOMER_B.id))).status).toBe(200);
    expectOAuthError(await refreshWith(generateRefreshToken().value), 'invalid_grant');
    expect((await revokeCall(refreshed.body.access_token)).status).toBe(200);
  });

  it('slows an address that keeps guessing the client secret', async () => {
    const code = await codeFor();
    let last = 0;
    for (let n = 0; n < 61; n += 1) {
      const res = await exchange(code, { client_secret: `guess-${n}-${'x'.repeat(40)}` });
      last = res.status;
      if (n < 60) expectOAuthError(res, 'invalid_client', 401);
    }
    expect(last).toBe(429);
    expect(ctx.oauthGrants).toEqual([]);
  });

  it('does not count the token endpoints against the limit on everything else', async () => {
    await setup({ rateLimit: { limit: 3 } });
    const tokens = await connect();
    let refreshToken = tokens.refresh_token;
    for (let n = 0; n < 8; n += 1) {
      const res = await refreshWith(refreshToken);
      expect(res.status).toBe(200);
      refreshToken = res.body.refresh_token;
    }
    // The general limit (3) was used by allowing and these two; the next is refused.
    expect((await status(CUSTOMER_A.id)).status).toBe(200);
    expect((await consent(CUSTOMER_A.id)).status).toBe(200);
    expect((await consent(CUSTOMER_A.id)).status).toBe(429);
    expect((await refreshWith(refreshToken)).status).toBe(200);
  });
});
