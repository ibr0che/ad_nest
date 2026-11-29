import {
  CAPABILITIES,
  LIMIT_KEYS,
  type Capability,
  type EntitlementOverride,
  type Limits,
  type PlanId,
  type Subscription,
  type SubscriptionStatus,
} from '@adnest/shared';
import { DEFAULT_PLAN, PLANS } from './plans';

/** What one organization may do at one moment. Pure data, worked out by `resolveEntitlements`. */
export type ResolvedEntitlements = {
  plan: PlanId;
  planName: string;
  /** False when suspended, or cancelled and past the period's end: no plan applies. */
  active: boolean;
  status: SubscriptionStatus | null;
  source: 'subscription' | 'default';
  capabilities: ReadonlySet<Capability>;
  limits: Readonly<Limits>;
  usagePeriod: { start: string; end: string };
  scheduledChange: { plan: PlanId; effectiveAt: string } | null;
};

const NO_LIMITS: Limits = Object.fromEntries(LIMIT_KEYS.map((key) => [key, 0])) as Limits;

const time = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};

/** Whether `[start, end)` contains `now`. A bad start date never counts as started. */
function inEffect(start: string, end: string | null, now: number): boolean {
  const from = time(start);
  if (from === null || from > now) return false;
  const to = time(end);
  return to === null || now < to;
}

function calendarMonth(now: number): { start: string; end: string } {
  const date = new Date(now);
  const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

/**
 * Works out an organization's entitlements from its subscription row (null: none yet) and
 * its admin overrides. Nothing else is consulted; in particular nothing from the request.
 *
 * - No row: the default plan.
 * - A scheduled change (upgrade or downgrade) takes over from its date.
 * - `trialing`, `active`, `past_due`: the plan applies. `canceled`: until the period ends.
 *   `suspended`: nothing applies, overrides included.
 * - Overrides in effect apply on top. A revoke beats a grant of the same capability; of two
 *   limits for the same key the newest wins.
 */
export function resolveEntitlements(
  subscription: Subscription | null,
  overrides: readonly EntitlementOverride[],
  now: number,
  fallbackPlan: PlanId = DEFAULT_PLAN,
): ResolvedEntitlements {
  let plan: PlanId = fallbackPlan;
  let active = true;
  let scheduledChange: ResolvedEntitlements['scheduledChange'] = null;
  let usagePeriod = calendarMonth(now);

  if (subscription) {
    plan = subscription.plan_id;
    const changeAt = time(subscription.scheduled_change_at);
    if (subscription.scheduled_plan_id && changeAt !== null) {
      if (changeAt <= now) plan = subscription.scheduled_plan_id;
      else {
        scheduledChange = {
          plan: subscription.scheduled_plan_id,
          effectiveAt: subscription.scheduled_change_at!,
        };
      }
    }
    const periodEnd = time(subscription.current_period_end);
    switch (subscription.status) {
      case 'trialing':
      case 'active':
      case 'past_due':
        active = true;
        break;
      case 'canceled':
        active = periodEnd !== null && now < periodEnd;
        break;
      case 'suspended':
        active = false;
        break;
    }
    if (
      subscription.current_period_end &&
      inEffect(subscription.current_period_start, subscription.current_period_end, now)
    ) {
      usagePeriod = {
        start: subscription.current_period_start,
        end: subscription.current_period_end,
      };
    }
  }

  const definition = PLANS[plan];
  const capabilities = new Set<Capability>(active ? definition.capabilities : []);
  const limits: Limits = { ...(active ? definition.limits : NO_LIMITS) };

  if (subscription?.status !== 'suspended') {
    const current = overrides
      .filter((override) => inEffect(override.starts_at, override.ends_at, now))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    for (const override of current) {
      if (override.kind === 'grant_capability' && override.capability) {
        capabilities.add(override.capability);
      }
      if (override.kind === 'set_limit' && override.limit_key) {
        limits[override.limit_key] = override.limit_value;
      }
    }
    for (const override of current) {
      if (override.kind === 'revoke_capability' && override.capability) {
        capabilities.delete(override.capability);
      }
    }
  }

  // Only known names, in a fixed order, whatever the stored rows say.
  const known = new Set<Capability>(CAPABILITIES.filter((c) => capabilities.has(c)));

  return {
    plan,
    planName: definition.name,
    active,
    status: subscription?.status ?? null,
    source: subscription ? 'subscription' : 'default',
    capabilities: known,
    limits,
    usagePeriod,
    scheduledChange,
  };
}

/** Whether `used` more of something stays within `limit` (null: no limit). */
export function withinLimit(limit: number | null, used: number, adding = 1): boolean {
  return limit === null || used + adding <= limit;
}
