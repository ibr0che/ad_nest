import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The Meta Graph / Marketing API calls the API makes (docs read 2026-12-04; latest version
 * v27.0, introduced 2026-11-04):
 *  - Login dialog: https://www.facebook.com/{version}/dialog/oauth with client_id,
 *    redirect_uri, state and config_id (Facebook Login for Business: the configuration in
 *    the app decides the permissions and token type; `scope` is not sent).
 *  - Code exchange: GET /oauth/access_token?client_id&redirect_uri&client_secret&code ->
 *    { access_token, token_type, expires_in }. redirect_uri must be the dialog's.
 *  - Long-lived token: GET /oauth/access_token?grant_type=fb_exchange_token&... -> a token
 *    that "generally lasts about 60 days". A user-token configuration gives a short-lived
 *    token, so it is always exchanged.
 *  - GET /me/permissions -> data: [{ permission, status: granted | declined | expired }].
 *  - GET /me/adaccounts, GET /act_{id}, GET /act_{id}/campaigns (archived and deleted
 *    campaigns are left out when no filter is sent), GET /act_{id}/insights.
 *  - DELETE /me/permissions withdraws the app's access (used on disconnect).
 *  - GET /me?fields=id -> the app-scoped user id, kept so a data deletion request from Meta
 *    (which names the user by that id) can be matched to the connections it made.
 *  - Data deletion request callback (docs read 2026-12-04): Meta POSTs `signed_request`
 *    when a person asks Facebook to delete what an app holds about them;
 *    see parseSignedRequest.
 * Every call with a token carries appsecret_proof (HMAC-SHA256 of the token keyed with the
 * app secret). Errors: { error: { message, type, code, error_subcode, fbtrace_id } }.
 * Unverified: the /me/adaccounts reference page (404 when read), its paging limit, and
 * which answer an ad account the user cannot reach gets.
 */

export const META_DEFAULT_API_VERSION = 'v27.0';
const GRAPH_BASE = 'https://graph.facebook.com';
const DIALOG_BASE = 'https://www.facebook.com';
const TIMEOUT_MS = 15_000;
/** Pages read for one list at most (100 rows each). */
const MAX_PAGES = 20;

/** What kind of refusal Meta's error code means. */
export type MetaErrorKind = 'token' | 'permission' | 'rate_limited' | 'invalid' | 'failed';

/**
 * Something Meta refused or answered unexpectedly. The message holds Meta's code and its own
 * sentence, never the app secret, a code or a token.
 */
export class MetaError extends Error {
  constructor(
    message: string,
    public readonly kind: MetaErrorKind,
    public readonly status?: number,
    public readonly code?: number,
    public readonly subcode?: number,
  ) {
    super(message);
    this.name = 'MetaError';
  }
}

/** Meta's error-handling guide: 190 token; 10 and 200-299 permission; 4, 17, 32, 613, 80004 limits. */
export function metaErrorKind(code: number | undefined): MetaErrorKind {
  if (code === undefined) return 'failed';
  if (code === 190 || code === 102) return 'token';
  if (code === 10 || (code >= 200 && code <= 299)) return 'permission';
  if ([4, 17, 32, 613, 80004].includes(code)) return 'rate_limited';
  if (code === 100) return 'invalid';
  return 'failed';
}

export type MetaToken = { accessToken: string; expiresInSeconds: number | null };

export type MetaPermissions = { granted: string[]; declined: string[] };

export type MetaAdAccountRow = {
  /** Digits only (Meta's account_id). */
  accountId: string;
  name: string | null;
  currency: string | null;
  timezoneName: string | null;
  accountStatus: number | null;
};

export type MetaCampaignRow = {
  id: string;
  name: string;
  status: string | null;
  effective_status: string | null;
  objective: string | null;
  daily_budget: string | null;
  lifetime_budget: string | null;
  start_time: string | null;
  stop_time: string | null;
  created_time: string | null;
  updated_time: string | null;
};

export type MetaInsightRaw = Record<string, unknown>;

