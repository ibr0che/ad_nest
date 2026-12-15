import type { BusinessSummary, Campaign } from '@adnest/shared';
import { CHANGE_LIMITS } from '../policy/changePolicy';
import type {
  StoredCampaignState,
  StoredConversionAction,
  StoredRecommendation,
} from '../repositories/types';

/*
 * Plain checks worked out by code from what Google Ads says about the account: whether
 * conversion tracking is recording, which campaigns are held back by their budget, and what
 * AdNest thinks of each of Google's budget recommendations given the store's own figures.
 * The AI is given the results; it never judges these from raw data. Pure.
 */

/** Days without a recorded conversion after which tracking is called "not recent". */
export const RECENT_CONVERSION_DAYS = 30;
/** A product with this many days of stock or fewer counts as nearly sold out. */
const NEARLY_SOLD_OUT_DAYS = 7;
/** The most recommendations and conversion actions the AI is shown. */
const MAX_SHOWN = 10;

/** Google's recommendation types that suggest a larger campaign budget. */
export const BUDGET_RAISE_TYPES = new Set([
  'CAMPAIGN_BUDGET',
  'FORECASTING_CAMPAIGN_BUDGET',
  'MARGINAL_ROI_CAMPAIGN_BUDGET',
]);

export type TrackingStatus =
  'not_set_up' | 'no_conversions_recorded' | 'no_recent_conversions' | 'recording';

