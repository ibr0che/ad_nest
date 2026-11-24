import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The Shopify endpoints the API talks to: the OAuth install flow for one store,
 * token refresh, and reading products through the GraphQL Admin API.
 */

/** Bump when upgrading; Shopify keeps each stable version for about a year. */
export const SHOPIFY_API_VERSION = '2026-10';
/** Read-only access to products is all the sync needs. */
const SCOPES = 'read_products';
/** Shopify's own pattern for a store hostname; both ends are anchored on purpose. */
const SHOP_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;
const PAGE_SIZE = 100;

const PRODUCTS_QUERY = `
  query Products($first: Int!, $after: String) {
    products(first: $first, after: $after) {
      nodes {
        id
        title
        status
        totalInventory
        updatedAt
        priceRangeV2 { minVariantPrice { amount currencyCode } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

/** Something Shopify refused or answered unexpectedly. Safe to log, not to show. */
export class ShopifyError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ShopifyError';
  }
}

/** Access tokens last about an hour; the refresh token is replaced on every refresh. */
export type ShopifyTokens = {
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since the epoch. */
  accessExpiresAt: number;
  refreshExpiresAt: number;
};

export type ShopifyProduct = {
  /** Shopify's global id, e.g. gid://shopify/Product/123 */
  id: string;
  title: string;
  /** Lower-case: active, draft, archived, unlisted. */
  status: string;
  totalInventory: number | null;
  /** Lowest variant price in micros, and its currency. */
  priceMicros: number | null;
  currency: string | null;
  updatedAt: string | null;
};

/**
 * Turns what someone typed ("my-store", "my-store.myshopify.com", or the store's
 * admin URL) into a validated store hostname, or null if it is not one.
 */
export function normalizeShop(input: string): string | null {
  let host = input.trim().toLowerCase();
  if (host === '') return null;
  host = host.replace(/^https?:\/\//, '').split(/[/?#]/)[0] ?? '';
  if (!host.includes('.')) host = `${host}.myshopify.com`;
  return SHOP_PATTERN.test(host) ? host : null;
}

export type ShopifyClient = ReturnType<typeof createShopifyClient>;

export function createShopifyClient(options: {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  now?: () => number;
}) {
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const now = options.now ?? Date.now;

  async function readJson(response: Response, what: string): Promise<Record<string, unknown>> {
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      // Shopify's error bodies describe the problem and never contain our secrets.
      throw new ShopifyError(`${what} failed: ${JSON.stringify(body)}`, response.status);
    }
    if (typeof body !== 'object' || body === null) {
      throw new ShopifyError(`${what} returned an unexpected response`, response.status);
    }
    return body as Record<string, unknown>;
  }

  async function tokenRequest(
    shop: string,
    params: Record<string, string>,
    what: string,
  ): Promise<ShopifyTokens> {
    const requestedAt = now();
    const response = await doFetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: options.clientId,
        client_secret: options.clientSecret,
        ...params,
      }),
    });
    const body = await readJson(response, what);
    const { access_token, refresh_token, expires_in, refresh_token_expires_in } = body;
    if (
      typeof access_token !== 'string' ||
      typeof refresh_token !== 'string' ||
      typeof expires_in !== 'number' ||
      typeof refresh_token_expires_in !== 'number'
    ) {
      throw new ShopifyError(`${what} returned no expiring token`);
    }
    return {
      accessToken: access_token,
      refreshToken: refresh_token,
      accessExpiresAt: requestedAt + expires_in * 1000,
      refreshExpiresAt: requestedAt + refresh_token_expires_in * 1000,
    };
  }

  return {
    /** Where to send the store owner so they can install the app on their store. */
    authorizationUrl(input: { shop: string; redirectUri: string; state: string }): string {
      const url = new URL(`https://${input.shop}/admin/oauth/authorize`);
      url.search = new URLSearchParams({
        client_id: options.clientId,
        scope: SCOPES,
        redirect_uri: input.redirectUri,
        state: input.state,
      }).toString();
      return url.toString();
    },

    /**
     * True only if the redirect really came from Shopify: the `hmac` parameter must be
     * the HMAC-SHA256 (hex) of every other parameter, sorted by name, keyed with our secret.
     */
    verifyCallback(query: Record<string, string>, rawQuery?: string): boolean {
      const { hmac, ...rest } = query;
      if (!hmac) return false;
      const given = Buffer.from(hmac, 'hex');
      const matches = (message: string) => {
        const expected = createHmac('sha256', options.clientSecret).update(message).digest();
        return given.length === expected.length && timingSafeEqual(given, expected);
      };

      const decoded = Object.keys(rest)
        .sort()
        .map((key) => `${key}=${rest[key]}`)
        .join('&');
      if (matches(decoded)) return true;

      // The same parameters exactly as they arrived (still URL-encoded). The two forms
      // only differ when a value contains characters that are escaped in a URL.
      if (rawQuery === undefined) return false;
      const raw = rawQuery
        .split('&')
        .filter((pair) => pair !== '' && !pair.startsWith('hmac='))
        .sort()
        .join('&');
      return matches(raw);
    },

    /** Facts about the configured secret that are safe to log when a signature fails. */
    secretDiagnostics(): { length: number; hasWhitespace: boolean } {
      return {
        length: options.clientSecret.length,
        hasWhitespace: /\s/.test(options.clientSecret),
      };
    },

    /** Trades the one-time code from the redirect for tokens. */
    exchangeCode(input: { shop: string; code: string }) {
      // expiring=1 asks for the expiring offline tokens Shopify requires of new apps.
      return tokenRequest(
        input.shop,
        { code: input.code, expiring: '1' },
        'Shopify token exchange',
      );
    },

    /** New tokens from the refresh token. The returned refresh token replaces the old one. */
    refresh(input: { shop: string; refreshToken: string }) {
      return tokenRequest(
        input.shop,
        { grant_type: 'refresh_token', refresh_token: input.refreshToken },
        'Shopify token refresh',
      );
    },

    /** One page of the store's products. Pass the returned cursor to get the next page. */
    async listProducts(input: {
      shop: string;
      accessToken: string;
      cursor: string | null;
    }): Promise<{ products: ShopifyProduct[]; nextCursor: string | null }> {
      const response = await doFetch(
        `https://${input.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Shopify-Access-Token': input.accessToken,
          },
          body: JSON.stringify({
            query: PRODUCTS_QUERY,
            variables: { first: PAGE_SIZE, after: input.cursor },
          }),
        },
      );
      const body = await readJson(response, 'Reading Shopify products');
      // GraphQL reports problems in the body, with HTTP 200.
      if (body.errors) {
        throw new ShopifyError(`Reading Shopify products failed: ${JSON.stringify(body.errors)}`);
      }
      const connection = (body.data as { products?: Record<string, unknown> } | undefined)
        ?.products;
      if (!connection || !Array.isArray(connection.nodes)) {
        throw new ShopifyError('Reading Shopify products returned an unexpected response');
      }

      const products = (connection.nodes as Array<Record<string, unknown>>).flatMap((node) => {
        if (typeof node.id !== 'string' || typeof node.title !== 'string') return [];
        const price = (
          node.priceRangeV2 as { minVariantPrice?: { amount?: unknown; currencyCode?: unknown } }
        )?.minVariantPrice;
        const amount = Number(price?.amount);
        return [
          {
            id: node.id,
            title: node.title,
            status: typeof node.status === 'string' ? node.status.toLowerCase() : 'unknown',
            totalInventory: typeof node.totalInventory === 'number' ? node.totalInventory : null,
            priceMicros:
              price?.amount != null && Number.isFinite(amount)
                ? Math.round(amount * 1_000_000)
                : null,
            currency: typeof price?.currencyCode === 'string' ? price.currencyCode : null,
            updatedAt: typeof node.updatedAt === 'string' ? node.updatedAt : null,
          },
        ];
      });

      const pageInfo = connection.pageInfo as { hasNextPage?: unknown; endCursor?: unknown };
      const nextCursor =
        pageInfo?.hasNextPage === true && typeof pageInfo.endCursor === 'string'
          ? pageInfo.endCursor
          : null;
      return { products, nextCursor };
    },
  };
}
