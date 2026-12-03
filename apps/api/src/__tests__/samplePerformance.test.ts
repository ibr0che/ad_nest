import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { sampleDailyMetrics } from '../metrics/samplePerformance';
import { SAMPLE_CAMPAIGNS } from '../services/campaignService';
import { createPerformanceService } from '../services/performanceService';
import { CUSTOMER_A, ORG_A, createTestContext } from './helpers';

const sample = (overrides: Partial<Parameters<typeof sampleDailyMetrics>[0][number]> = {}) => ({
  id: 'c-1',
  external_id: 'sample-1',
  status: 'enabled' as const,
  spend_month_micros: 600_000_000,
  clicks_month: 1800,
  conversions_month: 90,
  ...overrides,
});

// Noon on Wednesday 2026-12-02 (UTC): half of today has passed.
const NOON = Date.parse('2026-12-02T12:00:00Z');

describe('sampleDailyMetrics', () => {
  it('gives every day from the start to today, the same figures every time', () => {
    const rows = sampleDailyMetrics([sample()], '2026-11-03', NOON);
    expect(rows).toHaveLength(30);
    expect(rows[0]!.date).toBe('2026-11-03');
    expect(rows.at(-1)!.date).toBe('2026-12-02');
    expect(sampleDailyMetrics([sample()], '2026-11-03', NOON)).toEqual(rows);
    // Whole figures where Google's are whole; spend in whole cents.
    for (const row of rows) {
      expect(Number.isInteger(row.clicks)).toBe(true);
      expect(Number.isInteger(row.impressions)).toBe(true);
      expect(Number.isInteger(row.conversion_value_micros)).toBe(true);
      expect(row.cost_micros % 10_000).toBe(0);
      expect(row.cost_micros).toBeGreaterThan(0);
    }
  });

  it('stays near the sample’s own month figures', () => {
    // The 29 finished days: a month's spend is 600, so a day is 20 give or take.
    const days = sampleDailyMetrics([sample()], '2026-11-03', NOON).slice(0, -1);
    for (const row of days) {
      expect(row.cost_micros).toBeGreaterThan(10_000_000);
      expect(row.cost_micros).toBeLessThan(30_000_000);
    }
    const total = days.reduce((sum, row) => sum + row.cost_micros, 0);
    expect(total).toBeGreaterThan(480_000_000);
    expect(total).toBeLessThan(680_000_000);
  });

  it('shows only the part of today that has passed', () => {
    const atNoon = sampleDailyMetrics([sample()], '2026-12-02', NOON)[0]!;
    const atEnd = sampleDailyMetrics(
      [sample()],
      '2026-12-02',
      Date.parse('2026-12-02T23:59:59Z'),
    )[0]!;
    expect(atNoon.cost_micros).toBeLessThan(atEnd.cost_micros * 0.6);
    expect(atNoon.cost_micros).toBeGreaterThan(atEnd.cost_micros * 0.4);
  });

  it('gives a paused sample a past and nothing for its last ten days', () => {
    const rows = sampleDailyMetrics([sample({ status: 'paused' })], '2026-11-03', NOON);
    expect(rows.at(-1)!.date).toBe('2026-11-22');
  });

  it('gives nothing to a sample that never spent', () => {
    expect(
      sampleDailyMetrics(
        [sample({ spend_month_micros: 0, clicks_month: 0, conversions_month: 0 })],
        '2026-11-03',
        NOON,
      ),
    ).toEqual([]);
  });
});

describe('sample campaigns in GET /org/performance', () => {
  it('draws them from made-up days, says so, and stores nothing', async () => {
    const ctx = await createTestContext();
    const headers = { Authorization: await ctx.bearer(CUSTOMER_A.id) };
    await ctx.repos.campaigns.upsertMany(ORG_A.id, SAMPLE_CAMPAIGNS);

    const res = await request(ctx.app).get('/api/v1/org/performance?period=day').set(headers);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      has_google_ads: false,
      includes_samples: true,
      currency: 'USD',
      synced_at: null,
    });
    expect(res.body.buckets).toHaveLength(30);
    expect(res.body.buckets.every((b: { covered: boolean }) => b.covered)).toBe(true);
    expect(res.body.buckets[0].totals.cost_micros).toBeGreaterThan(0);
    expect(res.body.campaigns.map((c: { name: string }) => c.name)).toContain('Brand search');

    // Nothing was written: every other reader of the daily figures still sees none.
    expect(ctx.metricsDaily.size).toBe(0);
    expect(await ctx.repos.metricsDaily.hasAny(ORG_A.id)).toBe(false);
  });

  it('adds them to Google’s stored figures without touching those', async () => {
    const ctx = await createTestContext();
    await ctx.repos.campaigns.upsertMany(ORG_A.id, [
      ...SAMPLE_CAMPAIGNS,
      {
        source: 'google_ads',
        external_id: 'g-1',
        name: 'Search',
        status: 'enabled',
        currency: 'USD',
        daily_budget_micros: 5_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    const google = [...ctx.campaigns.values()].find((c) => c.external_id === 'g-1')!;
    await ctx.repos.metricsDaily.replaceRange(
      ORG_A.id,
      '2026-12-01',
      '2026-12-01',
      [
        {
          campaign_id: google.id,
          date: '2026-12-01',
          impressions: 100,
          clicks: 10,
          cost_micros: 7_000_000,
          conversions: 1,
          conversion_value_micros: 0,
        },
      ],
      '2026-12-02T00:00:00.000Z',
    );

    const service = createPerformanceService(ctx.repos, { now: () => NOON });
    const result = await service.performance(
      {
        id: CUSTOMER_A.id,
        email: CUSTOMER_A.email,
        fullName: null,
        role: 'customer',
        organizationId: ORG_A.id,
        orgRole: 'owner',
      },
      'day',
    );
    expect(result.has_google_ads).toBe(true);
    expect(result.includes_samples).toBe(true);
    const yesterday = result.buckets.find((b) => b.from === '2026-12-01')!;
    expect(yesterday.campaigns.find((c) => c.campaign_id === google.id)!.cost_micros).toBe(
      7_000_000,
    );
    expect(yesterday.totals.cost_micros).toBeGreaterThan(7_000_000);
  });

  it('says nothing about samples when there are none', async () => {
    const ctx = await createTestContext();
    const headers = { Authorization: await ctx.bearer(CUSTOMER_A.id) };
    const res = await request(ctx.app).get('/api/v1/org/performance').set(headers);
    expect(res.body).toMatchObject({ has_google_ads: false, includes_samples: false, buckets: [] });
  });
});

describe('made-up sample figures stay on the Overview', () => {
  it('only the performance service reads them', () => {
    const src = join(__dirname, '..');
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== '__tests__') walk(path);
        } else if (
          entry.name.endsWith('.ts') &&
          readFileSync(path, 'utf8').includes('samplePerformance')
        ) {
          users.push(entry.name);
        }
      }
    };
    walk(src);
    expect(users).toEqual(['performanceService.ts']);
  });
});
