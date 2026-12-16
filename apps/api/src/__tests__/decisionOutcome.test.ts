import { describe, expect, it, vi } from 'vitest';
import type { DailyMetrics, NewDecisionOutcome } from '../repositories/types';
import {
  dataConfidence,
  decisionSnapshot,
  dueOutcomes,
  measureOutcome,
  shiftDate,
  type AppliedChange,
} from '../metrics/decisionOutcome';
import { createDecisionOutcomeService } from '../services/decisionOutcomeService';

const CAMPAIGN = 'c1';
const day = (date: string, clicks: number, cost = 1_000_000, conversions = 1): DailyMetrics => ({
  campaign_id: CAMPAIGN,
  date,
  impressions: clicks * 10,
  clicks,
  cost_micros: cost,
  conversions,
  conversion_value_micros: 0,
});
/** Every day from `from` for `count` days. */
const days = (from: string, count: number, clicks: number, cost?: number) =>
  Array.from({ length: count }, (_, i) => day(shiftDate(from, i), clicks, cost));

const change = (over: Partial<AppliedChange> = {}): AppliedChange => ({
  id: 'a1',
  approval_request_id: 'r1',
  campaign_id: CAMPAIGN,
  kind: 'campaign.set_daily_budget',
  already_applied: false,
  finished_at: '2026-11-01T12:00:00.000Z',
  ...over,
});

describe('decision outcomes', () => {
  it('compares the days before and after, leaving the applied day out', () => {
    const rows = [
      ...days('2026-10-25', 7, 20, 2_000_000),
      day('2026-11-01', 999),
      ...days('2026-11-02', 7, 30, 1_000_000),
    ];
    const [due] = dueOutcomes([change()], new Set(), '2026-11-20', '2026-11-20');
    expect(due).toMatchObject({
      window_days: 7,
      before: { from: '2026-10-25', to: '2026-10-31' },
      after: { from: '2026-11-02', to: '2026-11-08' },
    });
    const result = measureOutcome(rows, due!, [change()]);
    expect(result.before).toMatchObject({
      clicks: 140,
      cost_micros: 14_000_000,
      days_with_data: 7,
    });
    expect(result.after).toMatchObject({ clicks: 210, cost_micros: 7_000_000, days_with_data: 7 });
    expect(result.confidence).toBe('high');
  });

  it('waits for late conversions and a sync after the window, and skips what is measured', () => {
    // The 7-day window ends 2026-11-08: due from 2026-11-11.
    expect(dueOutcomes([change()], new Set(), '2026-11-10', '2026-11-10')).toEqual([]);
    expect(dueOutcomes([change()], new Set(), '2026-11-11', '2026-11-08')).toEqual([]);
    expect(dueOutcomes([change()], new Set(), '2026-11-11', '2026-11-11')).toHaveLength(1);
    expect(dueOutcomes([change()], new Set(['r1|7']), '2026-11-11', '2026-11-11')).toEqual([]);
    // Both windows once the 30 days are in.
    expect(dueOutcomes([change()], new Set(), '2026-12-15', '2026-12-15')).toHaveLength(2);
  });

  it('measures nothing that sent nothing, created or removed a campaign, or has no campaign', () => {
    const changes = [
      change({ already_applied: true }),
      change({ kind: 'campaign.create' }),
      change({ kind: 'campaign.remove' }),
      change({ campaign_id: null }),
    ];
    expect(dueOutcomes(changes, new Set(), '2026-12-15', '2026-12-15')).toEqual([]);
  });

  it('counts other changes to the campaign and lowers confidence for them', () => {
    const rows = [...days('2026-10-25', 7, 50), ...days('2026-11-02', 7, 50)];
    const other = change({
      id: 'a2',
      approval_request_id: 'r2',
      finished_at: '2026-11-04T00:00:00Z',
    });
    const elsewhere = change({ id: 'a3', campaign_id: 'c2', finished_at: '2026-11-04T00:00:00Z' });
    const [due] = dueOutcomes([change()], new Set(), '2026-11-20', '2026-11-20');
    const result = measureOutcome(rows, due!, [change(), other, elsewhere]);
    expect(result.overlapping_changes).toBe(1);
    expect(result.confidence).toBe('medium');
  });

  it('works out confidence from days and clicks', () => {
    const period = (days_with_data: number, clicks: number) =>
      ({ days_with_data, clicks }) as Parameters<typeof dataConfidence>[0][number];
    expect(dataConfidence([period(14, 200)], 14)).toBe('high');
    expect(dataConfidence([period(8, 30)], 14)).toBe('medium');
    expect(dataConfidence([period(3, 500)], 14)).toBe('low');
  });

  it('snapshots the last 14 complete days', () => {
    const snapshot = decisionSnapshot(days('2026-11-01', 20, 10), CAMPAIGN, '2026-11-20');
    expect(snapshot).toMatchObject({ from: '2026-11-06', to: '2026-11-19', clicks: 140 });
  });

  it('the service stores each due window once', async () => {
    const stored: NewDecisionOutcome[] = [];
    const repos = {
      connections: {
        findByProvider: vi.fn(async () => ({ last_synced_at: '2026-12-15T06:00:00Z' })),
      },
      changeActions: { listSucceededSince: vi.fn(async () => [change()]) },
      decisionOutcomes: {
        listByRequests: vi.fn(async () => stored),
        create: vi.fn(async (o: NewDecisionOutcome) => void stored.push(o)),
      },
      metricsDaily: { listSince: vi.fn(async () => days('2026-10-01', 70, 10)) },
    };
    const service = createDecisionOutcomeService(repos as never, {
      logger: { error: vi.fn() },
      now: () => Date.parse('2026-12-15T07:00:00Z'),
    });
    expect(await service.measureDue('org')).toBe(2);
    expect(stored.map((o) => o.window_days)).toEqual([7, 30]);
    expect(stored[0]).toMatchObject({ organization_id: 'org', change_action_id: 'a1' });
    expect(await service.measureDue('org')).toBe(0);
  });
});
