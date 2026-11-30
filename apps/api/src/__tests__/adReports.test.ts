import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  decimalToMicros,
  normalizeNumber,
  parseAdReport,
  parseCsv,
  readDate,
  readHeader,
} from '../reports/adReportCsv';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createTestContext,
} from './helpers';

const TODAY = '2026-11-30';

const META = [
  'Campaign name,Day,Amount spent (USD),Impressions,Link clicks,Results,Purchases conversion value',
  'Winter Boots,2026-11-01,12.50,1000,40,2,90.00',
  'Winter Boots,2026-11-02,"1,234.56",2000,50,,',
  'Gloves,2026-11-01,3,300,5,0,0',
  ',,"1,250.06",3300,95,2,90',
].join('\n');

const TIKTOK = [
  'Campaign name,By Day,Cost,Currency,Impressions,Clicks (destination),Conversions',
  'Spring Sale,2026-11-03 00:00:00,10.00,EUR,500,20,1',
].join('\r\n');

describe('reading ad reports (pure)', () => {
  it('splits quoted CSV with commas inside cells and picks the delimiter', () => {
    expect(parseCsv('a,b\n"x, y",2\n').rows).toEqual([
      ['a', 'b'],
      ['x, y', '2'],
    ]);
    expect(parseCsv('a;b;c\n1;2;3').delimiter).toBe(';');
    expect(parseCsv('﻿a,"say ""hi"""\n').rows).toEqual([['a', 'say "hi"']]);
  });

  it('reads headers, numbers, money and dates without guessing', () => {
    expect(readHeader('Amount spent (USD)')).toEqual({ name: 'amount spent', currency: 'USD' });
    expect(readHeader('Clicks (all)')).toEqual({ name: 'clicks (all)', currency: null });
    expect(normalizeNumber('$1,234.50', false)).toBe('1234.50');
    expect(normalizeNumber('1.234,50', false)).toBe('1234.50');
    expect(normalizeNumber('1.234,50', true)).toBe('1234.50');
    expect(normalizeNumber('12,5', false)).toBe('12.5');
    expect(normalizeNumber('1,23,4', false)).toBeNull();
    expect(normalizeNumber('n/a', false)).toBeNull();
    expect(decimalToMicros('1234.5')).toBe(1_234_500_000);
    expect(decimalToMicros('0.0000005')).toBe(1);
    expect(readDate('2026-11-03 00:00:00')).toBe('2026-11-03');
    expect(readDate('2026/2/30')).toBeNull();
    expect(readDate('11/03/2026')).toBeNull();
  });

  it('reads a Meta export: currency from the header, totals line skipped, empty cells as 0', () => {
    const result = parseAdReport({ platform: 'meta_ads', csv: META, today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { report } = result;
    expect(report.currency).toBe('USD');
    expect(report.date_from).toBe('2026-11-01');
    expect(report.date_to).toBe('2026-11-02');
    expect(report.campaigns).toBe(2);
    expect(report.days).toBe(3);
    expect(report.conversion_column).toBe('Results');
    expect(report.skipped).toEqual([{ line: 5, reason: 'no campaign name (a total line)' }]);
    expect(report.totals).toEqual({
      cost_micros: 1_250_060_000,
      impressions: 3300,
      clicks: 95,
      conversions: 2,
      conversion_value_micros: 90_000_000,
    });
  });

  it('reads a TikTok export with a currency column; missing columns stay unknown', () => {
    const result = parseAdReport({ platform: 'tiktok_ads', csv: TIKTOK, today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.currency).toBe('EUR');
    expect(result.report.rows).toEqual([
      {
        campaign_name: 'Spring Sale',
        date: '2026-11-03',
        cost_micros: 10_000_000,
        impressions: 500,
        clicks: 20,
        conversions: 1,
        conversion_value_micros: null,
      },
    ]);
  });

  it('adds up several rows for one campaign and day (ad set or ad level)', () => {
    const csv = 'Campaign name,Day,Amount spent (USD)\nA,2026-11-01,1\nA,2026-11-01,2.5\n';
    const result = parseAdReport({ platform: 'meta_ads', csv, today: TODAY });
    expect(result.ok && result.report.rows).toEqual([
      {
        campaign_name: 'A',
        date: '2026-11-01',
        cost_micros: 3_500_000,
        impressions: null,
        clicks: null,
        conversions: null,
        conversion_value_micros: null,
      },
    ]);
  });

  it('refuses what it cannot read honestly', () => {
    const refuse = (csv: string, currency?: string) => {
      const result = parseAdReport({ platform: 'meta_ads', csv, currency, today: TODAY });
      return result.ok ? null : result.problem;
    };
    expect(refuse('Name,Spend\nA,1')).toMatch(/campaign name and amount spent/);
    expect(refuse('Campaign name,Amount spent (USD)\nA,1')).toMatch(/not split by day/);
    expect(refuse('Campaign name,Day,Amount spent\nA,2026-11-01,1')).toMatch(
      /does not say its currency/,
    );
    expect(refuse('Campaign name,Day,Amount spent (USD)\nA,2026-11-01,1', 'EUR')).toMatch(
      /is in USD, not EUR/,
    );
    expect(
      refuse('Campaign name,Day,Cost,Currency\nA,2026-11-01,1,USD\nB,2026-11-01,1,EUR'),
    ).toMatch(/mixes currencies/);
    expect(refuse('Campaign name,Day,Amount spent (USD)\nA,03/11/2026,1')).toMatch(
      /not in the form 2026-11-30/,
    );
    expect(refuse('Campaign name,Day,Amount spent (USD)\nA,2025-01-01,1\nA,2026-11-01,1')).toMatch(
      /at most a year/,
    );
  });

  it('uses the owner’s currency only when the report has none', () => {
    const result = parseAdReport({
      platform: 'meta_ads',
      csv: 'Campaign name,Day,Amount spent\nA,2026-11-01,1',
      currency: 'GBP',
      today: TODAY,
    });
    expect(result.ok && result.report.currency).toBe('GBP');
  });

  it('accepts Meta’s reporting starts / ends columns when each row is one day', () => {
    const daily = parseAdReport({
      platform: 'meta_ads',
      csv: 'Reporting starts,Reporting ends,Campaign name,Amount spent (USD)\n2026-11-01,2026-11-01,A,1\n2026-11-01,2026-11-07,B,5',
      today: TODAY,
    });
    expect(daily.ok && daily.report.days).toBe(1);
    expect(daily.ok && daily.report.skipped[0]?.reason).toBe('the row covers more than one day');
  });

  it('skips future dates and figures that are not numbers', () => {
    const result = parseAdReport({
      platform: 'meta_ads',
      csv: 'Campaign name,Day,Amount spent (USD)\nA,2026-12-25,1\nA,2026-11-01,lots\nA,2026-11-02,4',
      today: TODAY,
    });
    expect(result.ok && result.report.skipped.map((s) => s.reason)).toEqual([
      'the date is in the future',
      'a figure is not a number',
    ]);
  });
});

describe('ad report routes', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  beforeEach(async () => {
    ctx = await createTestContext();
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  });

  const upload = async (userId: string, body: Record<string, unknown>) =>
    request(ctx.app)
      .post('/api/v1/org/ad-reports')
      .set('Authorization', await ctx.bearer(userId))
      .send({ platform: 'meta_ads', file_name: 'meta.csv', csv: META, ...body });

  it('previews without saving anything', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/org/ad-reports/preview')
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id))
      .send({ platform: 'meta_ads', file_name: 'meta.csv', csv: META });
    expect(res.status).toBe(200);
    expect(res.body.campaigns).toBe(2);
    expect(res.body.rows).toBeUndefined();
    expect(ctx.adReportDays).toHaveLength(0);
    expect(ctx.auditEntries.filter((e) => e.action === 'ad_report.uploaded')).toHaveLength(0);
  });

  it('saves for an owner, audits without figures, and members can read it', async () => {
    const res = await upload(CUSTOMER_A.id, {});
    expect(res.status).toBe(201);
    expect(res.body.upload.campaigns).toBe(2);
    expect(ctx.adReportDays).toHaveLength(3);
    const entry = ctx.auditEntries.find((e) => e.action === 'ad_report.uploaded');
    expect(entry?.metadata).toEqual({
      platform: 'meta_ads',
      file_name: 'meta.csv',
      date_from: '2026-11-01',
      date_to: '2026-11-02',
      campaigns: 2,
      days: 3,
      skipped: 1,
    });

    const list = await request(ctx.app)
      .get('/api/v1/org/ad-reports')
      .set('Authorization', await ctx.bearer(MEMBER_A.id));
    expect(list.status).toBe(200);
    const meta = list.body.platforms.find((p: { platform: string }) => p.platform === 'meta_ads');
    expect(meta.currency).toBe('USD');
    expect(meta.period).toEqual({ from: '2026-11-01', to: '2026-11-02' });
    expect(meta.totals.cost_micros).toBe(1_250_060_000);
    expect(meta.campaigns.map((c: { name: string }) => c.name)).toEqual(['Winter Boots', 'Gloves']);
    expect(meta.uploads).toHaveLength(1);
    const tiktok = list.body.platforms.find(
      (p: { platform: string }) => p.platform === 'tiktok_ads',
    );
    expect(tiktok).toMatchObject({ currency: null, totals: null, campaigns: [], uploads: [] });
  });

  it('replaces the days a new report covers and keeps the others', async () => {
    await upload(CUSTOMER_A.id, {});
    await upload(CUSTOMER_A.id, {
      file_name: 'fix.csv',
      csv: 'Campaign name,Day,Amount spent (USD)\nWinter Boots,2026-11-02,5\n',
    });
    const days = ctx.adReportDays.map((d) => `${d.campaign_name} ${d.date} ${d.cost_micros}`);
    expect(days.sort()).toEqual([
      'Gloves 2026-11-01 3000000',
      'Winter Boots 2026-11-01 12500000',
      'Winter Boots 2026-11-02 5000000',
    ]);

    // The correction had no clicks column: a total over only the known days would
    // understate, so the period's clicks are unknown. Spend is known for every day.
    const list = await request(ctx.app)
      .get('/api/v1/org/ad-reports')
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id));
    const meta = list.body.platforms.find((p: { platform: string }) => p.platform === 'meta_ads');
    expect(meta.totals).toMatchObject({ cost_micros: 20_500_000, clicks: null, impressions: null });
    const gloves = meta.campaigns.find((c: { name: string }) => c.name === 'Gloves');
    expect(gloves).toMatchObject({ clicks: 5, impressions: 300 });
  });

  it('refuses a report in another currency than the stored one', async () => {
    await upload(CUSTOMER_A.id, {});
    const res = await upload(CUSTOMER_A.id, {
      csv: 'Campaign name,Day,Amount spent (EUR)\nA,2026-11-05,1',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/in USD, and this one is in EUR/);
  });

  it('answers 400 with the reason when the report cannot be read', async () => {
    const res = await upload(CUSTOMER_A.id, { csv: 'Name,Spend\nA,1' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/campaign name and amount spent/);
  });

  it('lets only owners upload or remove, and keeps organizations apart', async () => {
    expect((await upload(MEMBER_A.id, {})).status).toBe(403);
    expect((await upload(ADMIN.id, {})).status).toBe(403);
    await upload(CUSTOMER_A.id, {});

    const other = await request(ctx.app)
      .get('/api/v1/org/ad-reports')
      .set('Authorization', await ctx.bearer(CUSTOMER_B.id));
    expect(other.body.platforms.every((p: { totals: unknown }) => p.totals === null)).toBe(true);

    const memberRemove = await request(ctx.app)
      .delete('/api/v1/org/ad-reports/meta_ads')
      .set('Authorization', await ctx.bearer(MEMBER_A.id));
    expect(memberRemove.status).toBe(403);
    // Another organization's owner removing "meta_ads" only touches their own.
    await request(ctx.app)
      .delete('/api/v1/org/ad-reports/meta_ads')
      .set('Authorization', await ctx.bearer(CUSTOMER_B.id));
    expect(ctx.adReportDays.every((d) => d.organization_id === ORG_A.id)).toBe(true);
    expect(ctx.adReportDays).toHaveLength(3);

    const removed = await request(ctx.app)
      .delete('/api/v1/org/ad-reports/meta_ads')
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id));
    expect(removed.status).toBe(204);
    expect(ctx.adReportDays).toHaveLength(0);
    expect(ctx.adReportUploads).toHaveLength(0);
    expect(
      ctx.auditEntries.find(
        (e) => e.action === 'ad_report.removed' && e.organization_id === ORG_B.id,
      ),
    ).toBeDefined();
  });

  it('refuses an unknown platform and a file over the size limit', async () => {
    expect((await upload(CUSTOMER_A.id, { platform: 'snapchat_ads' })).status).toBe(400);
    const big = 'x'.repeat(3_000_001);
    expect((await upload(CUSTOMER_A.id, { csv: big })).status).toBe(400);
  });
});
