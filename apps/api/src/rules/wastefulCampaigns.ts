import type { ApprovalEvidenceItem, Campaign } from '@adnest/shared';
import { formatAmount } from '../ai/suggestionMetrics';
import type { TrackingStatus } from '../metrics/accountSignals';
import type { DailyMetrics } from '../repositories/types';

/**
 * When a campaign counts as wasting money, so that AdNest AI or Autopilot may propose deleting
 * it. Only an owner approves a deletion. Pure and deterministic: no model decides this.
 *
 * Deleting a campaign in Google Ads is permanent, so the bar is deliberately high and every
 * part of it must hold: the campaign is running, its figures are fresh, conversion tracking
 * records results (otherwise "no conversions" means nothing), it ran before the window began,
 * and over the last `days` complete days it took at least `minClicks` clicks, cost money and
 * brought no conversion and no conversion value at all.
 */
export const WASTE_RULE = {
  /** Complete days judged, ending yesterday. */
  days: 30,
  /** Clicks needed in those days: fewer says too little. */
  minClicks: 100,
  /** How old the campaign's synced figures may be, in hours. */
  maxDataAgeHours: 24,
  /** How far back the daily figures are read, to see that the campaign ran before the window. */
  lookbackDays: 90,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export type WasteFigures = {
  days: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
};

export type WasteVerdict =
  { wasteful: true; figures: WasteFigures } | { wasteful: false; why: string };

/** The first day daily figures must be read from, for `judgeWaste`. */
export const wasteLookbackStart = (nowMs: number) =>
  isoDate(nowMs - WASTE_RULE.lookbackDays * DAY_MS);

/**
 * Whether this campaign meets the rule. `rows`: the stored daily figures (any campaigns, from
 * `wasteLookbackStart` on). `tracking`: conversion tracking as the last sync saw it; null
 * when unknown.
 */
export function judgeWaste(
  campaign: Campaign,
  {
    rows,
    tracking,
    now,
  }: { rows: readonly DailyMetrics[]; tracking: TrackingStatus | null; now: number },
): WasteVerdict {
  const no = (why: string): WasteVerdict => ({ wasteful: false, why });
  if (campaign.source !== 'google_ads') {
    return no('it is not a Google Ads campaign, so AdNest has no daily figures to judge it on');
  }
  if (campaign.status !== 'enabled') {
    return no('it is not running, so it is not spending anything');
  }
  if (now - Date.parse(campaign.synced_at) > WASTE_RULE.maxDataAgeHours * 3_600_000) {
    return no(
      `its figures are more than ${WASTE_RULE.maxDataAgeHours} hours old; sync Google Ads first`,
    );
  }
  if (tracking !== 'recording') {
    return no(
      'conversion tracking is not recording results, so AdNest cannot tell whether it brings any',
    );
  }
  const from = isoDate(now - WASTE_RULE.days * DAY_MS);
  const today = isoDate(now);
  const own = rows.filter((row) => row.campaign_id === campaign.id);
  if (!own.some((row) => row.date < from)) {
    return no(`it has not been running for more than ${WASTE_RULE.days} days`);
  }
  const figures: WasteFigures = {
    days: WASTE_RULE.days,
    clicks: 0,
    cost_micros: 0,
    conversions: 0,
  };
  let value = 0;
  for (const row of own) {
    if (row.date < from || row.date >= today) continue;
    figures.clicks += row.clicks;
    figures.cost_micros += row.cost_micros;
    figures.conversions += row.conversions;
    value += row.conversion_value_micros;
  }
  if (figures.conversions > 0 || value > 0) {
    return no(`it brought conversions in the last ${WASTE_RULE.days} days`);
  }
  if (figures.cost_micros <= 0) {
    return no(`it spent nothing in the last ${WASTE_RULE.days} days`);
  }
  if (figures.clicks < WASTE_RULE.minClicks) {
    return no(
      `it had ${figures.clicks} clicks in the last ${WASTE_RULE.days} days, too few to call it wasted money (at least ${WASTE_RULE.minClicks} are needed)`,
    );
  }
  return { wasteful: true, figures };
}

/** The numbers shown with a proposal to delete, written by code. */
export function wasteEvidence(campaign: Campaign, figures: WasteFigures): ApprovalEvidenceItem[] {
  return [
    {
      label: `Spend, last ${figures.days} days`,
      value: formatAmount(figures.cost_micros, campaign.currency),
    },
    { label: 'Clicks', value: figures.clicks.toLocaleString('en-US') },
    { label: 'Conversions', value: '0' },
    { label: 'Conversion tracking', value: 'Recording results' },
    { label: 'Deleting', value: 'Permanent in Google Ads' },
  ];
}

/** The reason on a proposal AdNest's own rule makes. */
export function wasteReason(campaign: Campaign, figures: WasteFigures): string {
  return `${campaign.name} spent ${formatAmount(figures.cost_micros, campaign.currency)} on ${figures.clicks.toLocaleString('en-US')} clicks over the last ${figures.days} days and brought no conversions, while conversion tracking was recording results. Deleting it is permanent: Google Ads does not switch a removed campaign back on.`;
}