export type MetaInsightsParams = {
  level: 'account' | 'campaign';
  datePreset?: string;
  timeRange?: { since: string; until: string };
  daily: boolean;
};

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

const positiveSeconds = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null;

const fromBase64Url = (value: string): Buffer =>
  Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** A signed request older than this is refused, so a captured one cannot be replayed later. */
const SIGNED_REQUEST_MAX_AGE_SECONDS = 24 * 60 * 60;
/** Allowed difference between Meta's clock and this server's. */
const SIGNED_REQUEST_CLOCK_SKEW_SECONDS = 5 * 60;

/** What a valid signed request from Meta says. `userId` is the app-scoped user id. */
export type MetaSignedRequest = { userId: string; issuedAt: number | null };

/**
 * Checks a `signed_request` from Meta and reads it. The form, from Meta's data deletion
 * callback guide (its PHP example; 2026-12-04): `<signature>.<payload>`, both base64url,
 * the signature an HMAC-SHA256 of the encoded payload (the text after the dot) keyed with
 * the app secret; the payload is JSON with algorithm "HMAC-SHA256", user_id, issued_at and
 * expires. Null for anything not signed by this app or without a user id, and, when `now`
 * (milliseconds) is given, for one issued more than a day ago or issued in the future. A
 * request with no `issued_at` is accepted: Meta's example carries one, but the guide does
 * not promise it, and refusing would break a callback Meta requires. `expires` is not
 * judged: what it means on a deletion request is not stated.
 */
export function parseSignedRequest(
  signedRequest: unknown,
  appSecret: string,
  now?: number,
): MetaSignedRequest | null {
  if (typeof signedRequest !== 'string' || signedRequest.length > 4096) return null;
  const dot = signedRequest.indexOf('.');
  if (dot <= 0 || dot === signedRequest.length - 1) return null;
  const encodedSignature = signedRequest.slice(0, dot);
  const encodedPayload = signedRequest.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]+=*$/.test(encodedSignature) || !/^[A-Za-z0-9_-]+=*$/.test(encodedPayload)) {
    return null;
  }
  const signature = fromBase64Url(encodedSignature);
  const expected = createHmac('sha256', appSecret).update(encodedPayload).digest();
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(fromBase64Url(encodedPayload).toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload !== 'object' || payload === null) return null;
  const { algorithm, user_id, issued_at } = payload as Record<string, unknown>;
  if (typeof algorithm !== 'string' || algorithm.toUpperCase() !== 'HMAC-SHA256') return null;
  const userId =
    typeof user_id === 'string' ? user_id : typeof user_id === 'number' ? String(user_id) : '';
  if (!/^\d{1,32}$/.test(userId)) return null;
  if (now !== undefined) {
    const nowSeconds = Math.floor(now / 1000);
    if (typeof issued_at === 'number') {
      if (issued_at < nowSeconds - SIGNED_REQUEST_MAX_AGE_SECONDS) return null;
      if (issued_at > nowSeconds + SIGNED_REQUEST_CLOCK_SKEW_SECONDS) return null;
    }
  }
  return { userId, issuedAt: typeof issued_at === 'number' ? issued_at : null };
}

export type MetaClient = ReturnType<typeof createMetaClient>;

