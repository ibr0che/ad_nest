/**
 * Decision memory's figures: a campaign's totals when a request is decided, and its
 * performance in the days before and after a change applied in Google Ads. Pure: no I/O.
 * These describe what happened after a change, never what the change caused.
 */
import type { ApprovalKind, DataConfidence, DecisionFigures } from '@adnest/shared';
import type { DailyMetrics } from '../repositories/types';
import { figures } from './periods';

const DAY_MS = 24 * 60 * 60 * 1000;
export const shiftDate = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export const OUTCOME_WINDOWS = [7, 30] as const;
export const SNAPSHOT_DAYS = 14;
/** Google adds conversions late, so a window is measured only once it is this many days old. */
export const LATE_CONVERSION_DAYS = 3;
/** Changes older than this are not measured any more (the worker was off too long). */
export const OUTCOME_LOOKBACK_DAYS = 90;
/** Creating or deleting a campaign leaves no comparable before or after. */
const UNMEASURED_KINDS: ReadonlySet<ApprovalKind> = new Set(['campaign.create', 'campaign.remove']);

export function decisionFigures(
  rows: DailyMetrics[],
  campaignId: string,
  from: string,
  to: string,
): DecisionFigures {
  const own = rows.filter((r) => r.campaign_id === campaignId && r.date >= from && r.date <= to);
  return { from, to, days_with_data: new Set(own.map((r) => r.date)).size, ...figures(own) };
}

/** How much data is behind the figures: enough days and clicks in every period. */
export function dataConfidence(
  periods: DecisionFigures[],
  days: number,
  overlapping = 0,
): DataConfidence {
  const all = (test: (p: DecisionFigures) => boolean) => periods.every(test);
  if (overlapping === 0 && all((p) => p.days_with_data >= days * 0.8 && p.clicks >= 100)) {
    return 'high';
  }
  if (all((p) => p.days_with_data >= days / 2 && p.clicks >= 20)) return 'medium';
  return 'low';
}

/** The campaign's last 14 complete days before `today`. */
export function decisionSnapshot(rows: DailyMetrics[], campaignId: string, today: string) {
  const period = decisionFigures(
    rows,
    campaignId,
    shiftDate(today, -SNAPSHOT_DAYS),
    shiftDate(today, -1),
  );
  return { ...period, confidence: dataConfidence([period], SNAPSHOT_DAYS) };
}

export type AppliedChange = {
  id: string;
  approval_request_id: string;
  campaign_id: string | null;
  kind: string;
  already_applied: boolean | null;
  finished_at: string;
};

export type DueOutcome = {
  change: AppliedChange & { campaign_id: string };
  window_days: (typeof OUTCOME_WINDOWS)[number];
  applied_on: string;
  before: { from: string; to: string };
  after: { from: string; to: string };
};

/**
 * The windows ready to measure: the change sent something to a campaign, the window ended
 * long enough ago for late conversions, a sync ran after it ended, and it is not measured yet.
 */
export function dueOutcomes(
  changes: AppliedChange[],
  measured: ReadonlySet<string>,
  today: string,
  lastSyncedOn: string,
): DueOutcome[] {
  const due: DueOutcome[] = [];
  for (const change of changes) {
    if (!change.campaign_id || change.already_applied) continue;
    if (UNMEASURED_KINDS.has(change.kind as ApprovalKind)) continue;
    const applied = change.finished_at.slice(0, 10);
    if (applied < shiftDate(today, -OUTCOME_LOOKBACK_DAYS)) continue;
    for (const window of OUTCOME_WINDOWS) {
      if (measured.has(`${change.approval_request_id}|${window}`)) continue;
      // The applied day is left out of both periods: it is partly before, partly after.
      const after = { from: shiftDate(applied, 1), to: shiftDate(applied, window) };
      if (after.to > shiftDate(today, -LATE_CONVERSION_DAYS) || lastSyncedOn <= after.to) continue;
      due.push({
        change: { ...change, campaign_id: change.campaign_id },
        window_days: window,
        applied_on: applied,
        before: { from: shiftDate(applied, -window), to: shiftDate(applied, -1) },
        after,
      });
    }
  }
  return due;
}

/** The before and after figures, and how many other changes touched the campaign meanwhile. */
export function measureOutcome(rows: DailyMetrics[], due: DueOutcome, changes: AppliedChange[]) {
  const campaignId = due.change.campaign_id;
  const before = decisionFigures(rows, campaignId, due.before.from, due.before.to);
  const after = decisionFigures(rows, campaignId, due.after.from, due.after.to);
  const overlapping = changes.filter((other) => {
    const day = other.finished_at.slice(0, 10);
    return (
      other.id !== due.change.id &&
      other.campaign_id === campaignId &&
      !other.already_applied &&
      day >= due.before.from &&
      day <= due.after.to
    );
  }).length;
  return {
    before,
    after,
    overlapping_changes: overlapping,
    confidence: dataConfidence([before, after], due.window_days, overlapping),
  };
}
