'use strict';

const assert = require('node:assert/strict');
const { afterEach, beforeEach, test } = require('node:test');

const app = require('../app');
const authentication = require('../authentication');
const { DEFAULT_API_URL, addAuthHeader, baseUrl } = require('../lib/request');
const { RefreshAuthError, ThrottledError, ZError, fakeZ, response } = require('./helpers');

const { DEFAULT_WEB_URL, authorizeUrl, webBaseUrl } = authentication.internals;
const { getAccessToken, refreshAccessToken } = authentication.oauth2Config;

const ACCESS = 'adn_at_AccessToken1234567890';
const REFRESH = 'adn_rt_RefreshToken1234567890';
const CLIENT_ID = 'zapier-test-client';
const CLIENT_SECRET = 'test-secret-0123456789abcdef';
const TOKEN_URL = DEFAULT_API_URL + '/api/v1/oauth/token';
const bundle = { authData: { access_token: ACCESS, refresh_token: REFRESH }, inputData: {} };
const ME = {
  organization_id: '3d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a',
  organization_name: 'Snow Shop',
};
const TOKENS = {
  access_token: 'adn_at_New',
  token_type: 'Bearer',
  expires_in: 3600,
  refresh_token: 'adn_rt_New',
  scope: 'events:write events:read',
};

beforeEach(() => {
  process.env.CLIENT_ID = CLIENT_ID;
  process.env.CLIENT_SECRET = CLIENT_SECRET;
});

afterEach(() => {
  delete process.env.ADNEST_API_URL;
  delete process.env.ADNEST_WEB_URL;
  delete process.env.CLIENT_ID;
  delete process.env.CLIENT_SECRET;
});

test('the connection is OAuth 2.0 with PKCE and refresh, labelled by organization', () => {
  assert.equal(authentication.type, 'oauth2');
  assert.equal(authentication.fields, undefined);
  assert.equal(authentication.connectionLabel, '{{organization_name}}');
  const config = authentication.oauth2Config;
  assert.equal(config.scope, 'events:write events:read');
  assert.equal(config.autoRefresh, true);
  assert.equal(config.enablePkce, true);
  assert.equal(typeof config.getAccessToken, 'function');
  assert.equal(typeof config.refreshAccessToken, 'function');
  assert.deepEqual(app.beforeRequest, [addAuthHeader]);
  // Only what Zapier's schema knows is on the definition Zapier reads.
  assert.deepEqual(Object.keys(authentication).sort(), [
    'connectionLabel',
    'oauth2Config',
    'test',
    'type',
  ]);
});

test('the authorize address is the consent page on the web app, with the four parameters', () => {
  assert.deepEqual(authentication.oauth2Config.authorizeUrl, {
    url: DEFAULT_WEB_URL + '/oauth/authorize',
    params: {
      client_id: '{{process.env.CLIENT_ID}}',
      state: '{{bundle.inputData.state}}',
      redirect_uri: '{{bundle.inputData.redirect_uri}}',
      response_type: 'code',
    },
  });
  assert.equal(DEFAULT_WEB_URL, 'https://adnest-web.onrender.com');
  // The secret is never part of what the browser is sent to.
  assert.ok(!JSON.stringify(authentication.oauth2Config.authorizeUrl).includes('CLIENT_SECRET'));
});

test('ADNEST_WEB_URL replaces the default web address and must be https', () => {
  process.env.ADNEST_WEB_URL = 'https://app.example.com/';
  assert.equal(webBaseUrl(), 'https://app.example.com');
  assert.equal(authorizeUrl().url, 'https://app.example.com/oauth/authorize');

  process.env.ADNEST_WEB_URL = 'http://app.example.com';
  assert.throws(() => webBaseUrl(), /ADNEST_WEB_URL must start with https/);
  process.env.ADNEST_WEB_URL = 'not an address';
  assert.throws(() => webBaseUrl(), /ADNEST_WEB_URL is not a web address/);
  process.env.ADNEST_WEB_URL = 'http://localhost:5173';
  assert.equal(webBaseUrl(), 'http://localhost:5173');
});