export function createMetaClient(options: {
  appId: string;
  appSecret: string;
  apiVersion?: string;
  fetch?: typeof fetch;
}) {
  const version = options.apiVersion ?? META_DEFAULT_API_VERSION;
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const proof = (token: string) =>
    createHmac('sha256', options.appSecret).update(token).digest('hex');

  async function call(
    method: 'GET' | 'DELETE',
    path: string,
    params: Record<string, string>,
    what: string,
    token?: string,
  ): Promise<Record<string, unknown>> {
    const url = new URL(`${GRAPH_BASE}/${version}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (token) {
      url.searchParams.set('access_token', token);
      url.searchParams.set('appsecret_proof', proof(token));
    }
    let response: Response;
    try {
      response = await doFetch(url, { method, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      // The cause can carry the address, which holds the token: only say Meta was not reached.
      throw new MetaError(`${what} failed: Meta could not be reached`, 'failed');
    }
    let answer: unknown = null;
    try {
      answer = await response.json();
    } catch {
      // Not JSON: reported below.
    }
    if (typeof answer !== 'object' || answer === null) {
      throw new MetaError(`${what} returned an unexpected response`, 'failed', response.status);
    }
    const body = answer as Record<string, unknown>;
    if (!response.ok || typeof body.error === 'object') {
      const error = (typeof body.error === 'object' && body.error !== null ? body.error : {}) as {
        message?: unknown;
        code?: unknown;
        error_subcode?: unknown;
      };
      const code = typeof error.code === 'number' ? error.code : undefined;
      const subcode = typeof error.error_subcode === 'number' ? error.error_subcode : undefined;
      const said = typeof error.message === 'string' ? error.message.slice(0, 300) : 'no message';
      throw new MetaError(
        `${what} failed (code ${code ?? 'unknown'}): ${said}`,
        metaErrorKind(code),
        response.status,
        code,
        subcode,
      );
    }
    return body;
  }

  /** Every row of a list, following Meta's `after` cursor (never Meta's own next address). */
  async function list(
    path: string,
    params: Record<string, string>,
    what: string,
    token: string,
  ): Promise<Array<Record<string, unknown>>> {
    const rows: Array<Record<string, unknown>> = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = await call(
        'GET',
        path,
        { ...params, limit: '100', ...(after ? { after } : {}) },
        what,
        token,
      );
      if (Array.isArray(body.data)) {
        rows.push(
          ...body.data.filter(
            (row): row is Record<string, unknown> => typeof row === 'object' && row !== null,
          ),
        );
      }
      const paging = body.paging as { next?: unknown; cursors?: { after?: unknown } } | undefined;
      after = typeof paging?.next === 'string' ? text(paging.cursors?.after) : null;
      if (!after) break;
    }
    return rows;
  }

  function tokenOf(body: Record<string, unknown>, what: string): MetaToken {
    const accessToken = text(body.access_token);
    if (!accessToken) throw new MetaError(`${what} returned no access token`, 'failed');
    return { accessToken, expiresInSeconds: positiveSeconds(body.expires_in) };
  }

  const act = (accountId: string) => `/act_${accountId}`;

  return {
    apiVersion: version,

    /** Meta's login dialog for a Login for Business configuration. */
    dialogUrl(input: { redirectUri: string; configId: string; state: string }): string {
      const url = new URL(`${DIALOG_BASE}/${version}/dialog/oauth`);
      url.searchParams.set('client_id', options.appId);
      url.searchParams.set('redirect_uri', input.redirectUri);
      url.searchParams.set('config_id', input.configId);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('state', input.state);
      return url.toString();
    },

    /** Swaps the dialog's code for a (short-lived) user access token. */
    async exchangeCode(code: string, redirectUri: string): Promise<MetaToken> {
      const what = 'Exchanging the Meta login code';
      const body = await call(
        'GET',
        '/oauth/access_token',
        {
          client_id: options.appId,
          client_secret: options.appSecret,
          redirect_uri: redirectUri,
          code,
        },
        what,
      );
      return tokenOf(body, what);
    },

    /** Swaps a short-lived user token for a long-lived one (about 60 days). */
    async exchangeLongLived(token: string): Promise<MetaToken> {
      const what = 'Getting a long-lived Meta token';
      const body = await call(
        'GET',
        '/oauth/access_token',
        {
          grant_type: 'fb_exchange_token',
          client_id: options.appId,
          client_secret: options.appSecret,
          fb_exchange_token: token,
        },
        what,
      );
      return tokenOf(body, what);
    },

    /** The app-scoped id of the person who signed in. */
    async me(token: string): Promise<{ id: string }> {
      const what = 'Reading the Meta user';
      const body = await call('GET', '/me', { fields: 'id' }, what, token);
      const id = typeof body.id === 'string' && /^\d{1,32}$/.test(body.id) ? body.id : null;
      if (!id) throw new MetaError(`${what} returned no user id`, 'failed');
      return { id };
    },

    /** A data deletion request's `signed_request`, checked with this app's secret. */
    parseSignedRequest(signedRequest: unknown, now?: number): MetaSignedRequest | null {
      return parseSignedRequest(signedRequest, options.appSecret, now);
    },

    async permissions(token: string): Promise<MetaPermissions> {
      const rows = await list('/me/permissions', {}, 'Reading Meta permissions', token);
      const granted: string[] = [];
      const declined: string[] = [];
      for (const row of rows) {
        const name = text(row.permission);
        if (!name) continue;
        if (row.status === 'granted') granted.push(name);
        else declined.push(name);
      }
      return { granted, declined };
    },

    async adAccounts(token: string): Promise<MetaAdAccountRow[]> {
      const rows = await list(
        '/me/adaccounts',
        { fields: 'account_id,name,currency,timezone_name,account_status' },
        'Reading Meta ad accounts',
        token,
      );
      return rows.flatMap((row) => {
        const accountId = text(row.account_id) ?? text(row.id)?.replace(/^act_/, '') ?? null;
        if (!accountId || !/^\d{1,30}$/.test(accountId)) return [];
        return [
          {
            accountId,
            name: text(row.name),
            currency: text(row.currency),
            timezoneName: text(row.timezone_name),
            accountStatus: typeof row.account_status === 'number' ? row.account_status : null,
          },
        ];
      });
    },

    /** One ad account's own details; refuses when the token cannot reach it. */
    async adAccount(token: string, accountId: string): Promise<MetaAdAccountRow> {
      const row = await call(
        'GET',
        act(accountId),
        { fields: 'account_id,name,currency,timezone_name,account_status' },
        'Reading the Meta ad account',
        token,
      );
      return {
        accountId,
        name: text(row.name),
        currency: text(row.currency),
        timezoneName: text(row.timezone_name),
        accountStatus: typeof row.account_status === 'number' ? row.account_status : null,
      };
    },

    async campaigns(token: string, accountId: string): Promise<MetaCampaignRow[]> {
      const rows = await list(
        `${act(accountId)}/campaigns`,
        {
          fields:
            'id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,created_time,updated_time',
        },
        'Reading Meta campaigns',
        token,
      );
      return rows.flatMap((row) => {
        const id = text(row.id);
        if (!id) return [];
        return [
          {
            id,
            name: text(row.name) ?? '',
            status: text(row.status),
            effective_status: text(row.effective_status),
            objective: text(row.objective),
            daily_budget: text(row.daily_budget),
            lifetime_budget: text(row.lifetime_budget),
            start_time: text(row.start_time),
            stop_time: text(row.stop_time),
            created_time: text(row.created_time),
            updated_time: text(row.updated_time),
          },
        ];
      });
    },

    async insights(
      token: string,
      accountId: string,
      params: MetaInsightsParams,
    ): Promise<MetaInsightRaw[]> {
      const fields = [
        ...(params.level === 'campaign' ? ['campaign_id', 'campaign_name'] : []),
        'spend',
        'impressions',
        'clicks',
        'ctr',
        'cpc',
        'actions',
        'date_start',
        'date_stop',
      ];
      return list(
        `${act(accountId)}/insights`,
        {
          level: params.level,
          fields: fields.join(','),
          ...(params.timeRange
            ? { time_range: JSON.stringify(params.timeRange) }
            : { date_preset: params.datePreset ?? 'last_30d' }),
          ...(params.daily ? { time_increment: '1' } : {}),
        },
        'Reading Meta figures',
        token,
      );
    },

    /** Withdraws every permission the user gave this app. */
    async revoke(token: string): Promise<void> {
      await call('DELETE', '/me/permissions', {}, 'Withdrawing Meta access', token);
    },
  };
}
