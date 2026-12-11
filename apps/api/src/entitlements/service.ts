import {
  AD_SPEND_LIMIT_CURRENCY,
  CAPABILITIES,
  USAGE_FEATURES,
  type Capability,
  type EntitlementOverride,
  type Entitlements,
  type LimitKey,
  type PlanId,
  type Subscription,
  type UsageFeature,
} from '@adnest/shared';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';
import { adSpendSince, overPlan } from '../billing/adSpend';
import { currentUser } from '../controllers/currentUser';
import { limitReached, notEntitled } from '../lib/errors';
import { requireOrganizationId } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import {
  CAPABILITY_NAMES,
  DEFAULT_PLAN,
  FEATURE_LIMITS,
  LIMIT_FEATURES,
  LIMIT_NAMES,
  RESOURCE_LIMITS,
  USAGE_LIMITS,
  type UsageLimit,
} from './plans';
import { resolveEntitlements, withinLimit, type ResolvedEntitlements } from './resolve';
import { operatingMode } from './catalog';

/** Past this many organizations the cache starts again from empty. */
const MAX_ENTRIES = 5000;
/**
 * How long a reservation holds its place if the request never finishes (a crash): longer
 * than any AI call (a local model can take minutes), short enough not to block for long.
 */
export const RESERVATION_TTL_MS = 15 * 60 * 1000;

type Rows = { subscription: Subscription | null; overrides: EntitlementOverride[] };

/** The limits that are counted. `maxMonthlyAdSpend` is reported, never enforced. */
type MeteredLimit = Exclude<LimitKey, 'maxMonthlyAdSpend'>;

export type EntitlementService = ReturnType<typeof createEntitlementService>;

/**
 * The one entitlement check. Every feature a plan controls asks here, by capability, by
 * limit or by metered feature, for the caller's own organization (from their profile,
 * never from the request).
 *
 * Caching: the subscription row and overrides are remembered per organization for `ttlMs`
 * (5 s on the server, like the profile cache), and dropped at once when an admin
 * changes them through this process. A change made elsewhere (the database directly, a
 * second API instance) applies within `ttlMs`. Dates are judged on every call, so a
 * scheduled downgrade or an override's end applies on time even from the cache. Usage is
 * never cached.
 */
