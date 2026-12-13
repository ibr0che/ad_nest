import {
  ERROR_CODES,
  type Connection,
  type StripeRevenueQuery,
  type StripeRevenueResponse,
} from '@adnest/shared';
import type { Logger } from 'pino';
import { adSpendSince } from '../billing/adSpend';
import { AppError, conflict, forbidden, rateLimited } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import { StripeError, type StripeClient, type StripePage, type StripeTokens } from '../lib/stripe';
import { stripeRevenue } from '../metrics/stripe';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { withSyncRun } from './syncHistory';

const PROVIDER = 'stripe';
const STATE_LIFETIME_MS = 10 * 60 * 1000;
/** How long Stripe's access token works; its answer does not say. */
const ACCESS_LIFETIME_MS = 60 * 60 * 1000;
/** Refresh a little early so a token cannot expire in the middle of a request. */
const EXPIRY_MARGIN_MS = 60 * 1000;
/** Refresh tokens work once, so new ones must not be lost to one failed write. */
const SAVE_ATTEMPTS = 3;

const DAY = 24 * 60 * 60;
/** How far back the first sync reads, in days: all the Overview can show. */
export const FIRST_IMPORT_DAYS = 90;
/** Read again before the newest stored transaction, so a late one is not missed. */
export const OVERLAP_DAYS = 2;
/** A payment's invoice can be this much older than the payment. */
const INVOICE_DAYS = 60;
/** The ledger is read in slices; one with more pages than this is halved and read again. */
const SLICE_SECONDS = 7 * DAY;
const MIN_SLICE_SECONDS = 60 * 60;
export const MAX_SLICE_PAGES = 50;
/** Pages read at most for one list of subscriptions or invoice payments (100 rows each). */
export const MAX_LIST_PAGES = 100;
/** After this long a sync stops at the end of a slice; the next one goes on from there. */
export const SYNC_BUDGET_MS = 5 * 60 * 1000;
/** A run still marked as running after this long has crashed. */
export const RUNNING_FOR_MS = 15 * 60 * 1000;
/** The button starts at most one sync a minute. */
const BUTTON_WAIT_MS = 60 * 1000;

/** Connections being synced in this process, by the API or the worker. */
const syncing = new Set<string>();

/** What the Connections page is told after the round trip to Stripe. */
export type StripeConnectOutcome = 'connected' | 'denied' | 'failed';

export type StripeDeps = {
  client: StripeClient;
  box: SecretBox;
  /** Must be one of allowed_redirect_uris in the Stripe App's manifest. */
  redirectUri: string;
};

type State = {
  provider: typeof PROVIDER;
  organizationId: string;
  userId: string;
  expiresAt: number;
};

type StoredTokens = StripeTokens & { accessExpiresAt: number };

/** `partialError`: a part besides the payments failed, or there is more to copy. */
export type StripeSync = { transactions: number; partialError: string | null };

const reconnect = () =>
  conflict('Stripe access has expired or was removed. An owner needs to connect Stripe again.');
const alreadyRunning = () =>
  conflict('A Stripe sync is already running. Try again when it has finished.');
const notConnected = () => conflict('Stripe is not connected');
/** No code of its own: the closest one is the general failure. */
const failed = (message: string) => new AppError(502, ERROR_CODES.internal, message);

/** A Stripe refusal as an error that says what to do, without Stripe's own words. */
function appErrorFor(error: StripeError): AppError {
  switch (error.kind) {
    case 'rate_limited':
      return rateLimited('Stripe is limiting requests right now. Try again in a few minutes.');
    case 'permission':
      return forbidden(
        'Stripe has not given AdNest the permission it needs to read this. Connect Stripe again; if that does not help, contact AdNest.',
      );
    case 'unreachable':
      return failed('Stripe could not be reached. Try again in a minute.');
    default:
      return failed('Stripe did not answer as expected. Try again later.');
  }
}

/** Why a Stripe sync failed, in a sentence safe to show the customer. */
export function stripeSyncErrorMessage(error: unknown): string {
  return error instanceof AppError
    ? error.message
    : 'Something went wrong while syncing. The details are in the server log.';
}

