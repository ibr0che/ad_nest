'use strict';

/**
 * Everything that talks to AdNest goes through this file: the address, the token header, how
 * AdNest's errors become Zapier errors, and what is left out of a request body.
 *
 * It needs nothing from zapier-platform-core: the `z` object is handed in, so the tests can
 * run with a fake one.
 */

const DEFAULT_API_URL = 'https://adnest-api.onrender.com';
const API_PREFIX = '/api/v1';
/** Seconds to wait when AdNest says "too many requests" without saying for how long. */
const DEFAULT_RETRY_SECONDS = 60;
const MAX_RETRY_SECONDS = 3600;

const CONNECTION_ENDED_MESSAGE =
  'This AdNest connection no longer works: it was disconnected or has expired. Connect AdNest again in Zapier (an organization owner has to allow it).';

/** The token endpoints carry the client secret instead of a bearer token. */
const OAUTH_PATHS = ['/oauth/token', '/oauth/revoke'];

const ATTRIBUTION_KEYS = [
  'gclid',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'google_campaign_id',
];

/**
 * An address from the environment (or the default), without a trailing slash. It must be
 * https, because tokens and the client secret travel to it; http is accepted for localhost
 * only, for trying things on one's own machine.
 */
function httpsAddress(fromEnv, fallback, name) {
  const text = (fromEnv || '').trim() || fallback;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error(name + ' is not a web address.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new Error(name + ' must start with https://.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(name + ' must be a plain address, without a sign-in, "?" or "#".');
  }
  return text.replace(/\/+$/, '');
}

/** AdNest's address, from ADNEST_API_URL (`zapier-platform env:set`), without a trailing slash. */
function baseUrl() {
  return httpsAddress(process.env.ADNEST_API_URL, DEFAULT_API_URL, 'ADNEST_API_URL');
}

function apiUrl(path) {
  return baseUrl() + API_PREFIX + path;
}

function isOAuthEndpoint(url) {
  const path = String(url || '').split(/[?#]/)[0];
  return OAUTH_PATHS.some((end) => path.endsWith(API_PREFIX + end));
}

/**
 * `beforeRequest` middleware: the OAuth access token travels in the Authorization header,
 * never in the address. The token endpoints get no bearer header (during a refresh the
 * stored access token is the expired one).
 */
function addAuthHeader(request, _z, bundle) {
  const authData = (bundle && bundle.authData) || {};
  const token = authData.access_token;
  request.headers = request.headers || {};
  if (token && !isOAuthEndpoint(request.url)) {
    request.headers.Authorization = 'Bearer ' + String(token).trim();
  }
  if (!request.headers.Accept) {
    request.headers.Accept = 'application/json';
  }
  return request;
}

function isEmpty(value) {
  return (
    value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
  );
}

/** A copy without empty strings, nulls and undefined values; strings are trimmed. */
function clean(values) {
  const out = {};
  for (const [key, value] of Object.entries(values || {})) {
    if (isEmpty(value)) continue;
    out[key] = typeof value === 'string' ? value.trim() : value;
  }
  return out;
}

/**
 * The body of POST /zapier/events from what the person mapped in Zapier: only the fields
 * this action offers, nothing empty, the attribution fields nested, `amount` as a string.
 * An event with no attribution field has no `attribution` at all (AdNest never guesses).
 */
function buildEventBody(type, inputData, fieldKeys) {
  const given = clean(inputData);
  const body = { type };
  const attribution = {};
  for (const key of fieldKeys) {
    if (!(key in given)) continue;
    if (ATTRIBUTION_KEYS.includes(key)) {
      attribution[key] = String(given[key]);
    } else if (key === 'amount') {
      body.amount = String(given.amount);
    } else if (key === 'currency') {
      body.currency = String(given.currency).toUpperCase();
    } else {
      body[key] = given[key];
    }
  }
  if (Object.keys(attribution).length > 0) {
    body.attribution = attribution;
  }
  return body;
}

function readHeader(response, name) {
  if (typeof response.getHeader === 'function') {
    return response.getHeader(name);
  }
  const headers = response.headers;
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(name);
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}

/** Seconds from a Retry-After header (a number of seconds or a date). */
function retryAfterSeconds(response) {
  const raw = readHeader(response, 'retry-after');
  if (isEmpty(raw)) return DEFAULT_RETRY_SECONDS;
  const text = String(raw).trim();
  let seconds;
  if (/^\d+$/.test(text)) {
    seconds = Number(text);
  } else {
    const at = Date.parse(text);
    seconds = Number.isNaN(at) ? DEFAULT_RETRY_SECONDS : Math.ceil((at - Date.now()) / 1000);
  }
  return Math.min(Math.max(seconds, 1), MAX_RETRY_SECONDS);
}

function parsedBody(response) {
  if (response.data !== undefined && response.data !== null && response.data !== '') {
    return response.data;
  }
  if (typeof response.content === 'string' && response.content !== '') {
    try {
      return JSON.parse(response.content);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** AdNest's errors are always `{ "error": { "code", "message" } }`. */
function errorDetails(response) {
  const body = parsedBody(response);
  const error = body && typeof body === 'object' ? body.error : undefined;
  return {
    message:
      error && typeof error.message === 'string' && error.message !== ''
        ? error.message
        : 'AdNest answered with status ' + response.status + '.',
    code:
      error && typeof error.code === 'string' && error.code !== '' ? error.code : 'adnest_error',
  };
}

/** Throws the fitting Zapier error for a failed answer; returns nothing for a good one. */
function throwForAdNestError(z, response, { authTest = false } = {}) {
  const status = response.status;
  if (status >= 200 && status < 300) return;

  if (status === 401) {
    // While connecting, a plain error shows the sentence on the form. In a running Zap the
    // access token has usually just expired (they last an hour): RefreshAuthError makes
    // Zapier get a new one and run the step again. When the refresh is refused too, the
    // refresh's own error is what the person sees.
    if (authTest) {
      throw new z.errors.Error(CONNECTION_ENDED_MESSAGE, 'connection_ended', 401);
    }
    if (z.errors.RefreshAuthError) {
      throw new z.errors.RefreshAuthError(CONNECTION_ENDED_MESSAGE);
    }
    if (z.errors.ExpiredAuthError) {
      throw new z.errors.ExpiredAuthError(CONNECTION_ENDED_MESSAGE);
    }
    throw new z.errors.Error(CONNECTION_ENDED_MESSAGE, 'connection_ended', 401);
  }

  const { message, code } = errorDetails(response);
  if (status === 429) {
    throw new z.errors.ThrottledError(message, retryAfterSeconds(response));
  }
  throw new z.errors.Error(message, code, status);
}

/**
 * One call to AdNest. `path` is under /api/v1 ("/zapier/me"). Returns the parsed answer.
 * The status is judged here, so a 200 "already there" and a 201 "stored" are both fine.
 */
async function callAdNest(z, { method = 'GET', path, body }, { authTest = false } = {}) {
  const request = {
    url: apiUrl(path),
    method,
    headers: { Accept: 'application/json' },
    skipThrowForStatus: true,
  };
  if (body !== undefined) {
    request.body = body;
  }
  const response = await z.request(request);
  throwForAdNestError(z, response, { authTest });
  return parsedBody(response);
}

module.exports = {
  ATTRIBUTION_KEYS,
  DEFAULT_API_URL,
  CONNECTION_ENDED_MESSAGE,
  addAuthHeader,
  apiUrl,
  baseUrl,
  buildEventBody,
  callAdNest,
  clean,
  httpsAddress,
  parsedBody,
  retryAfterSeconds,
  throwForAdNestError,
};
