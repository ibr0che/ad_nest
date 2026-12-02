/**
 * Campaign figures grouped by day, week or month, from the stored daily figures
 * (`metrics_daily`). Pure: no I/O. Weeks start on Monday; months are calendar months. The
 * last bucket is the one running now (`complete: false`), so its figures are so far.
 *
 * A day with no stored row inside AdNest's copy means nothing happened (Google reports only
 * days with activity). Before the first stored day nothing is known, so a bucket starting
 * earlier is marked `covered: false`, and a bucket ending earlier is left out.
 */
import type { PerformanceBucket, PerformancePeriod } from '@adnest/shared';
import type { DailyMetrics } from '../repositories/types';
import { change, figures } from './periods';

/** How many buckets are shown for each grouping (the newest last). */
export const PERFORMANCE_BUCKETS: Record<PerformancePeriod, number> = {
  day: 30,
  week: 12,
  month: 6,
};

const DAY_MS = 24 * 60 * 60 * 1000;
const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const shift = (date: string, days: number) => toDate(toMs(date) + days * DAY_MS);

type Range = { from: string; to: string };

/** The bucket holding `date`. */
function bucketOf(date: string, period: PerformancePeriod): Range {
  if (period === 'day') return { from: date, to: date };
  if (period === 'week') {
    // getUTCDay: Sunday 0 … Saturday 6; Monday starts the week.
    const back = (new Date(toMs(date)).getUTCDay() + 6) % 7;
    const from = shift(date, -back);
    return { from, to: shift(from, 6) };
  }
  const [year, month] = date.split('-').map(Number) as [number, number];
  const from = toDate(Date.UTC(year, month - 1, 1));
  const to = toDate(Date.UTC(year, month, 0));
  return { from, to };
}

/** The last `count` buckets up to and including the one holding `today`, oldest first. */
export function bucketRanges(today: string, period: PerformancePeriod, count: number): Range[] {
  const ranges: Range[] = [];
  let range = bucketOf(today, period);
  for (let i = 0; i < count; i += 1) {
    ranges.unshift(range);
    range = bucketOf(shift(range.from, -1), period);
  }
  return ranges;
}

/** The first day the grouping reads, for loading only what it uses. */
export const performanceStart = (today: string, period: PerformancePeriod) =>
  bucketRanges(today, period, PERFORMANCE_BUCKETS[period])[0]!.from;

export function groupPerformance(
  rows: DailyMetrics[],
  today: string,
  period: PerformancePeriod,
): { data_from: string | null; buckets: PerformanceBucket[] } {
  const dataFrom = rows.reduce<string | null>(
    (first, row) => (first === null || row.date < first ? row.date : first),
    null,
  );
  if (dataFrom === null) return { data_from: null, buckets: [] };

  const ranges = bucketRanges(today, period, PERFORMANCE_BUCKETS[period]).filter(
    (range) => range.to >= dataFrom,
  );

  const buckets = ranges.map((range): PerformanceBucket => {
    const inside = rows.filter((row) => row.date >= range.from && row.date <= range.to);
    const byCampaign = new Map<string, DailyMetrics[]>();
    for (const row of inside) {
      byCampaign.set(row.campaign_id, [...(byCampaign.get(row.campaign_id) ?? []), row]);
    }
    return {
      from: range.from,
      to: range.to,
      complete: range.to < today,
      covered: range.from >= dataFrom,
      totals: figures(inside),
      change_pct: null,
      campaigns: [...byCampaign]
        .map(([campaignId, own]) => ({ campaign_id: campaignId, ...figures(own) }))
        .sort((a, b) => b.cost_micros - a.cost_micros),
    };
  });

  // Only whole, fully copied buckets are compared: a day still running against a full one
  // would always look like a drop.
  for (let i = 1; i < buckets.length; i += 1) {
    const now = buckets[i]!;
    const before = buckets[i - 1]!;
    if (!now.complete || !now.covered || !before.covered) continue;
    now.change_pct = {
      cost: change(now.totals.cost_micros, before.totals.cost_micros),
      clicks: change(now.totals.clicks, before.totals.clicks),
      conversions: change(now.totals.conversions, before.totals.conversions),
      cost_per_conversion: change(
        now.totals.cost_per_conversion_micros,
        before.totals.cost_per_conversion_micros,
      ),
      roas: change(now.totals.roas, before.totals.roas),
    };
  }
  return { data_from: dataFrom, buckets };
}