/**
 * Links an organization's own Stripe account, read only, and copies its ledger (payments,
 * refunds, disputes, fees) and subscriptions into AdNest. Nothing is ever changed in Stripe.
 * Only owners connect, sync and disconnect; every member can read the figures. Reading what
 * is stored and disconnecting work without Stripe settings (`deps` null).
 */
export function createStripeService(
  repos: Pick<
    Repositories,
    'connections' | 'profiles' | 'auditLog' | 'syncRuns' | 'stripe' | 'metricsDaily' | 'campaigns'
  >,
  deps: StripeDeps | null,
  { logger, now = Date.now }: { logger: Pick<Logger, 'warn' | 'error'>; now?: () => number },
) {
  const iso = (ms: number) => new Date(ms).toISOString();

  function configured(): StripeDeps {
    if (!deps) throw conflict('Connecting Stripe is not set up on this server');
    return deps;
  }

  function readState(raw: string): State | null {
    try {
      const state = JSON.parse(configured().box.decrypt(raw)) as Partial<State>;
      if (
        // A state made for another provider's connection is not this one's.
        state.provider !== PROVIDER ||
        typeof state.organizationId !== 'string' ||
        typeof state.userId !== 'string' ||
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

  const seal = (tokens: StripeTokens) =>
    configured().box.encrypt(
      JSON.stringify({
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        accessExpiresAt: now() + ACCESS_LIFETIME_MS,
      } satisfies StoredTokens),
    );

  /** Stripe took the access away for good: only connecting again helps. */
  async function withdrawn(connectionId: string, error: StripeError): Promise<never> {
    logger.warn({ err: error, connectionId }, 'Stripe no longer accepts the stored sign-in');
    await repos.connections.setStatus(connectionId, 'error');
    throw reconnect();
  }

  /**
   * A usable access token for the connection, refreshing (and storing) it when it is about to
   * expire or is the one Stripe just refused. A refresh token works once. In this process only
   * one sync of a connection runs at a time (`syncing`), so there is never a second refresh
   * at once; when another process was faster, its tokens are found stored and used.
   */
  async function accessToken(
    connectionId: string,
    refused: string | null,
    again = false,
  ): Promise<string> {
    const { client, box } = configured();
    const stored = await repos.connections.getCredentials(connectionId);
    if (!stored) throw notConnected();
    const tokens = JSON.parse(box.decrypt(stored)) as StoredTokens;
    if (tokens.accessToken !== refused && tokens.accessExpiresAt - EXPIRY_MARGIN_MS > now()) {
      return tokens.accessToken;
    }

    let fresh: StripeTokens;
    try {
      fresh = await client.refresh(tokens.refreshToken);
    } catch (error) {
      if (!(error instanceof StripeError)) throw error;
      if (error.kind === 'invalid_grant') {
        // Each encryption differs, so a changed value means newer tokens: use those.
        if (!again && (await repos.connections.getCredentials(connectionId)) !== stored) {
          return accessToken(connectionId, refused, true);
        }
        return withdrawn(connectionId, error);
      }
      logger.error({ err: error, connectionId }, 'A Stripe sign-in could not be refreshed');
      if (error.kind === 'rate_limited' || error.kind === 'unreachable') throw appErrorFor(error);
      // The customer's access is fine; it is AdNest's own key that Stripe did not accept.
      throw failed(
        'The Stripe connection is not set up correctly on AdNest’s side. Contact AdNest; you do not need to connect again.',
      );
    }
    const sealed = seal(fresh);
    for (let attempt = 1; ; attempt += 1) {
      try {
        await repos.connections.setCredentials(connectionId, sealed);
        return fresh.accessToken;
      } catch (error) {
        if (attempt >= SAVE_ATTEMPTS) throw error;
      }
    }
  }

  /** One request to Stripe. A refused token is replaced and the request sent once more. */
  async function read<T>(
    connectionId: string,
    request: (accessToken: string) => Promise<T>,
  ): Promise<T> {
    let refused: string | null = null;
    for (;;) {
      const token: string = await accessToken(connectionId, refused);
      try {
        return await request(token);
      } catch (error) {
        if (!(error instanceof StripeError)) throw error;
        if (error.kind === 'unauthorized' && refused === null) {
          refused = token;
          continue;
        }
        if (error.kind === 'unauthorized' || error.kind === 'withdrawn') {
          return withdrawn(connectionId, error);
        }
        logger.warn({ err: error, connectionId }, 'Stripe refused a request');
        throw appErrorFor(error);
      }
    }
  }

  /** A list's rows, up to `maxPages`; `complete` is false when there was more. */
  async function readAll<T>(
    connectionId: string,
    maxPages: number,
    readPage: (accessToken: string, cursor: string | null) => Promise<StripePage<T>>,
  ): Promise<{ rows: T[]; complete: boolean }> {
    const rows: T[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < maxPages; page += 1) {
      const result: StripePage<T> = await read(connectionId, (token) => readPage(token, cursor));
      rows.push(...result.rows);
      cursor = result.nextCursor;
      if (!cursor) return { rows, complete: true };
    }
    return { rows, complete: false };
  }

  /** Copies one account. The caller has already decided this may happen. */
  async function syncConnection(connection: Connection): Promise<StripeSync> {
    const { client } = configured();
    const { id, organization_id: organizationId } = connection;
    const startedAt = now();
    const syncedAt = iso(startedAt);
    const problems: string[] = [];

    const latest = await repos.stripe.latestTransactionAt(organizationId);
    const end = Math.floor(startedAt / 1000);
    let from = latest
      ? Math.floor(Date.parse(latest) / 1000) - OVERLAP_DAYS * DAY
      : end - FIRST_IMPORT_DAYS * DAY;

    /** Which subscription a payment paid for, by payment id; null once reading them failed. */
    let links: Map<string, string> | null = new Map();
    const readLinks = async (linksFrom: number, linksTo: number) => {
      if (!links) return;
      try {
        // shortcut: the newest 10,000 paid invoices of the period; older payments in it are
        // not marked as subscription payments. Read in slices when an account reaches that.
        const { rows } = await readAll(id, MAX_LIST_PAGES, (token, cursor) =>
          client.invoicePayments({ accessToken: token, cursor, from: linksFrom, to: linksTo }),
        );
        for (const row of rows) {
          for (const paymentId of row.paymentIds) links.set(paymentId, row.subscriptionId);
        }
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        links = null;
        problems.push(`which payments were for subscriptions was not (${error.message})`);
      }
    };
    await readLinks(from - INVOICE_DAYS * DAY, from);

    let count = 0;
    let more = false;
    let size = SLICE_SECONDS;
    // Oldest slice first, each written only once it is read in full: a sync cut off part-way
    // goes on from the newest stored transaction with nothing missing before it.
    while (from < end) {
      const to = Math.min(from + size, end);
      const { rows, complete } = await readAll(
        id,
        to - from > MIN_SLICE_SECONDS ? MAX_SLICE_PAGES : Infinity,
        (token, cursor) => client.balanceTransactions({ accessToken: token, cursor, from, to }),
      );
      if (!complete) {
        size = Math.max(Math.floor((to - from) / 2), MIN_SLICE_SECONDS);
        continue;
      }
      await readLinks(from, to);
      // One row per id: the database refuses the same key twice in one write.
      const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
      await repos.stripe.upsertTransactions(
        connection,
        unique
          .sort((a, b) => a.created - b.created)
          .map((row) => ({
            transaction_id: row.id,
            category: row.category,
            currency: row.currency,
            amount_minor: row.amountMinor,
            fee_minor: row.feeMinor,
            ...(links
              ? {
                  subscription_id:
                    row.paymentIds.map((paymentId) => links?.get(paymentId)).find(Boolean) ?? null,
                }
              : {}),
            customer_id: row.customerId,
            occurred_at: iso(row.created * 1000),
          })),
        syncedAt,
      );
      count += unique.length;
      from = to;
      if (from < end && now() - startedAt > SYNC_BUDGET_MS) {
        more = true;
        break;
      }
    }
    // Before the subscriptions: if reading those finds the access withdrawn, the connection
    // must stay marked as needing to be connected again.
    await repos.connections.markSynced(id, syncedAt);

    try {
      const { rows, complete } = await readAll(id, MAX_LIST_PAGES, (token, cursor) =>
        client.subscriptions({ accessToken: token, cursor }),
      );
      await repos.stripe.upsertSubscriptions(
        connection,
        [...new Map(rows.map((row) => [row.id, row])).values()].map((row) => ({
          subscription_id: row.id,
          status: row.status,
          started_at: iso(row.started * 1000),
        })),
        syncedAt,
      );
      // Only a sync that saw every subscription may conclude that one is gone.
      if (complete) await repos.stripe.deleteStaleSubscriptions(organizationId, syncedAt);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      problems.push(`the subscriptions were not (${error.message})`);
    }

    const partial = [
      ...(problems.length > 0
        ? [`The payments were updated, but ${problems.join(', and ')}.`]
        : []),
      ...(more ? ['Stripe has more payments to copy; the rest follows on the next sync.'] : []),
    ];
    return { transactions: count, partialError: partial.length > 0 ? partial.join(' ') : null };
  }

  /** One sync, recorded in the sync history, and never two of the same connection at once. */
  async function recordedSync(connection: Connection, automatic: boolean): Promise<StripeSync> {
    if (syncing.has(connection.id)) throw alreadyRunning();
    syncing.add(connection.id);
    try {
      // The other process's syncs (the API and the worker can be two).
      const [last] = await repos.syncRuns.latestByConnections([connection.id]);
      const ago = last ? now() - Date.parse(last.started_at) : Infinity;
      if (last?.status === 'running' && ago < RUNNING_FOR_MS) throw alreadyRunning();
      if (!automatic && ago < BUTTON_WAIT_MS) {
        throw rateLimited('Stripe was synced less than a minute ago. Try again in a minute.');
      }
      return await withSyncRun(
        { syncRuns: repos.syncRuns, logger, now },
        {
          organization_id: connection.organization_id,
          connection_id: connection.id,
          provider: PROVIDER,
          automatic,
        },
        stripeSyncErrorMessage,
        async () => {
          const result = await syncConnection(connection);
          return {
            result,
            records: result.transactions,
            partialError: result.partialError,
          };
        },
      );
    } finally {
      syncing.delete(connection.id);
    }
  }

  return {
    /** Stripe's page for this owner. `state` is encrypted and expires. */
    start(actor: AuthUser): { url: string } {
      const organizationId = requireOrgOwner(actor);
      const { client, box, redirectUri } = configured();
      const state: State = {
        provider: PROVIDER,
        organizationId,
        userId: actor.id,
        expiresAt: now() + STATE_LIFETIME_MS,
      };
      return {
        url: client.authorizeUrl({ redirectUri, state: box.encrypt(JSON.stringify(state)) }),
      };
    },

    /**
     * Finishes what Stripe's redirect brought back. The redirect itself is a plain browser
     * navigation with no sign-in, so the public callback only passes it on (see
     * connectTicket.ts); this runs for the signed-in person, who must be the one the
     * encrypted state names. Never throws: the result is an outcome for the page.
     */
    async complete(
      query: { code?: string; state?: string; error?: string },
      actor: AuthUser,
    ): Promise<StripeConnectOutcome> {
      if (!deps) return 'failed';
      const state = query.state ? readState(query.state) : null;
      if (!state) return 'failed';
      // Only the person who started the connection, signed in, can finish it: Stripe's
      // redirect proves nothing about whose browser it arrived in.
      if (actor.id !== state.userId) {
        logger.warn('A connection was not finished: somebody else started it');
        return 'failed';
      }
      if (query.error || !query.code) return 'denied';

      try {
        // They may have been removed, demoted or disabled while at Stripe.
        const profile = await repos.profiles.findById(state.userId);
        if (
          !profile ||
          profile.role !== 'customer' ||
          profile.disabled_at ||
          profile.organization_id !== state.organizationId ||
          profile.org_role !== 'owner'
        ) {
          return 'failed';
        }

        const grant = await deps.client.exchangeCode(query.code);
        if (grant.livemode !== deps.client.livemode) {
          logger.warn(
            { livemode: grant.livemode },
            'A Stripe account was not connected: it is not in the mode of STRIPE_SECRET_KEY',
          );
          return 'failed';
        }
        // Always a new connection: the copied data goes with the old one, so two accounts'
        // (or test and live) figures never mix, and a sync still running for the old one can
        // no longer write.
        const earlier = await repos.connections.findByProvider(state.organizationId, PROVIDER);
        if (earlier) await repos.connections.delete(earlier.id);
        const connection = await repos.connections.upsert(state.organizationId, {
          provider: PROVIDER,
          status: 'connected',
          external_account_id: grant.accountId,
          account_name: null,
          login_account_id: null,
          pending_account_ids: [],
          account_options: [],
          credentials_encrypted: seal(grant),
          connected_by: profile.id,
        });
        await repos.auditLog.insert({
          organization_id: state.organizationId,
          actor_id: profile.id,
          action: 'connection.connected',
          target_type: 'connection',
          target_id: connection.id,
          metadata: { provider: PROVIDER, ...(earlier ? { replaced: true } : {}) },
        });
        return 'connected';
      } catch (error) {
        logger.warn({ err: error }, 'Connecting Stripe failed');
        return 'failed';
      }
    },

    /** Copies the account's ledger now. `count` is how many transactions were read. */
    async sync(actor: AuthUser): Promise<{ count: number }> {
      const organizationId = requireOrgOwner(actor);
      configured();
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) throw notConnected();
      if (connection.status !== 'connected') throw reconnect();
      const { transactions } = await recordedSync(connection, false);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.synced',
        target_type: 'connection',
        target_id: connection.id,
        metadata: { provider: PROVIDER, transactions },
      });
      return { count: transactions };
    },

    /**
     * The worker's sync of one organization's account, recorded in the sync history and the
     * log, not the audit log. Returns null when there is nothing to sync: no connection, or
     * one that needs connecting again. Throws when the sync fails, so the job can retry.
     */
    async syncAutomatically(organizationId: string): Promise<StripeSync | null> {
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection || connection.status !== 'connected') return null;
      return recordedSync(connection, true);
    },

    /** The stored figures of the last `days` UTC days, today included, for any member. */
    async revenue(actor: AuthUser, { days }: StripeRevenueQuery): Promise<StripeRevenueResponse> {
      const organizationId = requireOrganizationId(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) throw notConnected();
      const tomorrow = Date.parse(iso(now()).slice(0, 10)) + DAY * 1000;
      const from = iso(tomorrow - days * DAY * 1000);
      const [rows, activeSubscriptions, spend] = await Promise.all([
        repos.stripe.revenue(organizationId, from, iso(tomorrow)),
        repos.stripe.countActiveSubscriptions(organizationId),
        adSpendSince(repos, organizationId, from),
      ]);
      return stripeRevenue({
        rows,
        from: from.slice(0, 10),
        days,
        spend,
        activeSubscriptions,
        lastSyncedAt: connection.last_synced_at,
      });
    },

    /**
     * Unlinks Stripe: deletes the stored tokens and, with the connection, everything copied.
     * The app is uninstalled at Stripe too when AdNest knows its id, unless another
     * organization uses the same Stripe account.
     */
    async disconnect(actor: AuthUser): Promise<void> {
      const organizationId = requireOrgOwner(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) throw notConnected();
      const account = connection.external_account_id;
      if (deps && account) {
        try {
          const sharing = await repos.connections.listByExternalAccount(PROVIDER, account);
          if (sharing.every((other) => other.id === connection.id)) {
            await deps.client.uninstall(account);
          }
        } catch (error) {
          // Our copy is deleted either way; the app can also be removed in Stripe.
          logger.warn({ err: error }, 'Could not uninstall the Stripe app while disconnecting');
        }
      }
      await repos.connections.delete(connection.id);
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

export type StripeService = ReturnType<typeof createStripeService>;
