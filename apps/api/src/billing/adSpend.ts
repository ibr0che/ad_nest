import { AD_SPEND_LIMIT_CURRENCY } from '@adnest/shared';
import type { Logger } from 'pino';
import { resolveEntitlements } from '../entitlements/resolve';
import type { Repositories } from '../repositories/types';

export type AdSpend = { micros: number | null; currency: string | null };

/**
 * Google Ads spend since the start of the usage period, from the stored daily figures, in
 * the ad account's currency (one account per organization). Null currency when there is no
 * Google Ads campaign to take it from.
 */
export async function adSpendSince(
  repos: Pick<Repositories, 'metricsDaily' | 'campaigns'>,
  organizationId: string,
  periodStart: string,
): Promise<AdSpend> {
  const [days, campaigns] = await Promise.all([
    repos.metricsDaily.listSince(organizationId, periodStart.slice(0, 10)),
    repos.campaigns.listByOrganization(organizationId, { limit: 100, offset: 0 }),
  ]);
  const currency = campaigns.data.find((c) => c.source === 'google_ads')?.currency ?? null;
  if (!currency) return { micros: days.length > 0 ? null : 0, currency: null };
  return { micros: days.reduce((sum, day) => sum + day.cost_micros, 0), currency };
}

/**
 * Pure: whether spend is over the plan's threshold. False with no threshold; null when it
 * cannot be told (spend unknown, or in another currency than the limit: AdNest does not
 * convert currencies).
 */
export function overPlan(spend: AdSpend, limitMicros: number | null): boolean | null {
  if (limitMicros === null) return false;
  if (spend.micros === null || spend.currency !== AD_SPEND_LIMIT_CURRENCY) {
    return spend.micros === 0 ? false : null;
  }
  return spend.micros > limitMicros;
}

/**
 * After a Google Ads sync: when spend this period crosses the plan's threshold, record it
 * once per period (admins see it; the Overview's attention card tells the customer). It
 * never pauses, changes or limits anything in Google Ads: a software plan must not stop
 * a customer's advertising.
 */
export async function checkAdSpendThreshold(
  repos: Pick<Repositories, 'subscriptions' | 'metricsDaily' | 'campaigns' | 'limitEvents'>,
  organizationId: string,
  logger: Pick<Logger, 'warn'>,
  now: () => number = Date.now,
): Promise<void> {
  try {
    const [subscription, overrides] = await Promise.all([
      repos.subscriptions.findByOrganization(organizationId),
      repos.subscriptions.listOverrides(organizationId),
    ]);
    const entitlements = resolveEntitlements(subscription, overrides, now());
    const limit = entitlements.limits.maxMonthlyAdSpend;
    if (limit === null || !entitlements.active) return;
    const spend = await adSpendSince(repos, organizationId, entitlements.usagePeriod.start);
    if (overPlan(spend, limit) !== true) return;
    const recorded = await repos.limitEvents.insertOnce({
      organization_id: organizationId,
      kind: 'ad_spend_over_plan',
      limit_key: 'maxMonthlyAdSpend',
      used: spend.micros ?? 0,
      limit_value: limit,
      period_start: entitlements.usagePeriod.start,
    });
    if (recorded) {
      logger.warn(
        { organizationId, spendMicros: spend.micros, limitMicros: limit },
        'Ad spend crossed the plan threshold (nothing in Google Ads was changed)',
      );
    }
  } catch (error) {
    logger.warn({ err: error, organizationId }, 'Could not check ad spend against the plan');
  }
}
