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
/** For the sign-in calls (tokens, the account list, revoking), which answer at once or not at all. */
const AUTH_TIMEOUT_MS = 15_000;

/**
 * Something Google refused or answered unexpectedly. The message holds Google's whole
 * answer and is for the log; `detail` is Google's own sentence about what was wrong, short
 * enough to show to the account's owner, or null when Google gave none.
 */
export class GoogleAdsError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly detail: string | null = null,
    /**
     * The OAuth error code from the token endpoint (`invalid_grant`, `invalid_client`, …),
     * or null for any other failure. Only `invalid_grant` means the stored sign-in is dead;
     * the others are AdNest's own settings.
     */
    public readonly oauthError: string | null = null,
  ) {
    super(message);
    this.name = 'GoogleAdsError';
  }
}

/** Google no longer accepts the stored refresh token: only connecting again can fix it. */
export const isDeadGoogleGrant = (error: unknown): error is GoogleAdsError =>
  error instanceof GoogleAdsError && error.oauthError === 'invalid_grant';

const MAX_DETAIL_LENGTH = 300;

/**
 * Google's own words for a failure, read from its error body. The Google Ads API puts the
 * specific problem in `error.details[].errors[].message` and a general sentence in
 * `error.message`; the token endpoint answers `{ error, error_description }`. A failed
 * query arrives as a list holding one such body.
 */
export function googleErrorDetail(body: unknown): string | null {
  const first: unknown = Array.isArray(body) ? body[0] : body;
  if (typeof first !== 'object' || first === null) return null;
  const { error, error_description: description } = first as Record<string, unknown>;
  const text = (value: unknown) =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

  let found: string | null;
  if (typeof error === 'object' && error !== null) {
    const { message, details } = error as Record<string, unknown>;
    const specific = (Array.isArray(details) ? details : [])
      .flatMap((detail) => {
        const errors = (detail as { errors?: unknown } | null)?.errors;
        return Array.isArray(errors) ? errors : [];
      })
      .map((item) => text((item as { message?: unknown } | null)?.message))
      .filter((item): item is string => item !== null);
    found = specific.length > 0 ? [...new Set(specific)].slice(0, 3).join(' ') : text(message);
  } else {
    found = text(description) ?? text(error);
  }
  return found === null ? null : found.replace(/\s+/g, ' ').slice(0, MAX_DETAIL_LENGTH);
}

export type GoogleTokens = {
  accessToken: string;
  /** Only present when Google issues one: the first consent, or when consent is forced. */
  refreshToken: string | null;
};

/** One Google Ads account, and the manager account it is reached through (if any). */
export type GoogleAdsTarget = {
  accessToken: string;
  customerId: string;
  loginCustomerId: string | null;
};

/** An account the owner can choose to use. */
export type GoogleAdsAccountOption = { id: string; name: string | null; login_id: string | null };

