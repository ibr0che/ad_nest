import { PLAN_IDS, type BillingStatus, type PlanId } from '@adnest/shared';
import { conflict, badRequest } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import { StripeError, type StripeClient } from '../lib/stripe';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import type { PricePlans } from './stripeWebhooks';

/** Stripe statuses under which a subscription is still paying (or trialing) for a plan. */
const LIVE = new Set(['trialing', 'active', 'past_due']);

export type BillingDeps = {
  stripe: Pick<StripeClient, 'getSubscription' | 'createCheckoutSession' | 'createPortalSession'>;
  pricePlans: PricePlans;
  /** The web app, where Stripe sends the owner back to (Settings). */
  webOrigin: string;
};

/**
 * Starting a subscription (Stripe Checkout) and managing it (Stripe's customer portal).
 * The plan is never trusted from here: the price comes from STRIPE_PRICE_PLANS, and the plan
 * changes only when Stripe's webhook reports the subscription (billing/stripeWebhooks.ts).
 * A page returning with "?billing=success" proves nothing and changes nothing.
 */
export function createBillingService(
  repos: Pick<Repositories, 'stripeCustomers' | 'subscriptions' | 'auditLog'>,
  deps: BillingDeps | null,
) {
  /** The price each plan is bought with: the first listed for it. */
  const priceFor = new Map<PlanId, string>();
  for (const [price, plan] of deps?.pricePlans ?? []) {
    if (!priceFor.has(plan)) priceFor.set(plan, price);
  }
  const settingsUrl = (query: string) =>
    deps ? new URL(`/settings/plan${query}`, deps.webOrigin).toString() : '';

  /** Stripe failing is said plainly (its message, never the key), not as a server error. */
  async function fromStripe<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof StripeError) {
        throw conflict(`${error.message}. Try again in a minute.`);
      }
      throw error;
    }
  }

  function requireBilling(): BillingDeps {
    if (!deps) throw conflict('Online billing is not set up on this server');
    return deps;
  }

  async function hasLiveSubscription(organizationId: string): Promise<boolean> {
    const [link, row] = await Promise.all([
      repos.stripeCustomers.findByOrganization(organizationId),
      repos.subscriptions.findByOrganization(organizationId),
    ]);
    return Boolean(link?.stripe_subscription_id) && LIVE.has(row?.status ?? '');
  }

  return {
    async status(user: AuthUser): Promise<BillingStatus> {
      const organizationId = requireOrganizationId(user);
      if (!deps) return { enabled: false, plans: [], can_manage: false, has_subscription: false };
      const [link, live] = await Promise.all([
        repos.stripeCustomers.findByOrganization(organizationId),
        hasLiveSubscription(organizationId),
      ]);
      return {
        enabled: true,
        plans: PLAN_IDS.filter((plan) => priceFor.has(plan)),
        can_manage: link !== null,
        has_subscription: live,
      };
    },

    /**
     * A Checkout page for the plan, for an organization without a live subscription (a
     * change of plan goes through the portal, so nobody pays twice). Owners only. Audited.
     */
    async checkout(user: AuthUser, plan: PlanId, returnTo?: string): Promise<{ url: string }> {
      const organizationId = requireOrgOwner(user);
      const billing = requireBilling();
      const priceId = priceFor.get(plan);
      if (!priceId) throw badRequest('This plan cannot be bought online. Contact us for it.');

      const link = await repos.stripeCustomers.findByOrganization(organizationId);
      if (link?.stripe_subscription_id) {
        // Asked of Stripe itself, not only AdNest's copy, before a second subscription.
        const subscriptionId = link.stripe_subscription_id;
        const current = await fromStripe(() => billing.stripe.getSubscription(subscriptionId));
        if (current && LIVE.has(current.status)) {
          throw conflict(
            'You already have a subscription. Change your plan with "Manage billing".',
          );
        }
      }
      const session = await fromStripe(() =>
        billing.stripe.createCheckoutSession({
          priceId,
          organizationId,
          customerId: link?.stripe_customer_id ?? null,
          email: link ? null : user.email || null,
          // Back to where the owner started (a page of the app only), else Settings.
          successUrl: returnTo
            ? new URL(
                `${returnTo}${returnTo.includes('?') ? '&' : '?'}billing=success`,
                billing.webOrigin,
              ).toString()
            : settingsUrl('?billing=success'),
          cancelUrl: settingsUrl('?billing=canceled'),
        }),
      );
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: user.id,
        action: 'billing.checkout_started',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { plan },
      });
      return { url: session.url };
    },

    /** Stripe's customer portal for the organization's Stripe customer. Owners only. */
    async portal(user: AuthUser): Promise<{ url: string }> {
      const organizationId = requireOrgOwner(user);
      const billing = requireBilling();
      const link = await repos.stripeCustomers.findByOrganization(organizationId);
      if (!link) throw conflict('There is no billing account yet. Choose a plan first.');
      const session = await fromStripe(() =>
        billing.stripe.createPortalSession({
          customerId: link.stripe_customer_id,
          returnUrl: settingsUrl(''),
        }),
      );
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: user.id,
        action: 'billing.portal_opened',
        target_type: 'organization',
        target_id: organizationId,
        metadata: {},
      });
      return session;
    },
  };
}

export type BillingService = ReturnType<typeof createBillingService>;