/** Google's enum names in plain words: PERFORMANCE_MAX becomes "Performance max". */
export const label = (value: string | null): string | null => {
  if (!value) return null;
  const words = value.toLowerCase().replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function conversionTracking(actions: StoredConversionAction[], today: string) {
  // Actions that feed the "Conversions" figure every other number here is based on.
  const counted = actions.filter(
    (action) => action.status === 'ENABLED' && action.include_in_conversions,
  );
  const latest =
    counted
      .map((action) => action.last_conversion_date)
      .filter((date): date is string => date !== null)
      .sort()
      .at(-1) ?? null;
  const daysSince = latest === null ? null : Math.max(0, daysBetween(latest, today));
  const status: TrackingStatus =
    counted.length === 0
      ? 'not_set_up'
      : latest === null
        ? 'no_conversions_recorded'
        : daysSince! > RECENT_CONVERSION_DAYS
          ? 'no_recent_conversions'
          : 'recording';
  return {
    status,
    counted_actions: counted.length,
    last_conversion_date: latest,
    days_since_last_conversion: daysSince,
    actions: counted.slice(0, MAX_SHOWN).map((action) => ({
      name: action.name,
      category: label(action.category),
      kind: label(action.type),
      used_for_bidding: action.primary_for_goal,
      last_conversion_date: action.last_conversion_date,
      last_tag_signal_date: action.last_tag_seen_date,
    })),
  };
}

/**
 * A 0-1 score or share as a percentage. Google sends a share under 10% as 0.0999 and a lost
 * share over 90% as 0.9001: those are said in words, not passed off as exact.
 */
export const percent = (value: number | null): number | string | null =>
  value === null
    ? null
    : value === 0.0999
      ? 'under 10'
      : value === 0.9001
        ? 'over 90'
        : Math.round(value * 1000) / 10;

export function campaignState(state: StoredCampaignState | undefined) {
  if (!state) return null;
  return {
    campaign_type: label(state.channel_type),
    bidding_strategy: label(state.bidding_strategy_type),
    google_serving_status: label(state.primary_status),
    google_status_reasons: state.primary_status_reasons.map((reason) => label(reason)),
    limited_by_budget: state.primary_status_reasons.includes('BUDGET_CONSTRAINED'),
    optimization_score_pct: percent(state.optimization_score),
    search_impression_share_last_30_days_pct: percent(state.search_impression_share),
    search_impression_share_lost_to_budget_pct: percent(state.search_budget_lost_impression_share),
    search_impression_share_lost_to_rank_pct: percent(state.search_rank_lost_impression_share),
    // Counts per rating, e.g. { Poor: 1, Good: 2 }; null when no enabled ad was rated.
    responsive_search_ads_by_ad_strength:
      state.ad_strengths.length === 0
        ? null
        : state.ad_strengths.reduce<Record<string, number>>((counts, strength) => {
            const name = label(strength)!;
            counts[name] = (counts[name] ?? 0) + 1;
            return counts;
          }, {}),
  };
}

/**
 * Google's open recommendations with AdNest's own checks on the budget ones: stock, money
 * lost after ads (confirmed product links only), tracking, and AdNest's per-change limit.
 * Budget recommendations are listed one by one; the rest are counted per kind and campaign
 * (an account can have dozens of keyword suggestions).
 *
 * Google cannot send a budget recommendation's amounts in a query (see
 * googleAdsAccountSignals.ts), so they are usually unknown: a budget recommendation is then
 * taken to suggest more budget, which is what Google's budget recommendations are for.
 */
export function reviewRecommendations(input: {
  recommendations: StoredRecommendation[];
  campaigns: Campaign[];
  business: BusinessSummary | null;
  tracking: TrackingStatus;
}) {
  const names = new Map(input.campaigns.map((campaign) => [campaign.id, campaign.name]));
  const confirmed = (input.business?.product_links ?? []).filter(
    (link) => link.confidence === 'confirmed',
  );
  const alerts = input.business?.stock_alerts ?? [];
  const advertised = new Map(
    (input.business?.advertised_products ?? []).map((product) => [product.product_id, product]),
  );
  const units = (micros: number | null) => (micros === null ? null : micros / 1_000_000);

  const budget = input.recommendations.flatMap((rec) => {
    if (!BUDGET_RAISE_TYPES.has(rec.type)) return [];
    const known = rec.current_budget_micros !== null && rec.recommended_budget_micros !== null;
    // Known amounts that do not go up: not a raise, nothing to check.
    if (known && rec.recommended_budget_micros! <= rec.current_budget_micros!) return [];
    const changePct =
      known && rec.current_budget_micros! > 0
        ? Math.round(
            ((rec.recommended_budget_micros! - rec.current_budget_micros!) /
              rec.current_budget_micros!) *
              1000,
          ) / 10
        : null;
    const concerns: string[] = [];
    const products = confirmed.filter((link) => link.campaign_id === rec.campaign_id);
    const short = products.filter((link) =>
      alerts.some(
        (alert) =>
          alert.product_id === link.product_id &&
          (alert.level === 'out' ||
            (alert.days_of_stock !== null && alert.days_of_stock <= NEARLY_SOLD_OUT_DAYS)),
      ),
    );
    if (short.length > 0) {
      concerns.push(
        `Products this campaign is confirmed to advertise are sold out or have about a week of stock or less: ${short.map((link) => link.product_title).join(', ')}.`,
      );
    }
    const losing = products.filter((link) => {
      const after = advertised.get(link.product_id)?.contribution_after_ads_micros;
      return after !== null && after !== undefined && after < 0;
    });
    if (losing.length > 0) {
      concerns.push(
        `Products this campaign is confirmed to advertise lose money after ad spend (estimated contribution): ${losing.map((link) => link.product_title).join(', ')}.`,
      );
    }
    if (input.tracking !== 'recording') {
      concerns.push(
        'Conversion tracking is not recording conversions, so the effect of more budget cannot be judged.',
      );
    }
    if (changePct !== null && changePct > CHANGE_LIMITS.maxBudgetChangePct) {
      concerns.push(
        `The increase is ${changePct}%, more than AdNest's limit of ${CHANGE_LIMITS.maxBudgetChangePct}% per change: it could only be reached in several steps, a week or more apart.`,
      );
    }
    return [
      {
        recommendation: label(rec.type),
        campaign: rec.campaign_id ? (names.get(rec.campaign_id) ?? null) : null,
        campaign_id: rec.campaign_id,
        count: 1,
        current_daily_budget: units(rec.current_budget_micros),
        recommended_daily_budget: units(rec.recommended_budget_micros),
        change_pct: changePct,
        adnest_concerns: concerns,
      },
    ];
  });

  const others = new Map<string, { type: string; campaign_id: string | null; count: number }>();
  for (const rec of input.recommendations) {
    if (BUDGET_RAISE_TYPES.has(rec.type)) continue;
    const key = `${rec.type}|${rec.campaign_id ?? ''}`;
    const entry = others.get(key) ?? { type: rec.type, campaign_id: rec.campaign_id, count: 0 };
    entry.count += 1;
    others.set(key, entry);
  }
  const counted = [...others.values()]
    .sort((a, b) => b.count - a.count)
    .map((entry) => ({
      recommendation: label(entry.type),
      campaign: entry.campaign_id ? (names.get(entry.campaign_id) ?? null) : null,
      campaign_id: entry.campaign_id,
      count: entry.count,
      current_daily_budget: null,
      recommended_daily_budget: null,
      change_pct: null,
      adnest_concerns: [] as string[],
    }));

  // Budget recommendations first: they are the ones that move money.
  return [...budget, ...counted].slice(0, MAX_SHOWN);
}