const ACCOUNTS_QUERY = `
  SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager,
         customer_client.level
  FROM customer_client
  WHERE customer_client.level <= 1`;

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
      const oauthError = (body as { error?: unknown } | null)?.error;
      throw new GoogleAdsError(
        `${what} failed: ${JSON.stringify(body)}`,
        response.status,
        googleErrorDetail(body),
        typeof oauthError === 'string' ? oauthError : null,
      );
    }
    if (typeof body !== 'object' || body === null) {
      throw new GoogleAdsError(`${what} returned an unexpected response`, response.status);
    }
    return body as Record<string, unknown>;
  }

  const adsHeaders = (target: GoogleAdsTarget): Record<string, string> => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${target.accessToken}`,
    // Only needed, and only allowed, when the account is reached through a manager.
    ...(target.loginCustomerId ? { 'login-customer-id': target.loginCustomerId } : {}),
  });

  async function tokenRequest(params: Record<string, string>, what: string): Promise<GoogleTokens> {
    const response = await doFetch(TOKEN_ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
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
        signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
      });
      const body = await readJson(response, 'Listing Google Ads accounts');
      const names = Array.isArray(body.resourceNames) ? body.resourceNames : [];
      return names
        .map((name) =>
          typeof name === 'string' ? /^customers\/(\d+)$/.exec(name)?.[1] : undefined,
        )
        .filter((id): id is string => id !== undefined);
    },

    /** Runs a Google Ads query and returns every row. */
    async search(target: GoogleAdsTarget, query: string): Promise<unknown[]> {
      const response = await doFetch(
        `${ADS_BASE_URL}/customers/${target.customerId}/googleAds:searchStream`,
        {
          method: 'POST',
          headers: adsHeaders(target),
          body: JSON.stringify({ query }),
        },
      );
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new GoogleAdsError(
          `Google Ads query failed: ${JSON.stringify(body)}`,
          response.status,
          googleErrorDetail(body),
        );
      }
      // The stream arrives as a list of batches, each with its own `results`.
      const batches = Array.isArray(body) ? body : [body];
      return batches.flatMap((batch) => {
        const results = (batch as { results?: unknown } | null)?.results;
        return Array.isArray(results) ? results : [];
      });
    },

    /**
     * Changes campaigns, their budgets, an ad group's keywords, or a campaign's negative
     * keywords. Each operation names its own resource.
     *
     * `validateOnly`: Google checks the request and changes nothing ("If true, the request
     * is validated but not executed. Only errors are returned, not results." — the v26
     * Mutate*Request reference, checked 2026-11-27). A refusal throws as usual.
     */
    async mutate(
      target: GoogleAdsTarget,
      resource:
        | 'campaigns'
        | 'campaignBudgets'
        | 'adGroups'
        | 'adGroupCriteria'
        | 'campaignCriteria'
        | 'adGroupAds',
      operations: unknown[],
      { validateOnly = false }: { validateOnly?: boolean } = {},
    ): Promise<void> {
      const response = await doFetch(
        `${ADS_BASE_URL}/customers/${target.customerId}/${resource}:mutate`,
        {
          method: 'POST',
          headers: adsHeaders(target),
          body: JSON.stringify(validateOnly ? { operations, validateOnly: true } : { operations }),
        },
      );
      await readJson(
        response,
        `${validateOnly ? 'Checking a change to' : 'Changing'} Google Ads ${resource}`,
      );
    },

    /**
     * Several changes of different kinds in one all-or-nothing request (GoogleAdsService
     * Mutate; v26 reference checked 2026-11-28: "If false, all operations will be carried out
     * in one transaction if and only if they are all valid"). Objects created in the request
     * can be referenced by temporary negative ids. Returns Google's per-operation results.
     *
     * The REST address follows the one `search` uses (customers/{id}/googleAds:…); Google's
     * REST reference page for it does not load, so the first dry run is what confirms it.
     */
    async mutateAll(
      target: GoogleAdsTarget,
      operations: unknown[],
      { validateOnly = false }: { validateOnly?: boolean } = {},
    ): Promise<unknown[]> {
      const response = await doFetch(
        `${ADS_BASE_URL}/customers/${target.customerId}/googleAds:mutate`,
        {
          method: 'POST',
          headers: adsHeaders(target),
          body: JSON.stringify({
            mutateOperations: operations,
            partialFailure: false,
            ...(validateOnly ? { validateOnly: true } : {}),
          }),
        },
      );
      const body = await readJson(
        response,
        validateOnly ? 'Checking a new Google Ads campaign' : 'Creating a Google Ads campaign',
      );
      return Array.isArray(body.mutateOperationResponses) ? body.mutateOperationResponses : [];
    },

    /**
     * Google's own locations for place names (GeoTargetConstantService
     * SuggestGeoTargetConstants; request fields locale and location_names.names, checked
     * 2026-11-28). Read only. The REST address is not shown in Google's REST reference.
     */
    async suggestGeoTargets(
      target: GoogleAdsTarget,
      names: string[],
    ): Promise<
      Array<{
        searchTerm: string | null;
        resourceName: string;
        canonicalName: string | null;
        status: string | null;
      }>
    > {
      const response = await doFetch(`${ADS_BASE_URL}/geoTargetConstants:suggest`, {
        method: 'POST',
        headers: adsHeaders(target),
        body: JSON.stringify({ locale: 'en', locationNames: { names } }),
      });
      const body = await readJson(response, 'Looking up locations in Google Ads');
      const list = Array.isArray(body.geoTargetConstantSuggestions)
        ? body.geoTargetConstantSuggestions
        : [];
      return list.flatMap((item) => {
        const suggestion = item as {
          searchTerm?: unknown;
          geoTargetConstant?: { resourceName?: unknown; canonicalName?: unknown; status?: unknown };
        };
        const constant = suggestion.geoTargetConstant;
        const resourceName = constant?.resourceName;
        if (typeof resourceName !== 'string' || !/^geoTargetConstants\/\d+$/.test(resourceName)) {
          return [];
        }
        return [
          {
            searchTerm: typeof suggestion.searchTerm === 'string' ? suggestion.searchTerm : null,
            resourceName,
            canonicalName:
              typeof constant?.canonicalName === 'string' ? constant.canonicalName : null,
            status: typeof constant?.status === 'string' ? constant.status : null,
          },
        ];
      });
    },

    /**
     * The accounts that can hold campaigns, out of everything the sign-in reaches.
     * A manager account cannot hold campaigns itself, so its client accounts are listed
     * in its place, remembering that they are reached through that manager.
     */
    async listSelectableAccounts(
      accessToken: string,
      accessibleIds: string[],
    ): Promise<GoogleAdsAccountOption[]> {
      const options = new Map<string, GoogleAdsAccountOption>();
      for (const rootId of accessibleIds) {
        let rows: unknown[];
        try {
          rows = await this.search(
            { accessToken, customerId: rootId, loginCustomerId: rootId },
            ACCOUNTS_QUERY,
          );
        } catch {
          // Could not look inside this account: offer it as it is.
          if (!options.has(rootId)) options.set(rootId, { id: rootId, name: null, login_id: null });
          continue;
        }
        for (const row of rows) {
          const client = (row as { customerClient?: Record<string, unknown> }).customerClient;
          const id = client?.id === undefined ? null : String(client.id);
          if (!id || client?.manager === true) continue;
          const direct = id === rootId;
          // An account reachable directly keeps that route in preference to a manager's.
          if (options.has(id) && !direct) continue;
          options.set(id, {
            id,
            name: typeof client?.descriptiveName === 'string' ? client.descriptiveName : null,
            login_id: direct ? null : rootId,
          });
        }
      }
      return [...options.values()];
    },

    /** Withdraws the grant at Google. Best effort: the caller decides what a failure means. */
    async revoke(token: string): Promise<void> {
      const response = await doFetch(REVOKE_ENDPOINT, {
        method: 'POST',
        signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
      });
      if (!response.ok) throw new GoogleAdsError('Google token revocation failed', response.status);
    },
  };
}
