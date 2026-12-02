/**
 * Period-over-period figures from the stored daily figures (`metrics_daily`). Pure: no I/O.
 * Every ratio is null when it cannot be calculated (nothing to divide by), never 0: "no
 * conversions, so no cost per conversion" is different from "conversions cost nothing".
 */
import type { DailyMetrics } from '../repositories/types';

export type PeriodFigures = {
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
  conversion_value_micros: number;
  /** Clicks per impression, 0..1. */
  ctr: number | null;
  cpc_micros: number | null;
  cost_per_conversion_micros: number | null;
  /** Conversion value per unit of cost (2.5 = 2.5× what was spent). */
  roas: number | null;
};

export type CampaignPeriods = {
  campaign_id: string;
  current: PeriodFigures;
  previous: PeriodFigures;
  /** Percentage change from previous to current; null when there is no base to compare. */
  change_pct: {
    cost: number | null;
    clicks: number | null;
    conversions: number | null;
    cost_per_conversion: number | null;
    roas: number | null;
  };
};

export type PeriodComparison = {
  current: { from: string; to: string };
  previous: { from: string; to: string };
  campaigns: CampaignPeriods[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const ratio = (top: number, bottom: number) => (bottom > 0 ? top / bottom : null);
const roundTo = (value: number | null, places: number) =>
  value === null ? null : Math.round(value * 10 ** places) / 10 ** places;

export function figures(rows: DailyMetrics[]): PeriodFigures {
  const sum = (pick: (row: DailyMetrics) => number) => rows.reduce((t, row) => t + pick(row), 0);
  const impressions = sum((r) => r.impressions);
  const clicks = sum((r) => r.clicks);
  const cost = sum((r) => r.cost_micros);
  const conversions = roundTo(
    sum((r) => r.conversions),
    2,
  )!;
  const value = sum((r) => r.conversion_value_micros);
  const cpc = ratio(cost, clicks);
  const cpa = ratio(cost, conversions);
  return {
    impressions,
    clicks,
    cost_micros: cost,
    conversions,
    conversion_value_micros: value,
    ctr: roundTo(ratio(clicks, impressions), 4),
    cpc_micros: cpc === null ? null : Math.round(cpc),
    cost_per_conversion_micros: cpa === null ? null : Math.round(cpa),
    roas: roundTo(ratio(value, cost), 2),
  };
}

export function change(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return roundTo(((current - previous) / previous) * 100, 1);
}

/**
 * The last `days` complete days (up to yesterday) against the `days` before them, per
 * campaign. `today` is yyyy-mm-dd; today itself is left out because it is not over.
 * Campaigns with no figures in either period are left out.
 */
export function comparePeriods(rows: DailyMetrics[], today: string, days = 7): PeriodComparison {
  const current = { from: shift(today, -days), to: shift(today, -1) };
  const previous = { from: shift(today, -2 * days), to: shift(today, -days - 1) };
  const within = (row: DailyMetrics, period: { from: string; to: string }) =>
    row.date >= period.from && row.date <= period.to;

  const byCampaign = new Map<string, DailyMetrics[]>();
  for (const row of rows) {
    if (!within(row, current) && !within(row, previous)) continue;
    byCampaign.set(row.campaign_id, [...(byCampaign.get(row.campaign_id) ?? []), row]);
  }

  const campaigns = [...byCampaign].map(([campaignId, own]): CampaignPeriods => {
    const now = figures(own.filter((row) => within(row, current)));
    const before = figures(own.filter((row) => within(row, previous)));
    return {
      campaign_id: campaignId,
      current: now,
      previous: before,
      change_pct: {
        cost: change(now.cost_micros, before.cost_micros),
        clicks: change(now.clicks, before.clicks),
        conversions: change(now.conversions, before.conversions),
        cost_per_conversion: change(
          now.cost_per_conversion_micros,
          before.cost_per_conversion_micros,
        ),
        roas: change(now.roas, before.roas),
      },
    };
  });
  return { current, previous, campaigns };
}

/** The first day `comparePeriods` needs, for reading only what it uses. */
export const comparisonStart = (today: string, days = 7) => shift(today, -2 * days);
