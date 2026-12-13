import type { RequestHandler } from 'express';
import type { Logger } from 'pino';
import { STRIPE_ACCOUNT_ID, type StripeClient } from '../lib/stripe';
import type { Repositories } from '../repositories/types';
import { WEBHOOK_SYNC_DELAY_MS } from './shopifyWebhooks';
import { RUNNING_FOR_MS } from './stripeService';

const PROVIDER = 'stripe';

/** Something a sync copies has changed. */
const SYNC_EVENTS = new Set([
  'payment_intent.succeeded',
  'charge.refunded',
  'charge.updated',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
]);

type StripeEvent = {
  id?: unknown;
  type?: unknown;
  account?: unknown;
  livemode?: unknown;
  created?: unknown;
};

/**
 * POST /api/webhooks/stripe: every event Stripe sends AdNest about connected accounts, public
 * and trusted only through its signature. Mounted before the JSON parser, which would change
 * the body.
 *
 * Nothing is copied from an event: it only brings the account's next sync forward, so one
 * that arrives twice, late or out of order changes nothing. What each type does:
 * - SYNC_EVENTS: every organization connected to the account syncs soon, though not within
 *   RUNNING_FOR_MS of its last sync, so a busy account is not synced all the time.
 * - account.application.deauthorized: the connection needs connecting again, unless it was
 *   made after the event.
 * - anything else (payment_intent.payment_failed: no money moved) is acknowledged.
 *
 * Answers 400 to a bad signature, 200 once handled, and 500 when AdNest itself failed, so
 * Stripe sends the event again. The body is never logged.
 */
export function createStripeWebhookHandler(
  repos: Pick<Repositories, 'connections' | 'jobs' | 'syncRuns'>,
  {
    client,
    logger,
    now = Date.now,
  }: {
    client: Pick<StripeClient, 'verifyWebhook' | 'livemode'>;
    logger: Pick<Logger, 'info' | 'warn' | 'error'>;
    now?: () => number;
  },
): RequestHandler {
  async function handle(event: StripeEvent): Promise<string> {
    // A live endpoint also receives test events, for other accounts' test data.
    if (event.livemode !== client.livemode) return 'other mode';
    const sync = typeof event.type === 'string' && SYNC_EVENTS.has(event.type);
    if (!sync && event.type !== 'account.application.deauthorized') return 'type not used';
    if (typeof event.account !== 'string' || !STRIPE_ACCOUNT_ID.test(event.account)) {
      return 'no account';
    }
    const connections = (
      await repos.connections.listByExternalAccount(PROVIDER, event.account)
    ).filter((connection) => connection.status === 'connected');
    if (connections.length === 0) return 'no connection to this account';

    if (sync) {
      const runs = await repos.syncRuns.latestByConnections(connections.map((c) => c.id));
      for (const connection of connections) {
        const last = runs.find((run) => run.connection_id === connection.id);
        const at = Math.max(
          now() + WEBHOOK_SYNC_DELAY_MS,
          last ? Date.parse(last.started_at) + RUNNING_FOR_MS : 0,
        );
        await repos.jobs.runBy(
          'stripe.sync',
          connection.organization_id,
          new Date(at).toISOString(),
        );
      }
      return 'sync brought forward';
    }

    if (typeof event.created !== 'number') return 'no time';
    const removedAt = event.created * 1000;
    const removed = connections.filter((c) => Date.parse(c.connected_at) <= removedAt);
    for (const connection of removed) await repos.connections.setStatus(connection.id, 'error');
    return removed.length > 0 ? 'connection needs connecting again' : 'connected again since';
  }

  return async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!client.verifyWebhook(raw, req.get('stripe-signature'), now())) {
      logger.warn('A Stripe webhook with a bad signature was refused');
      res.status(400).json({ error: { code: 'validation_error', message: 'Invalid signature' } });
      return;
    }
    let event: StripeEvent = {};
    try {
      event = (JSON.parse(raw.toString('utf8')) as StripeEvent | null) ?? {};
    } catch {
      // Signed but not JSON: no type, so it is acknowledged and nothing is done.
    }
    const { id, type } = event;
    try {
      const outcome = await handle(event);
      logger.info({ event: id, type, outcome }, 'Stripe webhook');
      res.status(200).json({ received: true });
    } catch (error) {
      logger.error({ err: error, event: id, type }, 'A Stripe webhook could not be handled');
      res
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Could not handle the webhook' } });
    }
  };
}