test('the code is exchanged with a form body holding the code, address, verifier and client', async () => {
  const input = {
    code: 'adn_code_123',
    redirect_uri: 'https://zapier.example/redirect',
    code_verifier: 'v'.repeat(43),
  };
  const exchange = { authData: {}, inputData: input };
  const { z, calls } = fakeZ([response(200, TOKENS)], {
    beforeRequest: app.beforeRequest,
    bundle: exchange,
  });
  const tokens = await getAccessToken(z, exchange);

  assert.deepEqual(tokens, {
    access_token: 'adn_at_New',
    refresh_token: 'adn_rt_New',
    expires_in: 3600,
  });
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.method, 'POST');
  assert.equal(call.url, TOKEN_URL);
  assert.equal(call.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(call.headers.Authorization, undefined);
  assert.equal(call.params, undefined);
  assert.deepEqual(call.body, {
    grant_type: 'authorization_code',
    code: 'adn_code_123',
    redirect_uri: 'https://zapier.example/redirect',
    code_verifier: 'v'.repeat(43),
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
  });
});

test('without PKCE no code_verifier is sent', async () => {
  const exchange = { authData: {}, inputData: { code: 'c', redirect_uri: 'https://z.example/r' } };
  const { z, calls } = fakeZ([response(200, TOKENS)]);
  await getAccessToken(z, exchange);
  assert.ok(!('code_verifier' in calls[0].body));
});

test('a refresh sends the stored refresh token and returns the new one', async () => {
  const { z, calls } = fakeZ([response(200, TOKENS)], { beforeRequest: app.beforeRequest, bundle });
  const tokens = await refreshAccessToken(z, bundle);

  assert.equal(tokens.access_token, 'adn_at_New');
  assert.equal(tokens.refresh_token, 'adn_rt_New');
  const [call] = calls;
  assert.equal(call.url, TOKEN_URL);
  assert.deepEqual(call.body, {
    grant_type: 'refresh_token',
    refresh_token: REFRESH,
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
  });
  // The expired access token is not sent along as a bearer header.
  assert.equal(call.headers.Authorization, undefined);
  assert.ok(!JSON.stringify(call).includes(ACCESS));
});

test('a refused token request shows AdNest’s description, as a plain error, without secrets', async () => {
  const refused = response(400, {
    error: 'invalid_grant',
    error_description:
      'The connection was ended in AdNest. (' + CLIENT_SECRET + ' / ' + REFRESH + ')',
  });
  const { z } = fakeZ([refused]);
  await assert.rejects(refreshAccessToken(z, bundle), (error) => {
    assert.ok(error instanceof ZError);
    assert.ok(!(error instanceof RefreshAuthError));
    assert.match(error.message, /^The connection was ended in AdNest\./);
    assert.equal(error.code, 'oauth_invalid_grant');
    assert.equal(error.status, 400);
    assert.ok(!error.message.includes(CLIENT_SECRET));
    assert.ok(!error.message.includes(REFRESH));
    return true;
  });
});

test('an unknown client (401) has a readable message even without a description', async () => {
  const { z } = fakeZ([response(401, { error: 'invalid_client' })]);
  const exchange = { authData: {}, inputData: { code: 'c', redirect_uri: 'https://z.example/r' } };
  await assert.rejects(getAccessToken(z, exchange), (error) => {
    assert.ok(error instanceof ZError);
    assert.ok(!(error instanceof RefreshAuthError));
    assert.match(error.message, /did not recognise this integration/);
    assert.equal(error.status, 401);
    assert.ok(!error.message.includes(CLIENT_SECRET));
    return true;
  });
});

test('a 200 without tokens is refused', async () => {
  const { z } = fakeZ([response(200, { access_token: 'only-this' })]);
  await assert.rejects(refreshAccessToken(z, bundle), ZError);
});

test('nothing is sent when the client id or secret is not set', async () => {
  delete process.env.CLIENT_SECRET;
  const { z, calls } = fakeZ([]);
  await assert.rejects(refreshAccessToken(z, bundle), /not set up yet/);
  assert.equal(calls.length, 0);
});