export function createEntitlementService(
  repos: Pick<
    Repositories,
    | 'subscriptions'
    | 'aiRuns'
    | 'profiles'
    | 'connections'
    | 'metricsDaily'
    | 'campaigns'
    | 'usage'
    | 'limitEvents'
  >,
  {
    ttlMs = 0,
    now = Date.now,
    fallbackPlan = DEFAULT_PLAN,
    logger,
  }: {
    ttlMs?: number;
    now?: () => number;
    fallbackPlan?: PlanId;
    logger?: Pick<Logger, 'error' | 'info'>;
  } = {},
) {
  const cache = new Map<string, { rows: Promise<Rows>; expires: number }>();

  function load(organizationId: string): Promise<Rows> {
    const cached = cache.get(organizationId);
    if (ttlMs > 0 && cached && cached.expires > now()) return cached.rows;
    const rows = Promise.all([
      repos.subscriptions.findByOrganization(organizationId),
      repos.subscriptions.listOverrides(organizationId),
    ]).then(([subscription, overrides]) => ({ subscription, overrides }));
    if (ttlMs > 0) {
      if (cache.size >= MAX_ENTRIES) cache.clear();
      const entry = { rows, expires: now() + ttlMs };
      cache.set(organizationId, entry);
      // A failed read is never remembered.
      rows.catch(() => {
        if (cache.get(organizationId) === entry) cache.delete(organizationId);
      });
    }
    return rows;
  }

  async function forOrganization(organizationId: string): Promise<ResolvedEntitlements> {
    const { subscription, overrides } = await load(organizationId);
    return resolveEntitlements(subscription, overrides, now(), fallbackPlan);
  }

  /** Units counted this period toward a usage limit. */
  function usageFor(counted: Partial<Record<UsageFeature, number>>, key: UsageLimit): number {
    const features = LIMIT_FEATURES[key] ?? USAGE_FEATURES;
    return features.reduce((sum, feature) => sum + (counted[feature] ?? 0), 0);
  }

  /** How much of a counted limit the organization has used (this period, for usage). */
  async function measure(
    organizationId: string,
    key: MeteredLimit,
    entitlements: ResolvedEntitlements,
  ): Promise<number> {
    switch (key) {
      case 'maxAIUsage':
      case 'maxCreativeGenerations':
      case 'maxLandingPageBuilds':
        return usageFor(
          await repos.usage.countedSince(organizationId, entitlements.usagePeriod.start),
          key,
        );
      case 'maxTeamMembers':
        return repos.profiles.countByOrganization(organizationId);
      case 'maxGoogleAdsAccounts':
      case 'maxShopifyStores': {
        const provider = key === 'maxGoogleAdsAccounts' ? 'google_ads' : 'shopify';
        const connections = await repos.connections.listByOrganization(organizationId);
        return connections.filter((c) => c.provider === provider).length;
      }
    }
  }

  function refuseCapability(entitlements: ResolvedEntitlements, capability: Capability): never {
    const what = CAPABILITY_NAMES[capability];
    if (!entitlements.active) {
      throw notEntitled(
        `Your organization's access is paused, so ${what} is not available. Contact support to restore it.`,
      );
    }
    // Customers are not shown plans: the refusal names the feature, never a plan.
    throw notEntitled(`Your organization does not have access to ${what}.`);
  }

  /** An attempt over a limit, for admins. Never fails the request it describes. */
  function noteRefusal(
    organizationId: string,
    key: LimitKey,
    used: number,
    limit: number,
    entitlements: ResolvedEntitlements,
  ) {
    void repos.limitEvents
      .insert({
        organization_id: organizationId,
        kind: 'limit_refused',
        limit_key: key,
        used,
        limit_value: limit,
        period_start: entitlements.usagePeriod.start,
      })
      .catch((error: unknown) =>
        logger?.error({ err: error, organizationId }, 'Could not record a refused attempt'),
      );
  }

  function refuseLimit(
    entitlements: ResolvedEntitlements,
    key: LimitKey,
    used: number,
    limit: number,
  ): never {
    if (!entitlements.active) {
      throw limitReached("Your organization's access is paused. Contact support to restore it.");
    }
    throw limitReached(
      `Your organization can use ${limit} ${LIMIT_NAMES[key]}, and ${used} ${used === 1 ? 'is' : 'are'} used.`,
    );
  }

  const service = {
    forOrganization,

    /** Whether the user's organization may use this capability now. Never throws for a plan. */
    async canUse(user: AuthUser, capability: Capability): Promise<boolean> {
      if (user.role === 'admin' || !user.organizationId) return false;
      return (await forOrganization(user.organizationId)).capabilities.has(capability);
    },

    /** Refuses (403 `not_entitled`) unless the user's organization has every capability. */
    async requireCapabilities(user: AuthUser, capabilities: readonly Capability[]): Promise<void> {
      const organizationId = requireOrganizationId(user);
      const entitlements = await forOrganization(organizationId);
      for (const capability of capabilities) {
        if (!entitlements.capabilities.has(capability)) refuseCapability(entitlements, capability);
      }
    },

    /**
     * Refuses (403 `limit_reached`) when one more would go past the organization's limit.
     * For things an organization has (accounts, stores, team members), checked when one is
     * added; nothing already there is ever removed. A Google Ads account or store already
     * connected may always be reconnected.
     */
    async requireWithinLimit(user: AuthUser, key: MeteredLimit): Promise<void> {
      const organizationId = requireOrganizationId(user);
      const entitlements = await forOrganization(organizationId);
      const limit = entitlements.limits[key];
      if (limit === null) return;
      const used = await measure(organizationId, key, entitlements);
      const reconnecting =
        (key === 'maxGoogleAdsAccounts' || key === 'maxShopifyStores') && used > 0 && limit > 0;
      if (reconnecting || withinLimit(limit, used)) return;
      noteRefusal(organizationId, key, used, limit, entitlements);
      refuseLimit(entitlements, key, used, limit);
    },

    /**
     * Reserves one metered operation for the caller's organization, atomically against
     * every limit the feature uses, so simultaneous requests cannot pass a limit together.
     * The reservation is counted when the request ends with success (the operation
     * delivered its result) and released otherwise: a refused request (validation, a
     * missing campaign), the AI provider failing, or AdNest's checks dropping the whole
     * answer. Those are not charged; the AI run is still recorded with its cost.
     */
    async reserve(
      user: AuthUser,
      feature: UsageFeature,
      units = 1,
    ): Promise<{ settle: (status: 'counted' | 'released') => void }> {
      return service.reserveFor(requireOrganizationId(user), feature, units, user.id);
    },

    /**
     * The same reservation for work done with nobody signed in (Autopilot's writing): the
     * organization comes from its own sync job, never from a request, and no person is
     * recorded as having asked.
     */
    async reserveFor(
      organizationId: string,
      feature: UsageFeature,
      units = 1,
      requestedBy: string | null = null,
    ): Promise<{ settle: (status: 'counted' | 'released') => void }> {
      const entitlements = await forOrganization(organizationId);
      if (!entitlements.active) {
        throw limitReached("Your organization's access is paused. Contact support to restore it.");
      }
      const checks = FEATURE_LIMITS[feature].flatMap((key) => {
        const limit = entitlements.limits[key];
        return limit === null ? [] : [{ key, limit, features: LIMIT_FEATURES[key] }];
      });
      const reservation = await repos.usage.reserve({
        organization_id: organizationId,
        feature,
        units,
        period_start: entitlements.usagePeriod.start,
        checks,
        requested_by: requestedBy,
        expires_at: new Date(now() + RESERVATION_TTL_MS).toISOString(),
      });
      if ('refused' in reservation) {
        noteRefusal(
          organizationId,
          reservation.refused,
          reservation.used,
          reservation.limit,
          entitlements,
        );
        refuseLimit(entitlements, reservation.refused, reservation.used, reservation.limit);
      }
      let settled = false;
      return {
        settle(status) {
          if (settled) return;
          settled = true;
          // The reservation expires on its own if this write fails.
          void repos.usage
            .settle(reservation.id, status)
            .catch((error: unknown) =>
              logger?.error({ err: error, organizationId }, 'Could not settle a usage reservation'),
            );
        },
      };
    },

    /** What the organization's members are shown. Never read back as input. */
    async describe(organizationId: string): Promise<Entitlements> {
      const entitlements = await forOrganization(organizationId);
      const periodStart = entitlements.usagePeriod.start;
      const [counted, team, connections, spend] = await Promise.all([
        repos.usage.countedSince(organizationId, periodStart),
        repos.profiles.countByOrganization(organizationId),
        repos.connections.listByOrganization(organizationId),
        adSpendSince(repos, organizationId, periodStart),
      ]);
      const usage: Record<LimitKey, number | null> = {
        maxGoogleAdsAccounts: connections.filter((c) => c.provider === 'google_ads').length,
        maxShopifyStores: connections.filter((c) => c.provider === 'shopify').length,
        maxTeamMembers: team,
        maxAIUsage: 0,
        maxCreativeGenerations: 0,
        maxLandingPageBuilds: 0,
        maxMonthlyAdSpend: spend.micros,
      };
      for (const key of USAGE_LIMITS) usage[key] = usageFor(counted, key);
      const overLimit = RESOURCE_LIMITS.filter((key) => {
        const limit = entitlements.limits[key];
        return limit !== null && (usage[key] ?? 0) > limit;
      });
      return {
        plan: entitlements.plan,
        plan_name: entitlements.planName,
        active: entitlements.active,
        status: entitlements.status,
        source: entitlements.source,
        capabilities: CAPABILITIES.filter((c) => entitlements.capabilities.has(c)),
        limits: { ...entitlements.limits },
        usage_period: entitlements.usagePeriod,
        usage,
        ad_spend_limit_currency: AD_SPEND_LIMIT_CURRENCY,
        scheduled_change: entitlements.scheduledChange
          ? {
              plan: entitlements.scheduledChange.plan,
              effective_at: entitlements.scheduledChange.effectiveAt,
            }
          : null,
        over_limit: [...overLimit],
        ad_spend: {
          ...spend,
          over_plan: overPlan(spend, entitlements.limits.maxMonthlyAdSpend),
        },
        usage_by_feature: Object.fromEntries(
          USAGE_FEATURES.map((feature) => [feature, counted[feature] ?? 0]),
        ) as Record<UsageFeature, number>,
        mode: operatingMode(entitlements.capabilities),
      };
    },

    /** Forget an organization's rows after a change, so it applies to the next request. */
    invalidate(organizationId: string): void {
      cache.delete(organizationId);
    },

    /** Route guard: the caller's organization must have every capability. */
    capability(...capabilities: Capability[]): RequestHandler {
      return async (req, _res, next) => {
        await service.requireCapabilities(currentUser(req), capabilities);
        next();
      };
    },

    /** Route guard: one more must stay within each named limit (things the organization has). */
    quota(...keys: MeteredLimit[]): RequestHandler {
      return async (req, _res, next) => {
        for (const key of keys) await service.requireWithinLimit(currentUser(req), key);
        next();
      };
    },

    /**
     * Route guard for a metered operation: reserves it, then counts it when the response
     * is a success, or releases it on an error response or a dropped connection.
     */
    meter(feature: UsageFeature, units = 1): RequestHandler {
      return async (req, res, next) => {
        const { settle } = await service.reserve(currentUser(req), feature, units);
        res.on('finish', () => settle(res.statusCode < 400 ? 'counted' : 'released'));
        res.on('close', () => settle('released'));
        next();
      };
    },
  };
  return service;
}
