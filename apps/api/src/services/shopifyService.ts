import type { Logger } from 'pino';
import type { Connection, PaginationQuery, Product } from '@adnest/shared';
import { badRequest, conflict } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import {
  normalizeShop,
  ShopifyError,
  type ShopifyClient,
  type ShopifyTokens,
} from '../lib/shopify';
import type { NewProduct, Page, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const PROVIDER = 'shopify';
const STATE_LIFETIME_MS = 10 * 60 * 1000;
/** Refresh a little early so a token cannot expire in the middle of a sync. */
const EXPIRY_MARGIN_MS = 60 * 1000;
/** 100 products per page: a ceiling of 10,000 products per sync. */
const MAX_PAGES = 100;

/** What the Connections page is told after the round trip to Shopify. */
export type ShopifyConnectOutcome = 'connected' | 'denied' | 'failed';

export type ShopifyDeps = {
  client: ShopifyClient;
  box: SecretBox;
  /** Must match a redirect URI configured for the app in Shopify's Dev Dashboard. */
  redirectUri: string;
  logger: Pick<Logger, 'warn'>;
  now?: () => number;
};

type State = { organizationId: string; userId: string; shop: string; expiresAt: number };

/**
 * Links a Shopify store to an organization and copies its products into AdNest.
 * Only owners can connect, sync and disconnect; every member can read the products.
 */
export function createShopifyService(
  repos: Pick<Repositories, 'connections' | 'products' | 'profiles' | 'auditLog'>,
  { client, box, redirectUri, logger, now = Date.now }: ShopifyDeps,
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

  /** A usable access token for the connection, refreshing (and storing) it when needed. */
  async function accessTokenFor(connectionId: string, shop: string): Promise<string> {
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
      // 400/401: the refresh token is dead (expired, or the app was uninstalled).
      if (error instanceof ShopifyError && (error.status === 400 || error.status === 401)) {
        await repos.connections.setStatus(connectionId, 'error');
        throw conflict('Shopify access has expired or was removed. Connect the store again.');
      }
      throw error;
    }
  }

  /** Copies one store's products. The caller has already decided this may happen. */
  async function syncConnection(connection: Connection): Promise<number> {
    const organizationId = connection.organization_id;
    const shop = connection.external_account_id;
    if (!shop) throw conflict('Shopify is not connected');
    const accessToken = await accessTokenFor(connection.id, shop);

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
    return products.length;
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
     * Handles Shopify's redirect. There is no signed-in user on this request, so it is
     * trusted only if Shopify's signature is valid AND the encrypted state is ours, unexpired
     * and for the same store. Never throws: the result is reported as an outcome.
     */
    async complete(
      query: Record<string, string>,
      rawQuery?: string,
    ): Promise<ShopifyConnectOutcome> {
      // Each refusal is logged with its reason (never the code, state or signature),
      // because the person only sees a generic message.
      const refuse = (outcome: ShopifyConnectOutcome, reason: string) => {
        logger.warn({ shop: query.shop, reason }, 'Shopify callback refused');
        return outcome;
      };
      const state = query.state ? readState(query.state) : null;
      if (!state) return refuse('failed', 'state missing, expired or not ours');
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

      const count = await syncConnection(connection);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.synced',
        target_type: 'connection',
        target_id: connection.id,
        metadata: { provider: PROVIDER, products: count },
      });
      return { count };
    },

    /**
     * Background job: syncs every connected store that has not synced within
     * `intervalMs`. One store failing never stops the others. Automatic runs are
     * logged, not written to the audit log, which records what people did.
     */
    async syncDue(intervalMs: number): Promise<{ synced: number; failed: number }> {
      const cutoff = now() - intervalMs;
      const due = (await repos.connections.listByProvider(PROVIDER)).filter(
        (connection) =>
          connection.status === 'connected' &&
          connection.external_account_id !== null &&
          (connection.last_synced_at === null || Date.parse(connection.last_synced_at) <= cutoff),
      );

      let synced = 0;
      let failed = 0;
      for (const connection of due) {
        try {
          await syncConnection(connection);
          synced += 1;
        } catch (error) {
          failed += 1;
          logger.warn(
            { err: error, shop: connection.external_account_id },
            'Automatic Shopify sync failed',
          );
        }
      }
      return { synced, failed };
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
      await repos.products.deleteBySource(organizationId, PROVIDER);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.disconnected',
        target_type: 'connection',
        target_id: connection.id,
        metadata: { provider: PROVIDER },
      });
    },
  };
}

/** Reading products needs no Shopify configuration, so it lives apart from the service above. */
export function createProductService(repos: Pick<Repositories, 'products'>) {
  return {
    /** The caller's own organization's products. */
    listProducts(user: AuthUser, page: PaginationQuery): Promise<Page<Product>> {
      return repos.products.listByOrganization(requireOrganizationId(user), page);
    },
  };
}

export type ShopifyService = ReturnType<typeof createShopifyService>;
export type ProductService = ReturnType<typeof createProductService>;
