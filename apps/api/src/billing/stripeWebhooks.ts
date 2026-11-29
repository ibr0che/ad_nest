import type { PlanId, SubscriptionStatus } from '@adnest/shared';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';
import type { StripeClient, StripeSubscription } from '../lib/stripe';
import type { Repositories, StripeCustomerLink, SubscriptionWrite } from '../repositories/types';
import { recordPlanChange } from './planChanges';

export type StripeWebhookRepos = Pick<
  Repositories,
  'organizations' | 'subscriptions' | 'stripeCustomers' | 'billingEvents' | 'subscriptionChanges'
>;

/** Stripe price id → AdNest plan, from STRIPE_PRICE_PLANS. */
export type PricePlans = ReadonlyMap<string, PlanId>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUSTOMER_ID = /^cus_[A-Za-z0-9]{1,250}$/;
const SUBSCRIPTION_ID = /^sub_[A-Za-z0-9]{1,250}$/;

/** The subscription events that make AdNest read the subscription again. */
const SUBSCRIPTION_EVENTS = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
]);

/** Stripe statuses under which the customer is paying (or trialing) for the plan. */
const LIVE = new Set(['trialing', 'active', 'past_due']);

export type PlanDecision =
  { write: true; row: SubscriptionWrite } | { write: false; reason: string };

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

/**
 * Pure: what a Stripe subscription means for the organization's plan.
 *
 * - The plan comes from the first item whose price is in STRIPE_PRICE_PLANS; none → ignored.
 * - trialing, active, past_due → the same status. Active but set to cancel (at the period's
 *   end or on a date) → `canceled` until then, so the plan stays until it ends.
 * - canceled, incomplete_expired → `canceled`, ended (nothing applies).
 * - unpaid, paused → `suspended` (Stripe: revoke access when unpaid).
 * - incomplete (the first payment is still due) → ignored: the organization keeps what it
 *   has until the subscription becomes active.
 *
 * The period is the plan item's billing period. A scheduled change set by an admin is
 * cleared: Stripe now decides the plan.
 */
export function decidePlan(
  subscription: StripeSubscription,
  pricePlans: PricePlans,
  nowSeconds: number,
): PlanDecision {
  const item = subscription.items.find((i) => pricePlans.has(i.price_id));
  if (!item) return { write: false, reason: 'no price on the subscription is mapped to a plan' };
  const plan = pricePlans.get(item.price_id)!;

  let status: SubscriptionStatus;
  let end: number | null = item.current_period_end;
  switch (subscription.status) {
    case 'trialing':
    case 'past_due':
      status = subscription.status;
      break;
    case 'active':
      if (subscription.cancel_at_period_end || subscription.cancel_at !== null) {
        status = 'canceled';
        end = subscription.cancel_at ?? item.current_period_end;
      } else {
        status = 'active';
      }
      break;
    case 'canceled':
    case 'incomplete_expired':
      status = 'canceled';
      end = Math.min(subscription.ended_at ?? nowSeconds, nowSeconds);
      break;
    case 'unpaid':
    case 'paused':
      status = 'suspended';
      break;
    case 'incomplete':
      return { write: false, reason: 'the first payment is still due' };
    default:
      return { write: false, reason: `status ${subscription.status} is not known to AdNest` };
  }

  // The table requires the end to come after the start.
  let start = item.current_period_start ?? nowSeconds;
  if (end !== null && end <= start) start = end - 1;
  return {
    write: true,
    row: {
      plan_id: plan,
      status,
      current_period_start: iso(start),
      current_period_end: end === null ? null : iso(end),
      scheduled_plan_id: null,
      scheduled_change_at: null,
      updated_by: null,
    },
  };
}

/** `applied`: the plan was written; otherwise the event was ignored (and says why). */
type Outcome = { organizationId: string | null; outcome: string; applied?: boolean };

const EVENT_ID = /^evt_[A-Za-z0-9]{1,250}$/;
/** A delivery still "processing" after this long stopped (a crash) and may be taken again. */
export const STALE_PROCESSING_MS = 5 * 60 * 1000;

