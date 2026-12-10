import type { Logger } from 'pino';
import type { Connection, PaginationQuery, ProductListItem } from '@adnest/shared';
import { AppError, badRequest, conflict } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import {
  normalizeShop,
  ShopifyError,
  type ShopifyClient,
  type ShopifyTokens,
} from '../lib/shopify';
import type { NewProduct, NewProductVariant, Page, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { refreshProductMappingsQuietly, type ProductMappingRepos } from './productMappingService';
import { proposeFromRulesQuietly, type RuleProposalRepos } from './ruleProposalService';
import { withSyncRun } from './syncHistory';

const PROVIDER = 'shopify';
const STATE_LIFETIME_MS = 10 * 60 * 1000;
/** Refresh a little early so a token cannot expire in the middle of a sync. */
const EXPIRY_MARGIN_MS = 60 * 1000;
/**
 * The token read or refresh under way for each connection in this process. Shared by every
 * Shopify service here (the API's and the worker's), so one store is refreshed at a time.
 */
const refreshesInProgress = new Map<string, Promise<string>>();
/** 100 products per page: a ceiling of 10,000 products per sync. */
const MAX_PAGES = 100;
/** Orders read per sync at most: 500 pages of 12. A larger backlog continues next sync. */
const MAX_ORDER_PAGES = 500;
/** How far back the first sync reads orders: all that read_orders gives. */
const ORDER_DAYS = 60;
/** How often the whole window of orders is read again, not only what changed. */
export const FULL_ORDER_READ_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What one store sync copied. `partialError`: a part after the products failed (said for
 * the customer); `needsReconnect`: the store has not granted reading orders.
 */
export type StoreSync = {
  products: number;
  variants: number;
  orders: number;
  needsReconnect: boolean;
  partialError: string | null;
};

/** What a sync says when Shopify refuses AdNest's access to the store (401 or 403). */
export const SHOPIFY_ACCESS_REFUSED =
  'Shopify refused AdNest’s access to this store, so nothing was copied. Connect the store again; if that does not help, contact AdNest.';

/** Why a store sync failed, in a sentence safe to show the customer. Detail goes to the log. */
export function shopifySyncErrorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof ShopifyError) {
    // 401 / 403: Shopify will not let AdNest into this store at all, so trying again later
    // does not help (seen 2026-12-01: every request refused with 403 after a reconnect).
    return error.status === 401 || error.status === 403
      ? SHOPIFY_ACCESS_REFUSED
      : 'Shopify refused the request. Try again later.';
  }
  if (error instanceof TypeError && error.message === 'fetch failed') {
    return 'Shopify could not be reached.';
  }
  return 'Something went wrong while syncing. The details are in the server log.';
}

/** What the Connections page is told after the round trip to Shopify. */
export type ShopifyConnectOutcome = 'connected' | 'denied' | 'failed';

export type ShopifyDeps = {
  client: ShopifyClient;
  box: SecretBox;
  /** Must match a redirect URI configured for the app in Shopify's Dev Dashboard. */
  redirectUri: string;
  /**
   * The public https address of POST /api/v1/webhooks/shopify. Absent: stores are not
   * subscribed to webhooks and only the regular syncs run.
   */
  webhookUri?: string;
  logger: Pick<Logger, 'warn'>;
  /**
   * Runs after AdNest's rules have looked at a synced store (Autopilot: the stock rules
   * propose here, and a new best seller may be worth a campaign). Never fails the sync.
   */
  afterRules?: (organizationId: string) => Promise<unknown>;
  now?: () => number;
};

type State = { organizationId: string; userId: string; shop: string; expiresAt: number };

/**
 * Links a Shopify store to an organization and copies its products into AdNest.
 * Only owners can connect, sync and disconnect; every member can read the products.
 */
