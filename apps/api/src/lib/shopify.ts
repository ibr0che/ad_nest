import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The Shopify endpoints the API talks to: the OAuth install flow for one store,
 * token refresh, and reading products through the GraphQL Admin API.
 */

/** Bump when upgrading; Shopify keeps each stable version for about a year. */
export const SHOPIFY_API_VERSION = '2026-10';
/**
 * Read-only. read_products covers products, variants, stock and each item's unit cost
 * (InventoryItem allows read_products or read_inventory); read_orders covers the last 60
 * days of orders. A store connected before read_orders was added must be connected again.
 */
export const SCOPES = 'read_products,read_orders';
/** Shopify's own pattern for a store hostname; both ends are anchored on purpose. */
const SHOP_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;
const PAGE_SIZE = 100;

const PRODUCTS_QUERY = `
  query Products($first: Int!, $after: String) {
    products(first: $first, after: $after) {
      nodes {
        id
        title
        handle
        description(truncateAt: 2000)
        onlineStoreUrl
        status
        totalInventory
        updatedAt
        priceRangeV2 { minVariantPrice { amount currencyCode } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

/*
 * Every field below was checked against Shopify's 2026-10 GraphQL Admin reference on
 * 2026-11-28 (ProductVariant, InventoryItem, Order, LineItem, MoneyBag, the productVariants
 * and orders queries). Page sizes keep each query's requested cost under Shopify's limit
 * of 1,000 points per query.
 */
const VARIANTS_QUERY = `
  query Variants($first: Int!, $after: String) {
    productVariants(first: $first, after: $after) {
      nodes {
        id
        title
        sku
        price
        inventoryQuantity
        updatedAt
        product { id }
        inventoryItem { tracked unitCost { amount currencyCode } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;
const VARIANT_PAGE_SIZE = 100;

/*
 * Webhooks, checked against shopify.dev on 2026-11-28 (webhookSubscriptionCreate and the
 * WebhookSubscriptionTopic enum, 2026-10): the address field is `uri`. Order topics need
 * read_orders; the three privacy topics cannot be subscribed through the API and are set
 * in the app's configuration in the Dev Dashboard instead (see docs/DEPLOYMENT.md).
 */
export const WEBHOOK_TOPICS = [
  'ORDERS_CREATE',
  'ORDERS_UPDATED',
  'ORDERS_DELETE',
  'APP_UNINSTALLED',
] as const;
const WEBHOOKS_QUERY = `
  query Webhooks {
    webhookSubscriptions(first: 100) {
      nodes { id topic uri }
    }
  }
`;
const SUBSCRIBE_MUTATION = `
  mutation Subscribe($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
      webhookSubscription { id topic uri }
      userErrors { field message }
    }
  }
`;

/** Lines read per order; an order with more is stored with `linesComplete: false`. */
const ORDER_LINES_PER_ORDER = 10;
const ORDER_PAGE_SIZE = 12;

/** No customer fields (name, email, address, phone) are asked for, ever. */
const ORDERS_QUERY = `
  query Orders($first: Int!, $after: String, $query: String) {
    orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
      nodes {
        id
        name
        createdAt
        updatedAt
        cancelledAt
        test
        currencyCode
        displayFinancialStatus
        subtotalPriceSet { shopMoney { amount } }
        totalPriceSet { shopMoney { amount } }
        totalRefundedSet { shopMoney { amount } }
        lineItems(first: ${ORDER_LINES_PER_ORDER}) {
          nodes {
            id
            sku
            quantity
            currentQuantity
            variant { id }
            originalUnitPriceSet { shopMoney { amount } }
            discountedTotalSet { shopMoney { amount } }
          }
          pageInfo { hasNextPage }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

/** Retries of a throttled request before giving up. */
const MAX_THROTTLE_RETRIES = 5;

/**
 * Something Shopify refused or answered unexpectedly. Safe to log, not to show. `code` is
 * Shopify's GraphQL error code when it gave one: `ACCESS_DENIED` (a scope the store has
 * not granted) or `THROTTLED` (Shopify's documented codes, response-codes page).
 */
export class ShopifyError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'ShopifyError';
  }
}

export type ShopifyVariant = {
  id: string;
  productId: string;
  title: string;
  sku: string | null;
  priceMicros: number | null;
  /** The store's "cost per item"; null when not entered. */
  unitCostMicros: number | null;
  costCurrency: string | null;
  tracked: boolean | null;
  inventoryQuantity: number | null;
  updatedAt: string | null;
};

export type ShopifyOrderLine = {
  id: string;
  variantId: string | null;
  sku: string | null;
  quantity: number;
  currentQuantity: number;
  unitPriceMicros: number | null;
  discountedTotalMicros: number | null;
};

export type ShopifyOrder = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  test: boolean;
  currency: string;
  financialStatus: string | null;
  subtotalMicros: number | null;
  totalMicros: number;
  refundedMicros: number;
  lines: ShopifyOrderLine[];
  linesComplete: boolean;
};

/** A decimal amount ("19.99") in micros, or null. */
const toMicros = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 1_000_000) : null;
};
/** A MoneyBag's amount in the shop's currency, in micros. */
const shopMoney = (bag: unknown): number | null =>
  toMicros((bag as { shopMoney?: { amount?: unknown } } | null)?.shopMoney?.amount);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;
const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null;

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
  /** The product's address in the online store: /products/<handle>. */
  handle: string | null;
  /** Plain text, HTML removed, at most 2,000 characters; null when empty. */
  description: string | null;
  /** Its page on the online store; null when not published there. */
  onlineStoreUrl: string | null;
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
  /** How the client waits before retrying a throttled request; tests replace it. */
  sleep?: (ms: number) => Promise<void>;
}) {
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  /**
   * One GraphQL Admin request. Problems come back in the body with HTTP 200 (Shopify's
   * response-codes page): a THROTTLED request is retried after waiting for the cost
   * bucket to refill; any other error throws, carrying Shopify's code.
   */
  async function graphql(
    input: { shop: string; accessToken: string },
    query: string,
    variables: Record<string, unknown>,
    what: string,
  ): Promise<Record<string, unknown>> {
    for (let attempt = 0; ; attempt += 1) {
      const response = await doFetch(
        `https://${input.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Shopify-Access-Token': input.accessToken,
          },
          body: JSON.stringify({ query, variables }),
        },
      );
      const body = await readJson(response, what);
      const errors = Array.isArray(body.errors) ? (body.errors as unknown[]) : [];
      if (errors.length === 0 && body.errors === undefined) {
        const data = body.data;
        if (typeof data !== 'object' || data === null) {
          throw new ShopifyError(`${what} returned an unexpected response`);
        }
        return data as Record<string, unknown>;
      }
      const codes = errors.map(
        (error) => (error as { extensions?: { code?: unknown } } | null)?.extensions?.code,
      );
      if (codes.includes('THROTTLED') && attempt < MAX_THROTTLE_RETRIES) {
        // Wait until the bucket holds what this query asked for; one second if unknown.
        const cost = (
          body.extensions as
            | {
                cost?: {
                  requestedQueryCost?: unknown;
                  throttleStatus?: { currentlyAvailable?: unknown; restoreRate?: unknown };
                };
              }
            | undefined
        )?.cost;
        const needed = Number(cost?.requestedQueryCost);
        const available = Number(cost?.throttleStatus?.currentlyAvailable);
        const rate = Number(cost?.throttleStatus?.restoreRate);
        const seconds =
          Number.isFinite(needed) && Number.isFinite(available) && rate > 0
            ? Math.max(1, Math.ceil((needed - available) / rate))
            : 1;
        await sleep(Math.min(seconds, 30) * 1000);
        continue;
      }
      const code = codes.find((value): value is string => typeof value === 'string') ?? null;
      throw new ShopifyError(`${what} failed: ${JSON.stringify(body.errors)}`, undefined, code);
    }
  }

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

    /**
     * True only if a webhook really came from Shopify: `X-Shopify-Hmac-SHA256` must be the
     * base64 HMAC-SHA256 of the raw body, keyed with the app's client secret (shopify.dev,
     * "Verify webhook deliveries", checked 2026-11-28).
     */
    verifyWebhook(rawBody: Buffer, hmacHeader: string | undefined): boolean {
      if (!hmacHeader) return false;
      const given = Buffer.from(hmacHeader, 'base64');
      const expected = createHmac('sha256', options.clientSecret).update(rawBody).digest();
      return given.length === expected.length && timingSafeEqual(given, expected);
    },

    /**
     * Makes sure the store sends AdNest the webhooks it acts on, at `uri`. Existing
     * subscriptions to the same topic and address are kept; Shopify deletes a subscription
     * after 8 failed deliveries, so calling this again restores it. Returns the topics it
     * subscribed to now.
     */
    async ensureWebhooks(input: {
      shop: string;
      accessToken: string;
      uri: string;
    }): Promise<string[]> {
      const data = await graphql(input, WEBHOOKS_QUERY, {}, 'Reading Shopify webhooks');
      const nodes = (data.webhookSubscriptions as { nodes?: unknown } | undefined)?.nodes;
      const existing = new Set(
        (Array.isArray(nodes) ? nodes : []).flatMap((node) => {
          const { topic, uri } = (node ?? {}) as { topic?: unknown; uri?: unknown };
          return typeof topic === 'string' && uri === input.uri ? [topic] : [];
        }),
      );
      const created: string[] = [];
      for (const topic of WEBHOOK_TOPICS) {
        if (existing.has(topic)) continue;
        const result = await graphql(
          input,
          SUBSCRIBE_MUTATION,
          { topic, webhookSubscription: { uri: input.uri } },
          'Subscribing to a Shopify webhook',
        );
        const errors = (result.webhookSubscriptionCreate as { userErrors?: unknown } | undefined)
          ?.userErrors;
        if (Array.isArray(errors) && errors.length > 0) {
          throw new ShopifyError(
            `Subscribing to ${topic} was refused: ${JSON.stringify(errors).slice(0, 300)}`,
          );
        }
        created.push(topic);
      }
      return created;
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
      const data = await graphql(
        input,
        PRODUCTS_QUERY,
        { first: PAGE_SIZE, after: input.cursor },
        'Reading Shopify products',
      );
      const connection = data.products as Record<string, unknown> | undefined;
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
            handle: typeof node.handle === 'string' && node.handle !== '' ? node.handle : null,
            description: text(node.description)?.trim() || null,
            onlineStoreUrl:
              typeof node.onlineStoreUrl === 'string' && /^https?:\/\//.test(node.onlineStoreUrl)
                ? node.onlineStoreUrl
                : null,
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

    /** One page of every product's variants, with stock and unit cost. */
    async listVariants(input: {
      shop: string;
      accessToken: string;
      cursor: string | null;
    }): Promise<{ variants: ShopifyVariant[]; nextCursor: string | null }> {
      const data = await graphql(
        input,
        VARIANTS_QUERY,
        { first: VARIANT_PAGE_SIZE, after: input.cursor },
        'Reading Shopify variants',
      );
      const connection = data.productVariants as Record<string, unknown> | undefined;
      if (!connection || !Array.isArray(connection.nodes)) {
        throw new ShopifyError('Reading Shopify variants returned an unexpected response');
      }
      const variants = (connection.nodes as Array<Record<string, unknown>>).flatMap((node) => {
        const productId = text((node.product as { id?: unknown } | null)?.id);
        if (typeof node.id !== 'string' || !productId) return [];
        const item = node.inventoryItem as {
          tracked?: unknown;
          unitCost?: { amount?: unknown; currencyCode?: unknown } | null;
        } | null;
        return [
          {
            id: node.id,
            productId,
            title: text(node.title) ?? '',
            sku: text(node.sku),
            priceMicros: toMicros(node.price),
            unitCostMicros: toMicros(item?.unitCost?.amount),
            costCurrency: text(item?.unitCost?.currencyCode),
            tracked: typeof item?.tracked === 'boolean' ? item.tracked : null,
            inventoryQuantity: whole(node.inventoryQuantity),
            updatedAt: text(node.updatedAt),
          },
        ];
      });
      return { variants, nextCursor: nextCursorOf(connection) };
    },

    /**
     * One page of orders matching `search` (Shopify's search syntax, e.g.
     * "updated_at:>=2026-11-01"), oldest change first. No customer fields are read.
     */
    async listOrders(input: {
      shop: string;
      accessToken: string;
      cursor: string | null;
      search: string;
    }): Promise<{ orders: ShopifyOrder[]; nextCursor: string | null }> {
      const data = await graphql(
        input,
        ORDERS_QUERY,
        { first: ORDER_PAGE_SIZE, after: input.cursor, query: input.search },
        'Reading Shopify orders',
      );
      const connection = data.orders as Record<string, unknown> | undefined;
      if (!connection || !Array.isArray(connection.nodes)) {
        throw new ShopifyError('Reading Shopify orders returned an unexpected response');
      }
      const orders = (connection.nodes as Array<Record<string, unknown>>).flatMap((node) => {
        const createdAt = text(node.createdAt);
        const updatedAt = text(node.updatedAt);
        const currency = text(node.currencyCode);
        const total = shopMoney(node.totalPriceSet);
        if (
          typeof node.id !== 'string' ||
          !createdAt ||
          !updatedAt ||
          !currency ||
          total === null
        ) {
          return [];
        }
        const lineItems = node.lineItems as {
          nodes?: Array<Record<string, unknown>>;
          pageInfo?: { hasNextPage?: unknown };
        } | null;
        const lines = (lineItems?.nodes ?? []).flatMap((line): ShopifyOrderLine[] =>
          typeof line.id === 'string'
            ? [
                {
                  id: line.id,
                  variantId: text((line.variant as { id?: unknown } | null)?.id),
                  sku: text(line.sku),
                  quantity: whole(line.quantity) ?? 0,
                  currentQuantity: whole(line.currentQuantity) ?? 0,
                  unitPriceMicros: shopMoney(line.originalUnitPriceSet),
                  discountedTotalMicros: shopMoney(line.discountedTotalSet),
                },
              ]
            : [],
        );
        return [
          {
            id: node.id,
            name: text(node.name) ?? node.id,
            createdAt,
            updatedAt,
            cancelledAt: text(node.cancelledAt),
            test: node.test === true,
            currency,
            financialStatus: text(node.displayFinancialStatus)?.toLowerCase() ?? null,
            subtotalMicros: shopMoney(node.subtotalPriceSet),
            totalMicros: total,
            refundedMicros: shopMoney(node.totalRefundedSet) ?? 0,
            lines,
            linesComplete: lineItems?.pageInfo?.hasNextPage !== true,
          },
        ];
      });
      return { orders, nextCursor: nextCursorOf(connection) };
    },
  };
}

/** The cursor of the next page, or null when this was the last. */
function nextCursorOf(connection: Record<string, unknown>): string | null {
  const pageInfo = connection.pageInfo as { hasNextPage?: unknown; endCursor?: unknown };
  return pageInfo?.hasNextPage === true && typeof pageInfo.endCursor === 'string'
    ? pageInfo.endCursor
    : null;
}
