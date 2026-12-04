/**
 * The TikTok API for Business endpoints the API talks to for linking an advertiser's
 * TikTok ad accounts (docs read 2026-12-03, v1.3):
 *  - "Obtain a long-term access token": POST /oauth2/access_token/ with JSON
 *    { app_id, secret, auth_code }. The code is valid for one hour and works once; the token
 *    does not expire. The answer is always { code, message, data }, where code 0 is success.
 *  - "Revoke a long-term access token": POST /oauth2/revoke_token/ with an Access-Token
 *    header and { app_id, secret, access_token }.
 *
 * The page the advertiser is sent to is not built here: TikTok shows it on the developer
 * app ("Advertiser authorization URL") and its form is not in the docs, so it is a setting
 * and AdNest only puts its own `state` on it.
 */

export const TIKTOK_API_VERSION = 'v1.3';
const API_BASE_URL = `https://business-api.tiktok.com/open_api/${TIKTOK_API_VERSION}`;
const TIMEOUT_MS = 15_000;

/**
 * Something TikTok refused or answered unexpectedly. The message holds TikTok's return code
 * and its own sentence, never the app secret, a code or a token.
 */
export class TikTokError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    /** TikTok's own return code (0 is success), when it sent one. */
    public readonly code?: number,
  ) {
    super(message);
    this.name = 'TikTokError';
  }
}

export type TikTokGrant = {
  accessToken: string;
  /** The ad accounts the token can reach. */
  advertiserIds: string[];
  /** TikTok's permission scope ids, as text: some are larger than a number holds exactly. */
  scopes: string[];
  /**
   * TikTok documents a long-term token with no refresh token and no expiry, so these are
   * normally null. They are read in case an answer carries them (field names as in OAuth:
   * `refresh_token`, `expires_in`, `refresh_token_expires_in`, in seconds; not in the docs).
   */
  refreshToken: string | null;
  expiresInSeconds: number | null;
  refreshExpiresInSeconds: number | null;
};

/**
 * The scope ids exactly as TikTok wrote them. They are read from the answer's text because
 * JSON parsing rounds the long ones (7043626160646946818 would come back changed).
 */
export function tiktokScopes(rawAnswer: string): string[] {
  const list = /"scope"\s*:\s*\[([^\]]*)\]/.exec(rawAnswer)?.[1] ?? '';
  return [...new Set(list.split(',').map((item) => item.trim().replace(/^"|"$/g, '')))].filter(
    (item) => /^\d{1,30}$/.test(item),
  );
}

/** The address to send an owner to: the developer app's own, carrying our `state`. */
export function tiktokAuthorizationUrl(authorizationUrl: string, state: string): string {
  const url = new URL(authorizationUrl);
  url.searchParams.set('state', state);
  return url.toString();
}

/** A positive whole number of seconds, or null. */
const seconds = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;

export type TikTokClient = ReturnType<typeof createTikTokClient>;

export function createTikTokClient(options: {
  appId: string;
  secret: string;
  fetch?: typeof fetch;
}) {
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  async function post(
    path: string,
    body: Record<string, unknown>,
    what: string,
    headers: Record<string, string> = {},
  ): Promise<{ data: Record<string, unknown>; raw: string }> {
    let response: Response;
    try {
      response = await doFetch(`${API_BASE_URL}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // The cause can name the request; only say that TikTok was not reached.
      throw new TikTokError(`${what} failed: TikTok could not be reached`);
    }
    const raw = await response.text().catch(() => '');
    let answer: unknown = null;
    try {
      answer = JSON.parse(raw);
    } catch {
      // Not JSON: reported below.
    }
    if (typeof answer !== 'object' || answer === null) {
      throw new TikTokError(`${what} returned an unexpected response`, response.status);
    }
    const { code, message, data } = answer as Record<string, unknown>;
    // TikTok reports refusals inside an HTTP 200 answer, as a return code other than 0.
    if (!response.ok || code !== 0) {
      const said = typeof message === 'string' ? message.slice(0, 300) : 'no message';
      throw new TikTokError(
        `${what} failed (code ${typeof code === 'number' ? code : 'unknown'}): ${said}`,
        response.status,
        typeof code === 'number' ? code : undefined,
      );
    }
    return {
      data: typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {},
      raw,
    };
  }

  return {
    /** Swaps the code TikTok sent to the callback for a long-term access token. */
    async exchangeCode(authCode: string): Promise<TikTokGrant> {
      const { data, raw } = await post(
        '/oauth2/access_token/',
        { app_id: options.appId, secret: options.secret, auth_code: authCode },
        'Exchanging the TikTok authorization code',
      );
      if (typeof data.access_token !== 'string' || data.access_token === '') {
        throw new TikTokError('Exchanging the TikTok authorization code returned no access token');
      }
      const ids = Array.isArray(data.advertiser_ids) ? data.advertiser_ids : [];
      return {
        accessToken: data.access_token,
        // Strings from v1.3; numbers before it.
        advertiserIds: ids
          .filter((id): id is string | number => typeof id === 'string' || typeof id === 'number')
          .map(String),
        scopes: tiktokScopes(raw),
        refreshToken:
          typeof data.refresh_token === 'string' && data.refresh_token !== ''
            ? data.refresh_token
            : null,
        expiresInSeconds: seconds(data.expires_in),
        refreshExpiresInSeconds: seconds(data.refresh_token_expires_in),
      };
    },

    /** Withdraws the token at TikTok, so it stops working there too. */
    async revoke(accessToken: string): Promise<void> {
      await post(
        '/oauth2/revoke_token/',
        { app_id: options.appId, secret: options.secret, access_token: accessToken },
        'Revoking the TikTok access token',
        { 'Access-Token': accessToken },
      );
    },
  };
}
