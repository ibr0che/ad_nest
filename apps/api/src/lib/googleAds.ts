/**
 * The few Google endpoints the API talks to for linking a Google Ads account.
 *
 * Access to the Google Ads API is granted to the Google Cloud project that owns
 * the OAuth client below (developer tokens were retired in September 2026), so
 * requests carry only the user's access token.
 */

const AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const ADS_SCOPE = 'https://www.googleapis.com/auth/adwords';
/** Bump when upgrading; each major version is retired about a year after release. */
export const GOOGLE_ADS_API_VERSION = 'v26';
const ADS_BASE_URL = `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}`;

/** Something Google refused or answered unexpectedly. The message is safe to log, not to show. */
export class GoogleAdsError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'GoogleAdsError';
  }
}

export type GoogleTokens = {
  accessToken: string;
  /** Only present when Google issues one: the first consent, or when consent is forced. */
  refreshToken: string | null;
};

export type GoogleAdsClient = ReturnType<typeof createGoogleAdsClient>;

export function createGoogleAdsClient(options: {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}) {
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  async function readJson(response: Response, what: string): Promise<Record<string, unknown>> {
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      // Google's error bodies describe the problem and never contain our secrets.
      throw new GoogleAdsError(`${what} failed: ${JSON.stringify(body)}`, response.status);
    }
    if (typeof body !== 'object' || body === null) {
      throw new GoogleAdsError(`${what} returned an unexpected response`, response.status);
    }
    return body as Record<string, unknown>;
  }

  async function tokenRequest(params: Record<string, string>, what: string): Promise<GoogleTokens> {
    const response = await doFetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: options.clientId,
        client_secret: options.clientSecret,
        ...params,
      }),
    });
    const body = await readJson(response, what);
    if (typeof body.access_token !== 'string') {
      throw new GoogleAdsError(`${what} returned no access token`);
    }
    return {
      accessToken: body.access_token,
      refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : null,
    };
  }

  return {
    /** Where to send the person so they can grant access to their Google Ads accounts. */
    authorizationUrl({ redirectUri, state }: { redirectUri: string; state: string }): string {
      const url = new URL(AUTHORIZATION_ENDPOINT);
      url.search = new URLSearchParams({
        client_id: options.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: ADS_SCOPE,
        // offline + consent: always get a refresh token, so access outlives this browser session.
        access_type: 'offline',
        prompt: 'consent',
        state,
      }).toString();
      return url.toString();
    },

    /** Trades the one-time code from the redirect for tokens. */
    exchangeCode({ code, redirectUri }: { code: string; redirectUri: string }) {
      return tokenRequest(
        { code, redirect_uri: redirectUri, grant_type: 'authorization_code' },
        'Google token exchange',
      );
    },

    /** A fresh access token from the stored refresh token. */
    async refreshAccessToken(refreshToken: string): Promise<string> {
      const tokens = await tokenRequest(
        { refresh_token: refreshToken, grant_type: 'refresh_token' },
        'Google token refresh',
      );
      return tokens.accessToken;
    },

    /** The ids (digits only) of the Google Ads accounts this person can reach directly. */
    async listAccessibleCustomers(accessToken: string): Promise<string[]> {
      const response = await doFetch(`${ADS_BASE_URL}/customers:listAccessibleCustomers`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const body = await readJson(response, 'Listing Google Ads accounts');
      const names = Array.isArray(body.resourceNames) ? body.resourceNames : [];
      return names
        .map((name) =>
          typeof name === 'string' ? /^customers\/(\d+)$/.exec(name)?.[1] : undefined,
        )
        .filter((id): id is string => id !== undefined);
    },

    /** Withdraws the grant at Google. Best effort: the caller decides what a failure means. */
    async revoke(token: string): Promise<void> {
      const response = await doFetch(REVOKE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
      });
      if (!response.ok) throw new GoogleAdsError('Google token revocation failed', response.status);
    },
  };
}