export function createShopifyService(
  repos: Pick<
    Repositories,
    | 'connections'
    | 'products'
    | 'profiles'
    | 'auditLog'
    | 'syncRuns'
    | 'productVariants'
    | 'orders'
    | 'shopifyStores'
  > &
    ProductMappingRepos &
    RuleProposalRepos,
  { client, box, redirectUri, webhookUri, logger, now = Date.now, afterRules }: ShopifyDeps,
) {
  function readState(raw: string): State | null {
    try {
      const state = JSON.parse(box.decrypt(raw)) as Partial<State>;
      if (
        typeof state.organizationId !== 'string' ||
        typeof state.userId !== 'string' ||
        typeof state.shop !== 'string' ||
        typeof state.expiresAt !== 'number' ||
        state.expiresAt < now()
      ) {
        return null;
      }
      return state as State;
    } catch {
      // Not ours, altered, or encrypted with another key.
      return null;
    }
  }

  const seal = (tokens: ShopifyTokens) => box.encrypt(JSON.stringify(tokens));

  /** The store log is for admins: a failure to write it never fails connecting. */
  async function recordStoreQuietly(write: () => Promise<void>): Promise<void> {
    try {
      await write();
    } catch (error) {
      logger.warn({ err: error }, 'The Shopify store log could not be written');
    }
  }

  /**
   * A usable access token for the connection, refreshing (and storing) it when needed.
   * Shopify retires a refresh token once its successor is used, so two refreshes at once
   * (the Sync button during an automatic sync) leave one of them holding a dead token: in
   * this process they share one refresh; across processes the loser finds the winner's
   * tokens stored and uses those.
   */
  function accessTokenFor(connectionId: string, shop: string): Promise<string> {
    const running = refreshesInProgress.get(connectionId);
    if (running) return running;
    const work = readOrRefresh(connectionId, shop).finally(() =>
      refreshesInProgress.delete(connectionId),
    );
    refreshesInProgress.set(connectionId, work);
    return work;
  }

  async function readOrRefresh(connectionId: string, shop: string, again = false) {
    const stored = await repos.connections.getCredentials(connectionId);
    if (!stored) throw conflict('Shopify needs to be connected again');
    const tokens = JSON.parse(box.decrypt(stored)) as ShopifyTokens;
    if (tokens.accessExpiresAt - EXPIRY_MARGIN_MS > now()) return tokens.accessToken;

    try {
      const fresh = await client.refresh({ shop, refreshToken: tokens.refreshToken });
      // The old refresh token stops working once the new one is used, so save it first.
      await repos.connections.setCredentials(connectionId, seal(fresh));
      return fresh.accessToken;
    } catch (error) {
      // 400/401: Shopify no longer accepts this refresh token.
      if (error instanceof ShopifyError && (error.status === 400 || error.status === 401)) {
        // Another process may have refreshed meanwhile and stored newer tokens (each
        // encryption differs, so a changed value means new tokens): use those.
        if (!again && (await repos.connections.getCredentials(connectionId)) !== stored) {
          return readOrRefresh(connectionId, shop, true);
        }
        // Dead for good: the store was connected again elsewhere (Shopify keeps one current
        // token per app and store, so the newest connection retires this one), the app was
        // uninstalled, or the token went 90 days unused.
        logger.warn(
          { shop, status: error.status },
          'Shopify no longer accepts the stored sign-in; the store must be connected again',
        );
        await repos.connections.setStatus(connectionId, 'error');
        throw conflict('Shopify access has expired or was removed. Connect the store again.');
      }
      throw error;
    }
  }

  /**
   * Subscribes the store to the webhooks AdNest acts on, when a webhook address is set.
   * Best effort: without webhooks the regular syncs still run.
   */
  async function ensureWebhooksQuietly(shop: string, accessToken: string): Promise<void> {
    if (!webhookUri) return;
    try {
      await client.ensureWebhooks({ shop, accessToken, uri: webhookUri });
    } catch (error) {
      logger.warn({ err: error, shop }, 'Shopify webhooks could not be subscribed');
    }
  }

  /** Copies one store's products. The caller has already decided this may happen. */
  async function syncConnection(connection: Connection): Promise<StoreSync> {
    const organizationId = connection.organization_id;
    const shop = connection.external_account_id;
    if (!shop) throw conflict('Shopify is not connected');
    const accessToken = await accessTokenFor(connection.id, shop);
    // Shopify drops a subscription after 8 failed deliveries: put it back on every sync.
    await ensureWebhooksQuietly(shop, accessToken);

    const startedAt = new Date(now()).toISOString();
    const products: NewProduct[] = [];
    let cursor: string | null = null;
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await client.listProducts({ shop, accessToken, cursor });
      for (const product of result.products) {
        products.push({
          source: PROVIDER,
          external_id: product.id,
          title: product.title,
          handle: product.handle,
          description: product.description,
          online_store_url: product.onlineStoreUrl,
          status: product.status,
          currency: product.currency,
          price_micros: product.priceMicros,
          total_inventory: product.totalInventory,
          source_updated_at: product.updatedAt,
        });
      }
      cursor = result.nextCursor;
      if (!cursor) {
        complete = true;
        break;
      }
    }

    await repos.products.upsertMany(organizationId, products, startedAt);
    // Only a sync that saw the whole catalogue may conclude that a product is gone.
    if (complete) await repos.products.deleteStale(organizationId, PROVIDER, startedAt);
    await repos.connections.markSynced(connection.id, startedAt);

    // Variants and orders come after the products they belong to. Each part that fails
    // is said in `partialError`; what came before it stays.
    let variants = 0;
    let orders = 0;
    const problems: string[] = [];
    let needsReconnect = false;
    try {
      variants = await syncVariants(organizationId, shop, accessToken, startedAt);
    } catch (error) {
      logger.warn({ err: error, shop }, 'Shopify variants could not be copied');
      problems.push(`the variants were not (${shopifySyncErrorMessage(error)})`);
    }
    try {
      orders = await syncOrders(organizationId, shop, accessToken, startedAt);
    } catch (error) {
      if (error instanceof ShopifyError && error.code === 'ACCESS_DENIED') {
        // Connected before AdNest asked for orders: only a new connection grants it.
        needsReconnect = true;
        problems.push(
          'the orders were not: the store has to be connected again to let AdNest read orders',
        );
      } else {
        logger.warn({ err: error, shop }, 'Shopify orders could not be copied');
        problems.push(`the orders were not (${shopifySyncErrorMessage(error)})`);
      }
    }
    // Which campaigns advertise which products, now that the catalogue changed.
    await refreshProductMappingsQuietly(repos, organizationId, logger, now);
    return {
      products: products.length,
      variants,
      orders,
      needsReconnect,
      partialError:
        problems.length > 0 ? `The products were updated, but ${problems.join(', and ')}.` : null,
    };
  }

  /** Every variant, with its price, stock and the store's unit cost. Returns how many. */
  async function syncVariants(
    organizationId: string,
    shop: string,
    accessToken: string,
    startedAt: string,
  ): Promise<number> {
    const productIds = new Map(
      (await repos.products.listExternalIds(organizationId, PROVIDER)).map((p) => [
        p.external_id,
        p.id,
      ]),
    );
    const variants: NewProductVariant[] = [];
    let cursor: string | null = null;
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await client.listVariants({ shop, accessToken, cursor });
      for (const variant of result.variants) {
        const productId = productIds.get(variant.productId);
        // A variant of a product AdNest does not have (more than MAX_PAGES of products).
        if (!productId) continue;
        variants.push({
          product_id: productId,
          external_id: variant.id,
          title: variant.title,
          sku: variant.sku,
          currency: variant.costCurrency,
          price_micros: variant.priceMicros,
          unit_cost_micros: variant.unitCostMicros,
          inventory_tracked: variant.tracked,
          inventory_quantity: variant.inventoryQuantity,
          source_updated_at: variant.updatedAt,
        });
      }
      cursor = result.nextCursor;
      if (!cursor) {
        complete = true;
        break;
      }
    }
    await repos.productVariants.upsertMany(organizationId, variants, startedAt);
    if (complete) await repos.productVariants.deleteStale(organizationId, startedAt);
    return variants.length;
  }

  /**
   * The store's orders: the last ORDER_DAYS days the first time (all that Shopify's
   * read_orders gives), then those changed since the newest one stored, re-reading one day
   * before it so an order changed during the last sync is not missed. Returns how many.
   */
  async function syncOrders(
    organizationId: string,
    shop: string,
    accessToken: string,
    startedAt: string,
  ): Promise<number> {
    const windowStart = now() - ORDER_DAYS * DAY_MS;
    const [latest, oldestRead] = await Promise.all([
      repos.orders.latestSourceUpdate(organizationId, PROVIDER),
      repos.orders.oldestSyncedSince(organizationId, PROVIDER, new Date(windowStart).toISOString()),
    ]);
    // Usually only what changed since the newest stored order. But a change Shopify does
    // not mark as an update (or one missed while a sync failed) would never be read again,
    // so every FULL_ORDER_READ_DAYS the whole window is read again: when some stored order
    // in it has not been re-read for that long.
    const fullRead =
      latest === null ||
      (oldestRead !== null && Date.parse(oldestRead) < now() - FULL_ORDER_READ_DAYS * DAY_MS);
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const search = fullRead
      ? `created_at:>=${day(windowStart)}`
      : `updated_at:>=${day(Date.parse(latest) - DAY_MS)}`;

    let count = 0;
    let cursor: string | null = null;
    for (let page = 0; page < MAX_ORDER_PAGES; page += 1) {
      const result = await client.listOrders({ shop, accessToken, cursor, search });
      // Written page by page, oldest change first, so a sync cut off part-way resumes
      // from what it stored.
      await repos.orders.upsertMany(
        organizationId,
        result.orders.map((order) => ({
          source: PROVIDER,
          external_id: order.id,
          name: order.name,
          placed_at: order.createdAt,
          source_updated_at: order.updatedAt,
          cancelled_at: order.cancelledAt,
          test: order.test,
          currency: order.currency,
          financial_status: order.financialStatus,
          subtotal_micros: order.subtotalMicros,
          total_micros: order.totalMicros,
          refunded_micros: order.refundedMicros,
          lines_complete: order.linesComplete,
          lines: order.lines.map((line) => ({
            external_id: line.id,
            variant_external_id: line.variantId,
            sku: line.sku,
            quantity: line.quantity,
            current_quantity: line.currentQuantity,
            unit_price_micros: line.unitPriceMicros,
            discounted_total_micros: line.discountedTotalMicros,
          })),
        })),
        startedAt,
      );
      count += result.orders.length;
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return count;
  }

  /** One sync of the store's products, recorded in the sync history. */
  function recordedSync(connection: Connection, automatic: boolean): Promise<StoreSync> {
    return withSyncRun(
      { syncRuns: repos.syncRuns, logger, now },
      {
        organization_id: connection.organization_id,
        connection_id: connection.id,
        provider: PROVIDER,
        automatic,
      },
      shopifySyncErrorMessage,
      async () => {
        const result = await syncConnection(connection);
        return {
          result,
          records: result.products + result.variants + result.orders,
          partialError: result.partialError,
        };
      },
    );
  }

  return {
    /** The Shopify page to send the owner to, for the store they named. */
    start(actor: AuthUser, shopInput: string): { url: string } {
      const organizationId = requireOrgOwner(actor);
      const shop = normalizeShop(shopInput);
      if (!shop) {
        throw badRequest('Enter your store address, for example my-store.myshopify.com');
      }
      const state: State = {
        organizationId,
        userId: actor.id,
        shop,
        expiresAt: now() + STATE_LIFETIME_MS,
      };
      return {
        url: client.authorizationUrl({
          shop,
          redirectUri,
          state: box.encrypt(JSON.stringify(state)),
        }),
      };
    },

    /**
     * Finishes what Shopify's redirect brought back. The redirect itself is a plain browser
     * navigation with no sign-in, so the public callback only passes it on (see
     * connectTicket.ts); this runs for the signed-in person, who must be the one the
     * encrypted state names. Shopify's signature must be valid too, and the state ours,
     * unexpired and for the same store. Never throws: the result is reported as an outcome.
     */
    async complete(
      query: Record<string, string>,
      rawQuery: string | undefined,
      actor: AuthUser,
    ): Promise<ShopifyConnectOutcome> {
      // Each refusal is logged with its reason (never the code, state or signature),
      // because the person only sees a generic message.
      const refuse = (outcome: ShopifyConnectOutcome, reason: string) => {
        logger.warn({ shop: query.shop, reason }, 'Shopify callback refused');
        return outcome;
      };
      const state = query.state ? readState(query.state) : null;
      if (!state) return refuse('failed', 'state missing, expired or not ours');
      // Only the person who started the connection, signed in, can finish it: Shopify's
      // redirect proves nothing about whose browser it arrived in.
      if (actor.id !== state.userId) {
        return refuse('failed', 'somebody else started this connection');
      }
      if (!query.code) return refuse('denied', 'no code in the redirect');
      if (!client.verifyCallback(query, rawQuery)) {
        // Usually the wrong client secret. Names and sizes only: never the values.
        logger.warn(
          { parameters: Object.keys(query).sort(), secret: client.secretDiagnostics() },
          'Shopify signature check details',
        );
        return refuse('failed', 'signature did not verify');
      }
      if (normalizeShop(query.shop ?? '') !== state.shop) {
        return refuse('failed', 'redirect is for a different store than was started');
      }

      // They may have been removed, demoted or disabled while at Shopify.
      const profile = await repos.profiles.findById(state.userId);
      if (
        !profile ||
        profile.role !== 'customer' ||
        profile.disabled_at ||
        profile.organization_id !== state.organizationId ||
        profile.org_role !== 'owner'
      ) {
        return refuse('failed', 'the person who started is no longer an active owner');
      }

      try {
        const tokens = await client.exchangeCode({ shop: state.shop, code: query.code });
        const connection = await repos.connections.upsert(state.organizationId, {
          provider: PROVIDER,
          status: 'connected',
          external_account_id: state.shop,
          account_name: state.shop,
          pending_account_ids: [state.shop],
          account_options: [],
          login_account_id: null,
          credentials_encrypted: seal(tokens),
          connected_by: profile.id,
        });
        await repos.auditLog.insert({
          organization_id: state.organizationId,
          actor_id: profile.id,
          action: 'connection.connected',
          target_type: 'connection',
          target_id: connection.id,
          metadata: { provider: PROVIDER, shop: state.shop },
        });
        await recordStoreQuietly(() =>
          repos.shopifyStores.recordConnected({
            organization_id: state.organizationId,
            shop: state.shop,
            connected_by: profile.id,
            at: new Date(now()).toISOString(),
          }),
        );
        await ensureWebhooksQuietly(state.shop, tokens.accessToken);
        return 'connected';
      } catch (error) {
        logger.warn({ err: error }, 'Connecting Shopify failed');
        return 'failed';
      }
    },

    /**
     * Copies the store's products into AdNest: new ones are added, existing ones
     * updated, and ones no longer in the store removed. Nothing is written to Shopify.
     */
    async syncProducts(actor: AuthUser): Promise<{ count: number }> {
      const organizationId = requireOrgOwner(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection?.external_account_id) throw conflict('Shopify is not connected');

      // A part that failed (variants, orders) is in the sync history, shown on the
      // Connections page; the products were copied, so the button reports success.
      let result: StoreSync;
      try {
        result = await recordedSync(connection, false);
      } catch (error) {
        const refused =
          error instanceof ShopifyError && (error.status === 401 || error.status === 403);
        if (!refused) throw error;
        // Shopify's own 401 / 403 would otherwise be answered as if the owner's request were
        // wrong, with nothing in the log. Say what happened, and keep the detail here.
        logger.warn(
          { err: error, shop: connection.external_account_id, status: error.status },
          error.status === 403
            ? 'Shopify refused a store sync with 403: for a custom-distribution app, check that this server’s address is on the app’s IP allowlist'
            : 'Shopify refused a store sync',
        );
        throw conflict(shopifySyncErrorMessage(error));
      }
      // Stock may have changed: AdNest's rules look again (they only ever propose).
      await proposeFromRulesQuietly(repos, organizationId, logger, now);
      await afterRules?.(organizationId).catch(() => undefined);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.synced',
        target_type: 'connection',
        target_id: connection.id,
        metadata: {
          provider: PROVIDER,
          products: result.products,
          variants: result.variants,
          orders: result.orders,
        },
      });
      return { count: result.products };
    },

    /**
     * The worker's sync of one organization's store. Recorded in the sync history and
     * the log, not the audit log, which records what people did. Returns null when there
     * is nothing to sync: no store, or one that needs connecting again (a sync would only
     * fail until the owner does). Throws when the sync fails, so the job can retry.
     */
    async syncAutomatically(organizationId: string): Promise<StoreSync | null> {
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection?.external_account_id || connection.status !== 'connected') return null;
      const result = await recordedSync(connection, true);
      await proposeFromRulesQuietly(repos, organizationId, logger, now);
      await afterRules?.(organizationId).catch(() => undefined);
      return result;
    },

    /**
     * Unlinks the store: deletes the stored tokens and the copied products.
     * The app itself stays installed on the store until its owner uninstalls it in Shopify.
     */
    async disconnect(actor: AuthUser): Promise<void> {
      const organizationId = requireOrgOwner(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) throw conflict('Shopify is not connected');

      await repos.connections.delete(connection.id);
      // The copied catalogue (its variants go with it) and the copied orders.
      await repos.products.deleteBySource(organizationId, PROVIDER);
      await repos.orders.deleteBySource(organizationId, PROVIDER);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.disconnected',
        target_type: 'connection',
        target_id: connection.id,
        metadata: { provider: PROVIDER },
      });
      const shop = connection.external_account_id?.toLowerCase();
      if (shop) {
        await recordStoreQuietly(() =>
          repos.shopifyStores.recordDisconnected(
            organizationId,
            shop,
            new Date(now()).toISOString(),
          ),
        );
      }
    },
  };
}

