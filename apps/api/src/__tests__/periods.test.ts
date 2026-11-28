import { describe, expect, it } from 'vitest';
import { comparePeriods, comparisonStart } from '../metrics/periods';
import type { DailyMetrics } from '../repositories/types';

const day = (
  campaign_id: string,
  date: string,
  figures: Partial<DailyMetrics> = {},
): DailyMetrics => ({
  campaign_id,
  date,
  impressions: 0,
  clicks: 0,
  cost_micros: 0,
  conversions: 0,
  conversion_value_micros: 0,
  ...figures,
});

describe('comparing the last seven days with the seven before', () => {
  it('uses complete days only: today is left out', () => {
    const result = comparePeriods([], '2026-11-27');
    expect(result.current).toEqual({ from: '2026-11-20', to: '2026-11-26' });
    expect(result.previous).toEqual({ from: '2026-11-13', to: '2026-11-19' });
    expect(comparisonStart('2026-11-27')).toBe('2026-11-13');
  });

  it('adds the days up and works out every ratio and change', () => {
    const rows = [
      // Previous week: 100 spent, 50 clicks, 2 conversions worth 300.
      day('c1', '2026-11-14', {
        impressions: 1000,
        clicks: 50,
        cost_micros: 100_000_000,
        conversions: 2,
        conversion_value_micros: 300_000_000,
      }),
      // This week, over two days: 150 spent, 60 clicks, 1.5 conversions worth 150.
      day('c1', '2026-11-20', {
        impressions: 800,
        clicks: 30,
        cost_micros: 90_000_000,
        conversions: 1,
      }),
      day('c1', '2026-11-26', {
        impressions: 400,
        clicks: 30,
        cost_micros: 60_000_000,
        conversions: 0.5,
        conversion_value_micros: 150_000_000,
      }),
      // Today and older days are outside both weeks.
      day('c1', '2026-11-27', { cost_micros: 999_000_000 }),
      day('c1', '2026-11-12', { cost_micros: 999_000_000 }),
    ];
    const [c1] = comparePeriods(rows, '2026-11-27').campaigns;

    expect(c1!.current).toEqual({
      impressions: 1200,
      clicks: 60,
      cost_micros: 150_000_000,
      conversions: 1.5,
      conversion_value_micros: 150_000_000,
      ctr: 0.05,
      cpc_micros: 2_500_000,
      cost_per_conversion_micros: 100_000_000,
      roas: 1,
    });
    expect(c1!.previous).toMatchObject({ cost_per_conversion_micros: 50_000_000, roas: 3 });
    expect(c1!.change_pct).toEqual({
      cost: 50,
      clicks: 20,
      conversions: -25,
      cost_per_conversion: 100,
      roas: -66.7,
    });
  });

  it('says "cannot be calculated" (null), never 0, when there is nothing to divide by', () => {
    const [c1] = comparePeriods(
      [day('c1', '2026-11-25', { impressions: 0, clicks: 0, cost_micros: 0 })],
      '2026-11-27',
    ).campaigns;

    expect(c1!.current).toMatchObject({
      ctr: null,
      cpc_micros: null,
      cost_per_conversion_micros: null,
      roas: null,
    });
    // No previous week: there is nothing to compare with.
    expect(c1!.change_pct).toEqual({
      cost: null,
      clicks: null,
      conversions: null,
      cost_per_conversion: null,
      roas: null,
    });
  });

  it('keeps campaigns apart, and leaves out a campaign with no days in either week', () => {
    const result = comparePeriods(
      [
        day('c1', '2026-11-21', { clicks: 5 }),
        day('c2', '2026-11-15', { clicks: 7 }),
        day('c3', '2026-10-01', { clicks: 9 }),
      ],
      '2026-11-27',
    );
    expect(
      result.campaigns.map((c) => [c.campaign_id, c.current.clicks, c.previous.clicks]),
    ).toEqual([
      ['c1', 5, 0],
      ['c2', 0, 7],
    ]);
  });
});