test('only the access token is sent as a bearer header', () => {
  const request = addAuthHeader({ url: 'https://example.com/x', headers: {} }, {}, bundle);
  assert.equal(request.headers.Authorization, 'Bearer ' + ACCESS);

  const oldKey = { authData: { api_key: 'adn_OldKey', refresh_token: REFRESH } };
  const none = addAuthHeader({ url: 'https://example.com/x' }, {}, oldKey);
  assert.equal(none.headers.Authorization, undefined);
});

test('no header is invented when there is no token', () => {
  const request = addAuthHeader({ url: 'https://example.com/x' }, {}, { authData: {} });
  assert.equal(request.headers.Authorization, undefined);
});

test('the connection test calls /zapier/me with the token in the header, never in the address', async () => {
  const { z, calls } = fakeZ([response(200, ME)], { beforeRequest: app.beforeRequest, bundle });
  const me = await authentication.test(z, bundle);

  assert.deepEqual(me, ME);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.method, 'GET');
  assert.equal(call.url, DEFAULT_API_URL + '/api/v1/zapier/me');
  assert.equal(call.headers.Authorization, 'Bearer ' + ACCESS);
  assert.equal(call.params, undefined);
  assert.equal(call.body, undefined);
  // The token is in the header and nowhere else; the refresh token is nowhere at all.
  const { headers, ...rest } = call;
  assert.ok(!JSON.stringify(rest).includes(ACCESS));
  assert.equal(Object.values(headers).filter((value) => String(value).includes(ACCESS)).length, 1);
  assert.ok(!JSON.stringify(call).includes(REFRESH));
});

test('a 401 during the connection test is a readable sentence, not a refresh', async () => {
  const refused = response(401, { error: { code: 'unauthorized', message: 'Unauthorized' } });
  const { z } = fakeZ([refused]);
  await assert.rejects(authentication.test(z, bundle), (error) => {
    assert.ok(error instanceof ZError);
    assert.match(error.message, /^This AdNest connection no longer works/);
    assert.equal(error.status, 401);
    assert.ok(!error.message.includes(ACCESS));
    assert.ok(!/api key/i.test(error.message));
    return true;
  });
});

test('a 401 on a normal call asks Zapier to refresh the token', async () => {
  const refused = response(401, { error: { code: 'unauthorized', message: 'Unauthorized' } });
  const { z } = fakeZ([refused], { beforeRequest: app.beforeRequest, bundle });
  await assert.rejects(
    app.triggers.campaign_created.operation.perform(z, bundle),
    (error) => error instanceof RefreshAuthError && !error.message.includes(ACCESS),
  );
});

test('a 429 is a ThrottledError with the wait AdNest asked for', async () => {
  const busy = response(
    429,
    { error: { code: 'rate_limited', message: 'Too many requests.' } },
    { 'Retry-After': '17' },
  );
  const { z } = fakeZ([busy]);
  await assert.rejects(
    authentication.test(z, bundle),
    (error) => error instanceof ThrottledError && error.delay === 17,
  );
});

test('an answer without an organization is refused', async () => {
  const { z } = fakeZ([response(200, {})]);
  await assert.rejects(authentication.test(z, bundle), ZError);
});

test('ADNEST_API_URL replaces the default address, for calls and for tokens', async () => {
  assert.equal(baseUrl(), DEFAULT_API_URL);
  process.env.ADNEST_API_URL = 'https://staging.example.com/';
  const { z, calls } = fakeZ([response(200, ME), response(200, TOKENS)]);
  await authentication.test(z, bundle);
  await refreshAccessToken(z, bundle);
  assert.equal(calls[0].url, 'https://staging.example.com/api/v1/zapier/me');
  assert.equal(calls[1].url, 'https://staging.example.com/api/v1/oauth/token');

  process.env.ADNEST_API_URL = 'http://staging.example.com';
  assert.throws(() => baseUrl(), /ADNEST_API_URL must start with https/);
});
