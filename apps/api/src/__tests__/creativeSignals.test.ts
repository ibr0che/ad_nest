import { describe, expect, it } from 'vitest';
import { findAttention } from '../metrics/attention';
import { findCreativeSignals } from '../rules/creativeSignals';

const TODAY = '2026-11-28';
/** One day of figures; the last 7 complete days are 21–27 Nov, the 7 before 14–20 Nov. */
const day = (date: string, impressions: number, clicks: number) => ({
  campaign_id: 'search',
  date,
  impressions,
  clicks,
  cost_micros: 1_000_000,
  conversions: 0,
  conversion_value_micros: 0,
});
/** 7 days of 200 views each, with `clicks` clicks a day. */
const week = (from: number, clicks: number) =>
  Array.from({ length: 7 }, (_, i) =>
    day(`2026-11-${String(from + i).padStart(2, '0')}`, 200, clicks),
  );

const base = {
  campaigns: [{ id: 'search', name: 'Search', status: 'enabled' }],
  today: TODAY,
  links: [],
  advertised: [],
  recentIdeas: new Set<string>(),
};
// 1,400 views a week: CTR 5.0% (10 a day) → 3.0% (6 a day), a 40% fall.
const falling = [...week(14, 10), ...week(21, 6)];

describe('fresh creative signals (pure)', () => {
  it('notices people clicking less on enough views', () => {
    expect(findCreativeSignals({ ...base, daily: falling })).toEqual([
      {
        campaign_id: 'search',
        campaign_name: 'Search',
        current_ctr_pct: 3,
        previous_ctr_pct: 5,
        change_pct: -40,
        impressions: 1400,
        margin: 'unknown',
        period: { from: '2026-11-21', to: '2026-11-27' },
      },
    ]);
  });

  it('ignores small falls, few views, paused campaigns and campaigns with recent ideas', () => {
    // 5.0% → 4.3%: a 14% fall.
    expect(findCreativeSignals({ ...base, daily: [...week(14, 10), ...week(21, 8.6)] })).toEqual(
      [],
    );
    const few = falling.map((d) => ({ ...d, impressions: 100 }));
    expect(findCreativeSignals({ ...base, daily: few })).toEqual([]);
    expect(
      findCreativeSignals({
        ...base,
        daily: falling,
        campaigns: [{ id: 'search', name: 'Search', status: 'paused' }],
      }),
    ).toEqual([]);
    expect(
      findCreativeSignals({ ...base, daily: falling, recentIdeas: new Set(['search']) }),
    ).toEqual([]);
  });

  it('judges margin from confirmed links only, and stays quiet when it is negative', () => {
    const links = [
      { campaign_id: 'search', product_id: 'mug', confidence: 'confirmed' as const },
      { campaign_id: 'search', product_id: 'cap', confidence: 'likely' as const },
    ];
    const healthy = findCreativeSignals({
      ...base,
      daily: falling,
      links,
      advertised: [
        { product_id: 'mug', contribution_after_ads_micros: 5_000_000 },
        // Only likely: does not count.
        { product_id: 'cap', contribution_after_ads_micros: -50_000_000 },
      ],
    });
    expect(healthy[0]!.margin).toBe('healthy');
    expect(
      findCreativeSignals({
        ...base,
        daily: falling,
        links,
        advertised: [{ product_id: 'mug', contribution_after_ads_micros: -1 }],
      }),
    ).toEqual([]);
  });

  it('becomes a plain attention item that leads to Ad ideas for that campaign', () => {
    const [item] = findAttention({
      isOwner: true,
      connections: [],
      latestRuns: [],
      waitingApprovals: 0,
      stockAlerts: [],
      campaigns: [{ id: 'search', name: 'Search', currency: 'USD' }],
      daily: [],
      today: TODAY,
      creative: findCreativeSignals({ ...base, daily: falling }),
    });
    expect(item).toEqual({
      kind: 'fresh_creative',
      severity: 'warning',
      title: 'Search: people click its ads less often',
      detail:
        'Clicks per 100 views fell from 5 to 3 (-40%) from 2026-11-21 to 2026-11-27, on 1,400 views. Whether what it sells earns more than the ads cost is not known. Fresh ad ideas may win the clicks back.',
      review: 'ideas',
      campaign_id: 'search',
    });
  });
});
