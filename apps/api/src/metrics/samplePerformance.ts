/**
 * Made-up daily figures for the sample campaigns, so the Overview's graphs have something to
 * draw before a real account reports anything. Pure: no I/O.
 *
 * **Never stored and never read by anything but the Overview's performance figures**
 * (`services/performanceService.ts`): the AI, the audit, AdNest's rules, Autopilot, the
 * business summary and the ad-spend check only ever see what was really copied from Google.
 * The answer that carries them says so (`includes_samples`), and the page tells the reader.
 *
 * The figures are worked out from each sample's own month figures (spend, clicks,
 * conversions, spread over 30 days), moved up or down a little by the weekday and by a number
 * that depends only on the campaign and the date. So the same day always shows the same
 * figure, whoever asks and however often.
 */
import type { Campaign } from '@adnest/shared';
import type { DailyMetrics } from '../repositories/types';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_PER_MONTH = 30;
/** A paused sample stopped this many days ago: it has a past, and nothing since. */
const PAUSED_DAYS_AGO = 10;
/** Sunday first: quieter weekends, the busiest days mid-week. */
const WEEKDAY_SHARE = [0.78, 0.98, 1.06, 1.12, 1.1, 1.04, 0.84];
/** What a sample conversion is worth, in micros (45 units), for return on ad spend. */
const SAMPLE_CONVERSION_VALUE_MICROS = 45_000_000;
const MICROS_PER_CENT = 10_000;

const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A number from 0 up to (not including) 1 that depends only on the text (FNV-1a). */
function unit(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0x1_0000_0000;
}

/**
 * Daily figures for the given sample campaigns from `from` to today (both yyyy-mm-dd, UTC).
 * Today's are scaled by how much of the day has passed, like a real day still running. A
 * sample that never spent gets none; a paused one gets none for its last ten days.
 */
export function sampleDailyMetrics(
  samples: Pick<
    Campaign,
    'id' | 'external_id' | 'status' | 'spend_month_micros' | 'clicks_month' | 'conversions_month'
  >[],
  from: string,
  nowMs: number,
): DailyMetrics[] {
  const today = toDate(nowMs);
  const dayShare = (nowMs - toMs(today)) / DAY_MS;
  const rows: DailyMetrics[] = [];

  for (const sample of samples) {
    if (sample.spend_month_micros <= 0 && sample.clicks_month <= 0) continue;
    const lastDay =
      sample.status === 'enabled' ? today : toDate(toMs(today) - PAUSED_DAYS_AGO * DAY_MS);

    for (let ms = toMs(from); toDate(ms) <= lastDay; ms += DAY_MS) {
      const date = toDate(ms);
      // Between 75% and 125% of the weekday's usual share.
      const share =
        WEEKDAY_SHARE[new Date(ms).getUTCDay()]! *
        (0.75 + unit(`${sample.external_id}|${date}`) / 2) *
        (date === today ? dayShare : 1);
      const clicks = Math.round((sample.clicks_month / DAYS_PER_MONTH) * share);
      const conversions =
        Math.round((sample.conversions_month / DAYS_PER_MONTH) * share * 100) / 100;
      rows.push({
        campaign_id: sample.id,
        date,
        // About 20 views a click, moved a little so the click rate is not one flat line.
        impressions: Math.round(clicks * (17 + unit(`${sample.external_id}|${date}|views`) * 6)),
        clicks,
        // Whole cents.
        cost_micros:
          Math.round(((sample.spend_month_micros / DAYS_PER_MONTH) * share) / MICROS_PER_CENT) *
          MICROS_PER_CENT,
        conversions,
        conversion_value_micros: Math.round(conversions * SAMPLE_CONVERSION_VALUE_MICROS),
      });
    }
  }
  return rows;
}
