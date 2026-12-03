import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { bucketRanges, groupPerformance, performanceStart } from '../metrics/performance';
import type { DailyMetrics } from '../repositories/types';
import { ADMIN, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

const row = (
  campaignId: string,
  date: string,
  cost: number,
  clicks = 10,
  conversions = 1,
): DailyMetrics => ({
  campaign_id: campaignId,
  date,
  impressions: clicks * 10,
  clicks,
  cost_micros: cost,
  conversions,
  conversion_value_micros: cost * 2,
});

describe('bucketRanges', () => {
  it('ends with the day, week (Monday first) or month holding today', () => {
    // 2026-12-02 is a Wednesday.
    expect(bucketRanges('2026-12-02', 'day', 3)).toEqual([
      { from: '2026-11-30', to: '2026-11-30' },
      { from: '2026-12-01', to: '2026-12-01' },
      { from: '2026-12-02', to: '2026-12-02' },
    ]);
    expect(bucketRanges('2026-12-02', 'week', 2)).toEqual([
      { from: '2026-11-23', to: '2026-11-29' },
      { from: '2026-11-30', to: '2026-12-06' },
    ]);
    expect(bucketRanges('2026-12-02', 'month', 3)).toEqual([
      { from: '2026-10-01', to: '2026-10-31' },
      { from: '2026-11-01', to: '2026-11-30' },
      { from: '2026-12-01', to: '2026-12-31' },
    ]);
    // A Sunday belongs to the week that started the Monday before.
    expect(bucketRanges('2026-11-29', 'week', 1)).toEqual([
      { from: '2026-11-23', to: '2026-11-29' },
    ]);
    expect(performanceStart('2026-12-02', 'day')).toBe('2026-11-03');
    expect(performanceStart('2026-12-02', 'month')).toBe('2026-07-01');
  });
});

describe('groupPerformance', () => {
  it('adds the days up per bucket and per campaign, biggest spender first', () => {
    const rows = [
      row('a', '2026-11-30', 1_000_000),
      row('b', '2026-11-30', 4_000_000),
      row('a', '2026-12-01', 2_000_000, 20, 0),
    ];
    const { buckets, data_from } = groupPerformance(rows, '2026-12-02', 'week');
    expect(data_from).toBe('2026-11-30');
    // Weeks ending before the first figure are left out.
    expect(buckets).toHaveLength(1);
    const week = buckets[0]!;
    expect(week).toMatchObject({
      from: '2026-11-30',
      to: '2026-12-06',
      complete: false,
      covered: true,
      change_pct: null,
    });
    expect(week.totals).toMatchObject({ cost_micros: 7_000_000, clicks: 40, conversions: 2 });
    expect(week.totals.cost_per_conversion_micros).toBe(3_500_000);
    expect(week.campaigns.map((c) => [c.campaign_id, c.cost_micros])).toEqual([
      ['b', 4_000_000],
      ['a', 3_000_000],
    ]);
  });

  it('compares only whole, fully copied buckets, and a day with no row is nothing spent', () => {
    const rows = [
      row('a', '2026-11-28', 4_000_000),
      // 2026-11-29: no activity.
      row('a', '2026-11-30', 2_000_000),
      row('a', '2026-12-01', 3_000_000),
      row('a', '2026-12-02', 9_000_000),
    ];
    const { buckets } = groupPerformance(rows, '2026-12-02', 'day');
    expect(buckets.map((b) => b.from)).toEqual([
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
    ]);
    expect(buckets[0]!.change_pct).toBeNull();
    expect(buckets[1]!.totals.cost_micros).toBe(0);
    expect(buckets[1]!.totals.cost_per_conversion_micros).toBeNull();
    // From nothing there is no percentage.
    expect(buckets[2]!.change_pct?.cost).toBeNull();
    expect(buckets[3]!.change_pct?.cost).toBe(50);
    // Today is not over: no comparison.
    expect(buckets[4]!).toMatchObject({ complete: false, change_pct: null });
  });

  it('marks a month the copy only partly covers and does not compare against it', () => {
    const rows = [row('a', '2026-10-15', 1_000_000), row('a', '2026-11-10', 1_000_000)];
    const { buckets } = groupPerformance(rows, '2026-12-02', 'month');
    expect(buckets.map((b) => [b.from, b.covered, b.complete])).toEqual([
      ['2026-10-01', false, true],
      ['2026-11-01', true, true],
      ['2026-12-01', true, false],
    ]);
    expect(buckets[1]!.change_pct).toBeNull();
  });

  it('has no buckets without figures', () => {
    expect(groupPerformance([], '2026-12-02', 'day')).toEqual({ data_from: null, buckets: [] });
  });
});

describe('GET /org/performance', () => {
  const today = new Date().toISOString().slice(0, 10);

  it('gives any member their own organization’s figures, grouped as asked', async () => {
    const ctx = await createTestContext();
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    const as = async (id: string) => ({ Authorization: await ctx.bearer(id) });

    const none = await request(ctx.app)
      .get('/api/v1/org/performance')
      .set(await as(MEMBER_A.id));
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ period: 'day', has_google_ads: false, buckets: [] });

    await ctx.repos.campaigns.upsertMany(ORG_A.id, [
      {
        source: 'google_ads',
        external_id: 'g-1',
        name: 'Search',
        status: 'enabled',
        currency: 'EUR',
        daily_budget_micros: 5_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    const campaign = [...ctx.campaigns.values()].find((c) => c.external_id === 'g-1')!;
    await ctx.repos.metricsDaily.replaceRange(
      ORG_A.id,
      today,
      today,
      [row(campaign.id, today, 7_000_000)],
      new Date().toISOString(),
    );

    const month = await request(ctx.app)
      .get('/api/v1/org/performance?period=month')
      .set(await as(MEMBER_A.id));
    expect(month.status).toBe(200);
    expect(month.body).toMatchObject({
      period: 'month',
      has_google_ads: true,
      currency: 'EUR',
      data_from: today,
      campaigns: [{ id: campaign.id, name: 'Search', status: 'enabled', created_by_adnest: false }],
    });
    expect(month.body.buckets).toHaveLength(1);
    expect(month.body.buckets[0].totals.cost_micros).toBe(7_000_000);

    // Once one of AdNest's plans is recorded as having created it, it is marked as AdNest's.
    ctx.campaignPlans.push({
      id: 'aaaaaaaa-0000-4000-8000-000000000999',
      organization_id: ORG_A.id,
      status: 'created',
      google_resource_name: 'customers/1000000001/campaigns/g-1',
    } as never);
    const marked = await request(ctx.app)
      .get('/api/v1/org/performance')
      .set(await as(MEMBER_A.id));
    expect(marked.body.campaigns).toEqual([
      { id: campaign.id, name: 'Search', status: 'enabled', created_by_adnest: true },
    ]);

    // Another organization sees none of it.
    const other = await request(ctx.app)
      .get('/api/v1/org/performance?period=week')
      .set(await as(CUSTOMER_B.id));
    expect(other.body).toMatchObject({ has_google_ads: false, buckets: [] });

    const bad = await request(ctx.app)
      .get('/api/v1/org/performance?period=year')
      .set(await as(MEMBER_A.id));
    expect(bad.status).toBe(400);

    const admin = await request(ctx.app)
      .get('/api/v1/org/performance')
      .set(await as(ADMIN.id));
    expect(admin.status).toBe(403);
  });
});