/**
 * POST /api/v1/webhooks/stripe: Stripe's subscription webhooks, public and trusted only
 * through the `Stripe-Signature` header. Mounted before the JSON parser and the rate
 * limiter, like Shopify's.
 *
 * Stripe does not deliver events in order and may deliver one twice (docs.stripe.com,
 * checked 2026-11-28), so an event is only a signal: AdNest reads the subscription as it
 * is now from Stripe and writes the plan from that. Repeating it changes nothing.
 *
 * Which organization: the `stripe_customers` link. It is made by `checkout.session.completed`
 * (subscription mode) whose `client_reference_id` is the organization's id, or, for a
 * customer not linked yet, by the subscription's `metadata.organization_id`. A customer
 * linked to one organization is never moved to another. An organization has one
 * controlling subscription; another is taken only when it is live and the first is not.
 *
 * Every event is recorded by its id in `billing_events` (processed, ignored or failed, with
 * the organization and the outcome): a repeated delivery of a handled event is answered 200
 * and does nothing; one that arrives while the first is still being handled is answered 409
 * (Stripe retries); a failed one is taken again on the next delivery.
 *
 * Answers 400 to a bad signature or body, 200 once handled (also when the event is ignored,
 * which is logged), and 500 when AdNest or Stripe failed, so Stripe retries (up to 3 days).
 * The body is never logged, nor any secret. Plan changes are recorded in
 * `subscription_changes`; not audited: no person acted (like the other webhooks).
 */