/** Reading products needs no Shopify configuration, so it lives apart from the service above. */
/** The share of the price left after the cost per item, one decimal; null when unknown. */
export function marginPct(price: number | null, cost: number | null): number | null {
  if (price === null || cost === null || price <= 0) return null;
  return Math.round(((price - cost) / price) * 1000) / 10;
}

export function createProductService(repos: Pick<Repositories, 'products' | 'productVariants'>) {
  return {
    /** The caller's own organization's products, each with its variants. */
    async listProducts(user: AuthUser, page: PaginationQuery): Promise<Page<ProductListItem>> {
      const organizationId = requireOrganizationId(user);
      const products = await repos.products.listByOrganization(organizationId, page);
      const variants = await repos.productVariants.listByProducts(
        organizationId,
        products.data.map((product) => product.id),
      );
      return {
        total: products.total,
        data: products.data.map((product) => ({
          ...product,
          variants: variants
            .filter((variant) => variant.product_id === product.id)
            .map((variant) => ({
              external_id: variant.external_id,
              title: variant.title,
              sku: variant.sku,
              price_micros: variant.price_micros,
              unit_cost_micros: variant.unit_cost_micros,
              margin_pct: marginPct(variant.price_micros, variant.unit_cost_micros),
              inventory_tracked: variant.inventory_tracked,
              inventory_quantity: variant.inventory_quantity,
            })),
        })),
      };
    },
  };
}

export type ShopifyService = ReturnType<typeof createShopifyService>;
export type ProductService = ReturnType<typeof createProductService>;
