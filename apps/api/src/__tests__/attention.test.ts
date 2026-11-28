import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection, StockAlert } from '@adnest/shared';
import { findAttention } from '../metrics/attention';
import type { DailyMetrics } from '../repositories/types';
import { ADMIN, CUSTOMER_A, MEMBER_A, ORG_A, createTestContext } from './helpers';

const TODAY = '2026-11-28';
const connection = (
  provider: Connection['provider'],
  status: Connection['status'] = 'connected',
) => ({ id: `${provider}-id`, provider, status, external_account_id: 'x' });
const day = (campaignId: string, date: string, extra: Partial<DailyMetrics> = {}) => ({
  campaign_id: campaignId,
  date,
  impressions: 100,
  clicks: 5,
  cost_micros: 2_000_000,
  conversions: 0,
  conversion_value_micros: 0,
  ...extra,
});
const alert = (level: 'out' | 'low', extra: Partial<StockAlert> = {}): StockAlert => ({
  product_id: 'p1',
  product_title: 'Blue Mug',
  variant_title: 'Default Title',
  sku: 'MUG',
  inventory: level === 'out' ? 0 : 3,
  units_sold: 12,
  days_of_stock: level === 'out' ? 0 : 7.4,
  level,
  ...extra,
});
const base = {
  isOwner: true,
  connections: [],
  latestRuns: [],
  waitingApprovals: 0,
  stockAlerts: [],
  campaigns: [
    { id: 'search', name: 'Search', currency: 'USD' },
    { id: 'brand', name: 'Brand', currency: 'USD' },
  ],
  daily: [],
  today: TODAY,
};

describe('what needs attention (pure)', () => {
  it('says nothing when nothing is wrong', () => {
    expect(findAttention(base)).toEqual([]);
  });

  it('puts broken connections first, then sold out, approvals, low stock', () => {
    const items = findAttention({
      ...base,
      waitingApprovals: 2,
      stockAlerts: [alert('low', { variant_title: 'Large' }), alert('out')],
      connections: [connection('google_ads', 'error'), connection('shopify')],
      latestRuns: [
        { connection_id: 'shopify-id', status: 'failed', error: 'Shopify could not be reached.' },
        // A broken connection's failed run is not said twice.
        { connection_id: 'google_ads-id', status: 'failed', error: 'Expired.' },
      ],
    });
    expect(items.map((i) => [i.kind, i.severity, i.title, i.review])).toEqual([
      [
        'connection_needs_reconnect',
        'urgent',
        'Google Ads needs to be connected again',
        'connections',
      ],
      ['sync_failed', 'urgent', 'The last Shopify sync failed', 'connections'],
      ['sold_out', 'urgent', 'Blue Mug is sold out', 'products'],
      ['approvals_waiting', 'warning', '2 changes are waiting for your decision', 'approvals'],
      ['running_low', 'warning', 'Blue Mug (Large) is running low', 'products'],
    ]);
    expect(items[1]!.detail).toBe('Shopify could not be reached.');
    expect(items[4]!.detail).toBe('3 units left, about 7 days at the current rate.');
  });

  it('tells a member an owner has to act', () => {
    const items = findAttention({
      ...base,
      isOwner: false,
      waitingApprovals: 1,
      connections: [connection('shopify', 'error')],
    });
    expect(items[0]!.detail).toMatch(/An owner needs to connect it again/);
    expect(items[1]!.title).toBe('1 change is waiting for an owner');
  });

  it('names a campaign that spent a week with enough clicks and no conversions', () => {
    const items = findAttention({
      ...base,
      daily: [
        // Search: 4 days × 6 clicks = 24 clicks, $8, no conversions, in the last 7 days.
        ...['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-27'].map((d) =>
          day('search', d, { clicks: 6 }),
        ),
        // Today is not over, so it does not count.
        day('search', TODAY, { clicks: 50, conversions: 3 }),
        // Brand converts, so the account does record conversions.
        day('brand', '2026-11-25', { clicks: 40, conversions: 2 }),
      ],
    });
    expect(items).toEqual([
      {
        kind: 'spend_without_conversions',
        severity: 'warning',
        title: 'Search spent $8.00 with no conversions',
        detail: '24 clicks from 2026-11-21 to 2026-11-27, and no sales or leads recorded.',
        review: 'campaigns',
      },
    ]);
  });

  it('does not judge a campaign on too few clicks', () => {
    const items = findAttention({
      ...base,
      daily: [
        day('search', '2026-11-25', { clicks: 19 }),
        day('brand', '2026-11-25', { conversions: 1 }),
      ],
    });
    expect(items).toEqual([]);
  });

  it('says once that no conversions are recorded at all, instead of naming every campaign', () => {
    const items = findAttention({
      ...base,
      daily: [
        day('search', '2026-11-25', { clicks: 40 }),
        day('brand', '2026-11-10', { clicks: 40, cost_micros: 3_000_000 }),
      ],
    });
    expect(items).toEqual([
      expect.objectContaining({
        kind: 'no_conversions_recorded',
        title: 'No conversions recorded in the last 30 days',
      }),
    ]);
    expect(items[0]!.detail).toMatch(/spent \$5\.00 .*Conversion tracking may not be set up/);
  });
});

describe('GET /org/attention', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const get = async (userId: string) =>
    request(ctx.app)
      .get('/api/v1/org/attention')
      .set({ Authorization: await ctx.bearer(userId) });

  beforeEach(async () => {
    ctx = await createTestContext();
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  });

  it('gives any member their own organization’s list', async () => {
    await ctx.repos.campaigns.upsertMany(ORG_A.id, [
      {
        source: 'sample',
        external_id: 's-1',
        name: 'Sample',
        status: 'enabled',
        currency: 'USD',
        daily_budget_micros: 5_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    const campaign = [...ctx.campaigns.values()][0]!;
    await ctx.repos.approvals.create({
      organization_id: ORG_A.id,
      campaign_id: campaign.id,
      campaign_name: campaign.name,
      kind: 'campaign.set_status',
      proposed: { status: 'paused' },
      previous: { status: 'enabled', currency: 'USD', daily_budget_micros: 5_000_000 },
      note: null,
      source: 'person',
      reason: null,
      evidence: null,
      requested_by: CUSTOMER_A.id,
    });

    const res = await get(MEMBER_A.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      count: 1,
      items: [
        expect.objectContaining({
          kind: 'approvals_waiting',
          title: '1 change is waiting for an owner',
        }),
      ],
    });
    expect((await get(CUSTOMER_A.id)).body.items[0].title).toBe(
      '1 change is waiting for your decision',
    );
  });

  it('is refused to admins', async () => {
    expect((await get(ADMIN.id)).status).toBe(403);
  });
});
