import type { RequestHandler } from 'express';
import type { Logger } from 'pino';
import type { ShopifyClient } from '../lib/shopify';
import type { Repositories } from '../repositories/types';

/**
 * A webhook brings the store's next sync forward to within this long. A burst of webhooks
 * (an order created, then paid, then fulfilled) gives one sync.
 */
export const WEBHOOK_SYNC_DELAY_MS = 60_000;

const PROVIDER = 'shopify';

export type ShopifyWebhookRepos = Pick<
  Repositories,
  'connections' | 'jobs' | 'orders' | 'products' | 'shopifyStores'
>;

/**
 * POST /api/v1/webhooks/shopify: every webhook Shopify sends AdNest, public and trusted
 * only through its signature (HMAC of the raw body with the app's client secret). Mounted
 * before the JSON parser, which would change the body.
 *
 * What each topic does (shopify.dev, checked 2026-11-28):
 * - orders/create, orders/updated: the store's next sync is brought forward. The order is
 *   read by the sync, through the same tested code, not from the webhook's body.
 * - orders/delete: the stored order is removed (the sync never would).
 * - app/uninstalled: the connection is marked as needing to be connected again.
 * - customers/data_request, customers/redact: AdNest stores no customer data (no names,
 *   emails, addresses or phones), so there is nothing to send or remove. Acknowledged.
 * - shop/redact (48 hours after the app is uninstalled): the store's copied products,
 *   variants and orders and the connection are deleted, unless the store was connected
 *   again since. The store's rows in the admins' store log are deleted too, except the
 *   organization's that has it connected again.
 *
 * Answers 401 to a bad signature (Shopify's rule), 200 once handled, and 500 when AdNest
 * itself failed, so Shopify retries (8 times over 4 hours). Every action is safe to repeat:
 * Shopify may deliver the same webhook twice. The body is never logged.
 */
export function createShopifyWebhookHandler(
  repos: ShopifyWebhookRepos,
  {
    client,
    logger,
    now = Date.now,
  }: {
    client: Pick<ShopifyClient, 'verifyWebhook'>;
    logger: Pick<Logger, 'info' | 'warn' | 'error'>;
    now?: () => number;
  },
): RequestHandler {
  async function handle(topic: string, shop: string, payload: unknown): Promise<string> {
    const connection = (await repos.connections.listByProvider(PROVIDER)).find(
      (candidate) => candidate.external_account_id?.toLowerCase() === shop,
    );
    if (topic === 'customers/data_request' || topic === 'customers/redact') {
      return 'no customer data is stored';
    }
    if (topic === 'shop/redact') {
      // The store log keeps a store after it is disconnected, so it is cleared here even
      // when no organization has the store any more.
      const keep = connection?.status === 'connected' ? connection.organization_id : undefined;
      await repos.shopifyStores.deleteByShop(shop, keep);
    }
    if (!connection) return 'no organization has this store';
    const organizationId = connection.organization_id;

    switch (topic) {
      case 'orders/create':
      case 'orders/updated':
        await repos.jobs.runBy(
          'shopify.sync',
          organizationId,
          new Date(now() + WEBHOOK_SYNC_DELAY_MS).toISOString(),
        );
        return 'sync brought forward';
      case 'orders/delete': {
        const id = (payload as { id?: unknown } | null)?.id;
        if ((typeof id !== 'number' && typeof id !== 'string') || !/^\d+$/.test(String(id))) {
          return 'no order id';
        }
        await repos.orders.deleteOne(organizationId, PROVIDER, `gid://shopify/Order/${id}`);
        return 'order removed';
      }
      case 'app/uninstalled':
        await repos.connections.setStatus(connection.id, 'error');
        return 'connection needs connecting again';
      case 'shop/redact':
        if (connection.status === 'connected') return 'store was connected again; kept';
        await repos.orders.deleteBySource(organizationId, PROVIDER);
        // Variants and product links go with their products.
        await repos.products.deleteBySource(organizationId, PROVIDER);
        await repos.connections.delete(connection.id);
        return 'store data deleted';
      default:
        return 'topic not used';
    }
  }

  return async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!client.verifyWebhook(raw, req.get('x-shopify-hmac-sha256'))) {
      logger.warn('A Shopify webhook with a bad signature was refused');
      res.status(401).json({ error: { code: 'unauthorized', message: 'Invalid signature' } });
      return;
    }
    const topic = (req.get('x-shopify-topic') ?? '').toLowerCase();
    const shop = (req.get('x-shopify-shop-domain') ?? '').toLowerCase();
    let payload: unknown = null;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      // Only orders/delete reads the body; it then finds no id.
    }
    try {
      const outcome = await handle(topic, shop, payload);
      logger.info({ topic, shop, outcome }, 'Shopify webhook');
      res.status(200).json({ ok: true });
    } catch (error) {
      logger.error({ err: error, topic, shop }, 'A Shopify webhook could not be handled');
      res
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Could not handle the webhook' } });
    }
  };
}