export function createStripeWebhookHandler(
  repos: StripeWebhookRepos,
  {
    stripe,
    pricePlans,
    onPlanChanged,
    logger,
    now = Date.now,
  }: {
    stripe: Pick<StripeClient, 'verifyWebhook' | 'getSubscription'>;
    pricePlans: PricePlans;
    /** Called after the plan is written, so the entitlement cache forgets it. */
    onPlanChanged: (organizationId: string) => void;
    logger: Pick<Logger, 'info' | 'warn' | 'error'>;
    now?: () => number;
  },
): RequestHandler {
  const nowSeconds = () => Math.floor(now() / 1000);

  /** Links a customer to an organization, unless that would move it from another one. */
  async function link(
    organizationId: unknown,
    customerId: unknown,
  ): Promise<StripeCustomerLink | string> {
    if (typeof organizationId !== 'string' || !UUID.test(organizationId)) {
      return 'no organization id';
    }
    if (typeof customerId !== 'string' || !CUSTOMER_ID.test(customerId)) return 'no customer id';
    if (!(await repos.organizations.findById(organizationId))) return 'no such organization';
    const existing = await repos.stripeCustomers.findByCustomer(customerId);
    if (existing) {
      return existing.organization_id === organizationId
        ? existing
        : 'refused: the customer pays for another organization';
    }
    const previous = await repos.stripeCustomers.findByOrganization(organizationId);
    if (previous) {
      logger.warn(
        { organizationId },
        'An organization was linked to a new Stripe customer; the old link was replaced',
      );
    }
    const created = {
      organization_id: organizationId,
      stripe_customer_id: customerId,
      stripe_subscription_id: null,
    };
    await repos.stripeCustomers.save(created);
    return created;
  }

  async function syncSubscription(subscriptionId: string, eventId: string): Promise<Outcome> {
    const subscription = await stripe.getSubscription(subscriptionId);
    if (!subscription) return { organizationId: null, outcome: 'Stripe has no such subscription' };

    let linked = await repos.stripeCustomers.findByCustomer(subscription.customer);
    if (!linked) {
      // Read from Stripe's API just now, so it was set in AdNest's own Stripe account.
      const result = await link(subscription.metadata.organization_id, subscription.customer);
      if (typeof result === 'string') {
        return { organizationId: null, outcome: `customer not linked (${result})` };
      }
      linked = result;
    }
    const organizationId = linked.organization_id;

    const current = linked.stripe_subscription_id;
    if (current && current !== subscription.id) {
      if (!LIVE.has(subscription.status)) {
        return { organizationId, outcome: 'not the subscription that controls the plan' };
      }
      const other = await stripe.getSubscription(current);
      if (other && LIVE.has(other.status)) {
        logger.warn(
          { organizationId },
          'An organization has two live Stripe subscriptions; the first one keeps controlling the plan',
        );
        return { organizationId, outcome: 'a second live subscription was ignored' };
      }
    }

    const decision = decidePlan(subscription, pricePlans, nowSeconds());
    if (!decision.write) return { organizationId, outcome: `ignored: ${decision.reason}` };

    if (current !== subscription.id) {
      await repos.stripeCustomers.save({ ...linked, stripe_subscription_id: subscription.id });
    }
    const before = await repos.subscriptions.findByOrganization(organizationId);
    await repos.subscriptions.upsert(organizationId, decision.row);
    onPlanChanged(organizationId);
    await recordPlanChange(repos, organizationId, before, decision.row, {
      source: 'stripe',
      billingEventId: eventId,
    });
    return {
      organizationId,
      outcome: `plan ${decision.row.plan_id}, ${decision.row.status}`,
      applied: true,
    };
  }

  async function handle(
    type: string,
    object: Record<string, unknown>,
    eventId: string,
  ): Promise<Outcome> {
    if (type === 'checkout.session.completed') {
      if (object.mode !== 'subscription')
        return { organizationId: null, outcome: 'not a subscription' };
      const result = await link(object.client_reference_id, object.customer);
      if (typeof result === 'string') return { organizationId: null, outcome: result };
      const subscriptionId = object.subscription;
      if (typeof subscriptionId !== 'string' || !SUBSCRIPTION_ID.test(subscriptionId)) {
        return { organizationId: result.organization_id, outcome: 'customer linked' };
      }
      return syncSubscription(subscriptionId, eventId);
    }
    if (SUBSCRIPTION_EVENTS.has(type)) {
      const id = object.id;
      if (typeof id !== 'string' || !SUBSCRIPTION_ID.test(id)) {
        return { organizationId: null, outcome: 'no subscription id' };
      }
      return syncSubscription(id, eventId);
    }
    return { organizationId: null, outcome: 'event not used' };
  }

  return async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!stripe.verifyWebhook(raw, req.get('stripe-signature'), nowSeconds())) {
      logger.warn('A Stripe webhook with a bad signature was refused');
      res.status(400).json({ error: { code: 'bad_request', message: 'Invalid signature' } });
      return;
    }
    let event: { id?: unknown; type?: unknown; data?: { object?: unknown } };
    try {
      event = JSON.parse(raw.toString('utf8')) as typeof event;
    } catch {
      res.status(400).json({ error: { code: 'bad_request', message: 'Invalid JSON' } });
      return;
    }
    const type = typeof event?.type === 'string' ? event.type : '';
    const eventId = typeof event?.id === 'string' && EVENT_ID.test(event.id) ? event.id : null;
    const object = event?.data?.object;
    if (!type || !eventId || !object || typeof object !== 'object') {
      res.status(400).json({ error: { code: 'bad_request', message: 'Not a Stripe event' } });
      return;
    }

    let claim;
    try {
      claim = await repos.billingEvents.claim(
        eventId,
        type.slice(0, 100),
        new Date(now() - STALE_PROCESSING_MS).toISOString(),
      );
    } catch (error) {
      logger.error({ err: error, eventId, type }, 'A Stripe webhook could not be recorded');
      res
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Could not handle the webhook' } });
      return;
    }
    if (claim === 'duplicate') {
      logger.info({ eventId, type }, 'Stripe webhook already handled; repeat ignored');
      res.status(200).json({ ok: true, duplicate: true });
      return;
    }
    if (claim === 'in_progress') {
      res.status(409).json({ error: { code: 'conflict', message: 'This event is being handled' } });
      return;
    }

    try {
      const { organizationId, outcome, applied } = await handle(
        type,
        object as Record<string, unknown>,
        eventId,
      );
      await repos.billingEvents.finish(eventId, {
        status: applied ? 'processed' : 'ignored',
        organization_id: organizationId,
        outcome,
        error: null,
      });
      logger.info({ eventId, type, organizationId, outcome }, 'Stripe webhook');
      res.status(200).json({ ok: true });
    } catch (error) {
      logger.error({ err: error, eventId, type }, 'A Stripe webhook could not be handled');
      await repos.billingEvents
        .finish(eventId, {
          status: 'failed',
          organization_id: null,
          outcome: null,
          error: error instanceof Error ? error.message : 'Unknown error',
        })
        .catch(() => undefined);
      res
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Could not handle the webhook' } });
    }
  };
}
