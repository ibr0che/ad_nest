/**
 * When a campaign's ads may need fresh creative, worked out by code from the stored daily
 * figures: people see the ads as often but click less (click-through rate falling) while
 * what the campaign sells still earns more than the ads cost. The answer is new ad ideas,
 * not less budget, so it is a suggestion to write some, never a change. Pure: no I/O.
 *
 * - CTR fell by at least MIN_CTR_DROP_PCT (relative) and MIN_CTR_DROP_POINTS (absolute) in
 *   the last 7 complete days against the 7 before, on at least MIN_IMPRESSIONS views in
 *   each week (fewer is noise).
 * - Margin from confirmed product links only: `healthy` when the linked products' estimated
 *   contribution after ads adds up to zero or more; when it is below zero there is no
 *   suggestion (AdNest's budget rules deal with that); `unknown` without confirmed links.
 * - Not while the campaign already has ad ideas from the last RECENT_IDEAS_DAYS days.
 */
import type { ProductLink, ProductPerformance } from '@adnest/shared';
import type { DailyMetrics } from '../repositories/types';
import { comparePeriods } from '../metrics/periods';

export const MIN_IMPRESSIONS = 1000;
export const MIN_CTR_DROP_PCT = 20;
/** In percentage points: 3.0% → 2.8% is not worth a suggestion. */
export const MIN_CTR_DROP_POINTS = 0.2;
export const RECENT_IDEAS_DAYS = 14;

export type CreativeSignal = {
  campaign_id: string;
  campaign_name: string;
  /** Clicks per impression, in percent, one decimal. */
  current_ctr_pct: number;
  previous_ctr_pct: number;
  change_pct: number;
  impressions: number;
  margin: 'healthy' | 'unknown';
  period: { from: string; to: string };
};

const pct = (ratio: number) => Math.round(ratio * 1000) / 10;

export function findCreativeSignals(input: {
  /** Google Ads campaigns. */
  campaigns: Array<{ id: string; name: string; status: string }>;
  daily: DailyMetrics[];
  /** yyyy-mm-dd */
  today: string;
  links: Pick<ProductLink, 'campaign_id' | 'product_id' | 'confidence'>[];
  /** The business summary's products with confirmed ad spend. */
  advertised: Pick<ProductPerformance, 'product_id' | 'contribution_after_ads_micros'>[];
  /** Campaigns that already have ad ideas from the last RECENT_IDEAS_DAYS days. */
  recentIdeas: ReadonlySet<string>;
}): CreativeSignal[] {
  const campaigns = new Map(input.campaigns.map((c) => [c.id, c]));
  const afterAds = new Map(
    input.advertised.flatMap((p) =>
      p.product_id ? [[p.product_id, p.contribution_after_ads_micros] as const] : [],
    ),
  );
  const week = comparePeriods(input.daily, input.today, 7);
  const signals: CreativeSignal[] = [];

  for (const entry of week.campaigns) {
    const campaign = campaigns.get(entry.campaign_id);
    if (!campaign || campaign.status !== 'enabled' || input.recentIdeas.has(campaign.id)) continue;
    const { current, previous } = entry;
    if (current.impressions < MIN_IMPRESSIONS || previous.impressions < MIN_IMPRESSIONS) continue;
    if (current.ctr === null || previous.ctr === null || previous.ctr === 0) continue;
    const change = ((current.ctr - previous.ctr) / previous.ctr) * 100;
    const points = (previous.ctr - current.ctr) * 100;
    if (change > -MIN_CTR_DROP_PCT || points < MIN_CTR_DROP_POINTS) continue;

    // What its confirmed products earn after ads; unknown ones do not count either way.
    const known = input.links
      .filter((link) => link.campaign_id === campaign.id && link.confidence === 'confirmed')
      .map((link) => afterAds.get(link.product_id))
      .filter((value): value is number => value !== undefined && value !== null);
    const total = known.reduce((sum, value) => sum + value, 0);
    if (known.length > 0 && total < 0) continue;

    signals.push({
      campaign_id: campaign.id,
      campaign_name: campaign.name,
      current_ctr_pct: pct(current.ctr),
      previous_ctr_pct: pct(previous.ctr),
      change_pct: Math.round(change),
      impressions: current.impressions,
      margin: known.length > 0 ? 'healthy' : 'unknown',
      period: week.current,
    });
  }
  return signals.sort((a, b) => a.change_pct - b.change_pct);
}
