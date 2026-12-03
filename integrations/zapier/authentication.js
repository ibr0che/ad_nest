'use strict';

const { apiUrl, callAdNest, httpsAddress, parsedBody } = require('./lib/request');

const DEFAULT_WEB_URL = 'https://adnest-web.onrender.com';
/** What a Zapier connection may do in AdNest: send events and read what happened. */
const SCOPE = 'events:write events:read';

const NOT_SET_UP_MESSAGE =
  'This integration is not set up yet: its AdNest client id and secret are missing. Ask AdNest support.';

/** AdNest's web app (the consent page lives there), from ADNEST_WEB_URL, no trailing slash. */
function webBaseUrl() {
  return httpsAddress(process.env.ADNEST_WEB_URL, DEFAULT_WEB_URL, 'ADNEST_WEB_URL');
}

/**
 * Where Zapier sends the person to allow the connection. Zapier fills the three templates;
 * with `enablePkce` it also adds `code_challenge` and `code_challenge_method`.
 */
function authorizeUrl() {
  return {
    url: webBaseUrl() + '/oauth/authorize',
    params: {
      client_id: '{{process.env.CLIENT_ID}}',
      state: '{{bundle.inputData.state}}',
      redirect_uri: '{{bundle.inputData.redirect_uri}}',
      response_type: 'code',
    },
  };
}

function clientCredentials(z) {
  const id = (process.env.CLIENT_ID || '').trim();
  const secret = (process.env.CLIENT_SECRET || '').trim();
  if (!id || !secret) {
    throw new z.errors.Error(NOT_SET_UP_MESSAGE, 'not_configured', 500);
  }
  return { client_id: id, client_secret: secret };
}

/** A sentence for the person, with anything secret that an answer might echo taken out. */
function withoutSecrets(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      out = out.split(secret).join('[hidden]');
    }
  }
  return out;
}

const FALLBACK_MESSAGES = {
  invalid_client: 'AdNest did not recognise this integration. Ask AdNest support.',
  invalid_grant:
    'AdNest no longer accepts this connection. Connect AdNest again in Zapier (an organization owner has to allow it).',
  temporarily_unavailable: 'AdNest is busy right now. Try again in a minute.',
};

/**
 * POST /oauth/token, form-encoded, client id and secret in the body. AdNest's errors here
 * follow RFC 6749: `{ "error", "error_description" }`. They become a plain Zapier error, never
 * RefreshAuthError: a refresh that failed must not start another refresh.
 */
async function requestTokens(z, grant) {
  const credentials = clientCredentials(z);
  const body = { ...grant, ...credentials };
  const response = await z.request({
    url: apiUrl('/oauth/token'),
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
    skipThrowForStatus: true,
  });

  const data = parsedBody(response);
  const answer = data && typeof data === 'object' ? data : {};
  if (response.status !== 200) {
    const code = typeof answer.error === 'string' && answer.error !== '' ? answer.error : 'error';
    const described =
      typeof answer.error_description === 'string' && answer.error_description.trim() !== ''
        ? answer.error_description.trim()
        : FALLBACK_MESSAGES[code] ||
          'AdNest answered with status ' + response.status + ' while connecting.';
    throw new z.errors.Error(
      withoutSecrets(described, Object.values(body)),
      'oauth_' + code,
      response.status,
    );
  }
  if (typeof answer.access_token !== 'string' || typeof answer.refresh_token !== 'string') {
    throw new z.errors.Error('AdNest did not send the tokens for this connection.', 'oauth_error');
  }
  // AdNest sends a new refresh token every time; returning it makes Zapier store it.
  const tokens = { access_token: answer.access_token, refresh_token: answer.refresh_token };
  if (typeof answer.expires_in === 'number') {
    tokens.expires_in = answer.expires_in;
  }
  return tokens;
}

/** The code from the consent page becomes tokens. */
function getAccessToken(z, bundle) {
  const input = (bundle && bundle.inputData) || {};
  const grant = {
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirect_uri,
  };
  if (input.code_verifier) {
    grant.code_verifier = input.code_verifier;
  }
  return requestTokens(z, grant);
}

/** A new access token (and a new refresh token) from the stored refresh token. */
function refreshAccessToken(z, bundle) {
  const refreshToken = bundle && bundle.authData && bundle.authData.refresh_token;
  if (!refreshToken) {
    throw new z.errors.Error(FALLBACK_MESSAGES.invalid_grant, 'oauth_invalid_grant', 400);
  }
  return requestTokens(z, { grant_type: 'refresh_token', refresh_token: refreshToken });
}

/** GET /zapier/me: proves the connection works and names the organization it belongs to. */
async function test(z) {
  const me = await callAdNest(z, { path: '/zapier/me' }, { authTest: true });
  if (!me || typeof me !== 'object' || !me.organization_id) {
    throw new z.errors.Error('AdNest did not say which organization this connection belongs to.');
  }
  return me;
}

module.exports = {
  type: 'oauth2',
  oauth2Config: {
    authorizeUrl: authorizeUrl(),
    getAccessToken,
    refreshAccessToken,
    scope: SCOPE,
    // Zapier refreshes and tries again after a 401 (lib/request.js throws RefreshAuthError).
    autoRefresh: true,
    enablePkce: true,
  },
  test,
  // Filled from what `test` returns.
  connectionLabel: '{{organization_name}}',
};

// Not part of Zapier's schema, so kept off the exported definition's own keys.
Object.defineProperty(module.exports, 'internals', {
  enumerable: false,
  value: { DEFAULT_WEB_URL, NOT_SET_UP_MESSAGE, SCOPE, authorizeUrl, webBaseUrl },
});
