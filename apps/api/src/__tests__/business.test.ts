import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection } from '@adnest/shared';
import { summarizeBusiness, type OrderFacts, type VariantFacts } from '../metrics/business';
import { ADMIN, CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

const PERIOD = { from: '2026-10-30', to: '2026-11-28', days: 30 };

const variant = (id: string, extra: Partial<VariantFacts> = {}): VariantFacts => ({
  external_id: id,
  product_id: `product-${id}`,
  product_title: `Product ${id}`,
  title: 'Default Title',
  sku: `SKU-${id}`,
  unit_cost_micros: 4_000_000,
  inventory_tracked: true,
  inventory_quantity: 100,
  ...extra,
});
const order = (lines: OrderFacts['lines'], extra: Partial<OrderFacts> = {}): OrderFacts => ({
  placed_at: '2026-11-20T10:00:00Z',
  cancelled_at: null,
  test: false,
  currency: 'USD',
  refunded_micros: 0,
  lines,
  ...extra,
});
/** `quantity` units sold at `unit` each, `kept` of them not refunded. */
const line = (variantId: string | null, quantity: number, unit: number, kept = quantity) => ({
  variant_external_id: variantId,
  quantity,
  current_quantity: kept,
  discounted_total_micros: quantity * unit,
});

describe('a store AdNest could not read', () => {
  const base = { hasStore: true, variants: [], adSpend: null, period: PERIOD };

  it('says the orders could not be read, never that there were none', () => {
    const summary = summarizeBusiness({ ...base, orders: [], storeSynced: false });
    expect(summary.unknown_because).toMatch(/orders could not be read/);
    expect(summary.unknown_because).not.toMatch(/no orders in this period/);
    expect(summary.estimated_contribution_micros).toBeNull();
  });

  it('still says there were no orders when the store was read and had none', () => {
    const summary = summarizeBusiness({ ...base, orders: [], storeSynced: true });
    expect(summary.unknown_because).toMatch(/no orders in this period/);
  });
});

describe('the business summary (pure)', () => {
  it('works out sales, cost of goods and contribution before and after ads', () => {
    const summary = summarizeBusiness({
      hasStore: true,
      variants: [variant('a'), variant('b', { unit_cost_micros: 1_000_000 })],
      orders: [
        order([line('a', 2, 10_000_000), line('b', 1, 5_000_000)]),
        // One of three units refunded.
        order([line('a', 3, 10_000_000, 2)], { refunded_micros: 10_000_000 }),
        // Never sales: a test order and a cancelled one.
        order([line('a', 50, 10_000_000)], { test: true }),
        order([line('a', 50, 10_000_000)], { cancelled_at: '2026-11-21T00:00:00Z' }),
      ],
      adSpend: { micros: 12_000_000, currency: 'USD' },
      period: PERIOD,
    });

    // a: 4 kept units at 10 = 40, cost 4 × 4 = 16. b: 1 at 5 = 5, cost 1.
    expect(summary).toMatchObject({
      has_store: true,
      currency: 'USD',
      orders: 2,
      units_sold: 5,
      product_sales_micros: 45_000_000,
      refunded_micros: 10_000_000,
      sales_without_cost_micros: 0,
      cost_of_goods_micros: 17_000_000,
      estimated_contribution_micros: 28_000_000,
      ad_spend_micros: 12_000_000,
      estimated_contribution_after_ads_micros: 16_000_000,
      unknown_because: null,
    });
    expect(summary.products[0]).toEqual({
      product_id: 'product-a',
      title: 'Product a',
      units_sold: 4,
      sales_micros: 40_000_000,
      cost_micros: 16_000_000,
      contribution_micros: 24_000_000,
      margin_pct: 60,
      inventory: 100,
      days_of_stock: 750,
      // No campaign is confirmed to advertise it.
      ad_spend_micros: null,
      contribution_after_ads_micros: null,
    });
    expect(summary.advertised_products).toEqual([]);
    expect(summary.product_links).toEqual([]);
  });

  it("gives a product Google's own spend through confirmed links only", () => {
    const link = (product: string, confidence: 'confirmed' | 'likely' | 'uncertain') => ({
      campaign_id: 'campaign-1',
      campaign_name: 'Shopping',
      product_id: `product-${product}`,
      product_title: `Product ${product}`,
      confidence,
      evidence: ['Because.'],
    });
    const summary = summarizeBusiness({
      hasStore: true,
      variants: [variant('a'), variant('b'), variant('c')],
      orders: [order([line('a', 2, 10_000_000)])],
      adSpend: { micros: 30_000_000, currency: 'USD' },
      period: PERIOD,
      productAds: {
        byProduct: new Map([
          ['product-a', 5_000_000],
          ['product-b', 9_000_000],
          ['product-c', 7_000_000],
        ]),
        unlinkedMicros: 2_000_000,
      },
      links: [link('a', 'confirmed'), link('b', 'confirmed'), link('c', 'likely')],
    });

    // a: sales 20, cost 8, contribution 12, minus its 5 of ads.
    expect(summary.products[0]).toMatchObject({
      product_id: 'product-a',
      ad_spend_micros: 5_000_000,
      contribution_after_ads_micros: 7_000_000,
    });
    // b sold nothing but was advertised; c is only likely, so it carries no spend.
    expect(
      summary.advertised_products.map((p) => [p.product_id, p.ad_spend_micros, p.units_sold]),
    ).toEqual([
      ['product-b', 9_000_000, 0],
      ['product-a', 5_000_000, 2],
    ]);
    expect(summary.unlinked_product_ad_spend_micros).toBe(2_000_000);
    expect(summary.product_links).toHaveLength(3);
  });

  it('gives no product spend when the account spend is unknown or in another currency', () => {
    const base = {
      hasStore: true,
      variants: [variant('a')],
      orders: [order([line('a', 1, 10_000_000)])],
      period: PERIOD,
      productAds: { byProduct: new Map([['product-a', 1_000_000]]), unlinkedMicros: 0 },
      links: [
        {
          campaign_id: 'campaign-1',
          campaign_name: 'Shopping',
          product_id: 'product-a',
          product_title: 'Product a',
          confidence: 'confirmed' as const,
          evidence: [],
        },
      ],
    };
    const unknown = summarizeBusiness({ ...base, adSpend: null });
    expect(unknown.products[0]).toMatchObject({
      ad_spend_micros: null,
      contribution_after_ads_micros: null,
    });
    expect(unknown.unlinked_product_ad_spend_micros).toBeNull();

    const euros = summarizeBusiness({ ...base, adSpend: { micros: 1_000_000, currency: 'EUR' } });
    expect(euros.products[0]).toMatchObject({
      ad_spend_micros: 1_000_000,
      contribution_after_ads_micros: null,
    });
  });

  it('says contribution is unknown, not zero, when a sold item has no cost', () => {
    const summary = summarizeBusiness({
      hasStore: true,
      variants: [variant('a'), variant('b', { unit_cost_micros: null })],
      orders: [order([line('a', 1, 10_000_000), line('b', 1, 8_000_000)])],
      adSpend: { micros: 1_000_000, currency: 'USD' },
      period: PERIOD,
    });

    expect(summary).toMatchObject({
      product_sales_micros: 18_000_000,
      sales_without_cost_micros: 8_000_000,
      cost_of_goods_micros: null,
      estimated_contribution_micros: null,
      estimated_contribution_after_ads_micros: null,
      unknown_because: 'Some items sold have no cost entered in Shopify.',
    });
    expect(summary.products.find((p) => p.product_id === 'product-b')).toMatchObject({
      cost_micros: null,
      contribution_micros: null,
      margin_pct: null,
    });
  });

  it('never subtracts ad spend in another currency', () => {
    const summary = summarizeBusiness({
      hasStore: true,
      variants: [variant('a')],
      orders: [order([line('a', 1, 10_000_000)])],
      adSpend: { micros: 1_000_000, currency: 'EUR' },
      period: PERIOD,
    });
    expect(summary.estimated_contribution_micros).toBe(6_000_000);
    expect(summary.estimated_contribution_after_ads_micros).toBeNull();
    expect(summary.unknown_because).toBe(
      'The store and the Google Ads account use different currencies.',
    );
  });

  it('warns about selling items that are out, or will be within two weeks', () => {
    const summary = summarizeBusiness({
      hasStore: true,
      variants: [
        variant('out', { inventory_quantity: 0 }),
        // 30 sold in 30 days = 1 a day; 5 left = 5 days.
        variant('low', { inventory_quantity: 5 }),
        // 30 a month, 100 left: 100 days. Fine.
        variant('fine', { inventory_quantity: 100 }),
        // Not tracked, or not selling: never an alert.
        variant('untracked', { inventory_tracked: false, inventory_quantity: 0 }),
        variant('idle', { inventory_quantity: 0 }),
      ],
      orders: [
        order([
          line('out', 3, 1_000_000),
          line('low', 30, 1_000_000),
          line('fine', 30, 1_000_000),
          line('untracked', 30, 1_000_000),
        ]),
      ],
      adSpend: null,
      period: PERIOD,
    });

    expect(summary.stock_alerts.map((a) => [a.sku, a.level, a.days_of_stock])).toEqual([
      ['SKU-out', 'out', 0],
      ['SKU-low', 'low', 5],
    ]);
  });

  it('keeps sales of products no longer in the store, with an unknown cost', () => {
    const summary = summarizeBusiness({
      hasStore: true,
      variants: [],
      orders: [order([line(null, 1, 9_000_000)])],
      adSpend: null,
      period: PERIOD,
    });
    expect(summary.products).toEqual([
      expect.objectContaining({
        product_id: null,
        title: 'Products no longer in the store',
        sales_micros: 9_000_000,
        cost_micros: null,
      }),
    ]);
  });

  it('says plainly when there is no store', () => {
    const summary = summarizeBusiness({
      hasStore: false,
      variants: [],
      orders: [],
      adSpend: null,
      period: PERIOD,
    });
    expect(summary).toMatchObject({
      has_store: false,
      orders: 0,
      estimated_contribution_micros: null,
      unknown_because: 'No store is connected.',
    });
  });
});

describe('GET /org/business', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const store = (organizationId: string): Connection => ({
    id: `${organizationId.slice(0, 8)}-0000-4000-8000-0000000000aa`,
    organization_id: organizationId,
    provider: 'shopify',
    status: 'connected',
    external_account_id: 'my-store.myshopify.com',
    account_name: null,
    pending_account_ids: [],
    account_options: [],
    login_account_id: null,
    connected_by: null,
    last_synced_at: null,
    connected_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
  });
  const get = async (userId: string) =>
    request(ctx.app)
      .get('/api/v1/org/business')
      .set({ Authorization: await ctx.bearer(userId) });
  const placeOrder = (organizationId: string, external: string, placedAt: string) =>
    ctx.repos.orders.upsertMany(
      organizationId,
      [
        {
          source: 'shopify',
          external_id: external,
          name: external,
          placed_at: placedAt,
          source_updated_at: placedAt,
          cancelled_at: null,
          test: false,
          currency: 'USD',
          financial_status: 'paid',
          subtotal_micros: 10_000_000,
          total_micros: 10_000_000,
          refunded_micros: 0,
          lines_complete: true,
          lines: [
            {
              external_id: `${external}-line`,
              variant_external_id: null,
              sku: null,
              quantity: 1,
              current_quantity: 1,
              unit_price_micros: 10_000_000,
              discounted_total_micros: 10_000_000,
            },
          ],
        },
      ],
      placedAt,
    );

  beforeEach(async () => {
    ctx = await createTestContext();
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  });

  describe('ad spend', () => {
    const googleAds = (): Connection => ({
      ...store(ORG_A.id),
      id: '11111111-0000-4000-8000-0000000000bb',
      provider: 'google_ads',
      external_account_id: '1000000001',
    });
    const latestSync = async (status: 'succeeded' | 'failed') => {
      const id = await ctx.repos.syncRuns.start({
        organization_id: ORG_A.id,
        connection_id: googleAds().id,
        provider: 'google_ads',
        automatic: true,
        started_at: new Date().toISOString(),
      });
      await ctx.repos.syncRuns.finish(id, {
        status,
        records: 1,
        error: status === 'failed' ? 'The daily figures were not.' : null,
        finished_at: new Date().toISOString(),
      });
    };

    beforeEach(async () => {
      ctx.connections.push(googleAds());
      await ctx.repos.campaigns.upsertMany(ORG_A.id, [
        {
          source: 'google_ads',
          external_id: '11',
          name: 'Search',
          status: 'enabled',
          currency: 'USD',
          daily_budget_micros: 5_000_000,
          spend_month_micros: 0,
          clicks_month: 0,
          conversions_month: 0,
        },
      ]);
    });

    it('is zero, not unknown, when the latest sync read the daily figures and found none', async () => {
      await latestSync('succeeded');
      expect((await get(CUSTOMER_A.id)).body).toMatchObject({
        ad_spend_micros: 0,
        ad_currency: 'USD',
      });
    });

    it('is unknown when the latest sync did not get the daily figures', async () => {
      await latestSync('failed');
      expect((await get(CUSTOMER_A.id)).body.ad_spend_micros).toBeNull();
    });

    it('names the linked campaigns and products, and gives confirmed products their spend', async () => {
      ctx.connections.push(store(ORG_A.id));
      await latestSync('succeeded');
      const today = new Date().toISOString().slice(0, 10);
      await ctx.repos.products.upsertMany(
        ORG_A.id,
        [
          {
            source: 'shopify',
            external_id: 'gid://shopify/Product/1',
            title: 'Blue Mug',
            status: 'active',
            currency: 'USD',
            price_micros: 9_000_000,
            total_inventory: 3,
            source_updated_at: null,
          },
        ],
        new Date().toISOString(),
      );
      const mug = [...ctx.products.values()][0]!;
      await ctx.repos.productVariants.upsertMany(
        ORG_A.id,
        [
          {
            product_id: mug.id,
            external_id: 'gid://shopify/ProductVariant/2',
            title: 'Default Title',
            sku: 'MUG',
            currency: 'USD',
            price_micros: 9_000_000,
            unit_cost_micros: 3_000_000,
            inventory_tracked: true,
            inventory_quantity: 3,
            source_updated_at: null,
          },
        ],
        new Date().toISOString(),
      );
      const search = [...ctx.campaigns.values()][0]!;
      await ctx.repos.productMappings.replaceAll(
        ORG_A.id,
        [
          {
            campaign_id: search.id,
            product_id: mug.id,
            confidence: 'confirmed',
            evidence: [{ kind: 'product_id', detail: 'Google named it.' }],
            item_ids: ['shopify_us_1_2'],
          },
        ],
        new Date().toISOString(),
      );
      await ctx.repos.productMetricsDaily.replaceRange(
        ORG_A.id,
        today,
        today,
        [
          {
            campaign_id: search.id,
            item_id: 'shopify_us_1_2',
            date: today,
            impressions: 10,
            clicks: 2,
            cost_micros: 4_000_000,
            conversions: 0,
            conversion_value_micros: 0,
          },
          {
            campaign_id: search.id,
            item_id: 'unknown-item',
            date: today,
            impressions: 10,
            clicks: 1,
            cost_micros: 1_000_000,
            conversions: 0,
            conversion_value_micros: 0,
          },
        ],
        new Date().toISOString(),
      );

      const { body } = await get(MEMBER_A.id);
      expect(body.product_links).toEqual([
        {
          campaign_id: search.id,
          campaign_name: 'Search',
          product_id: mug.id,
          product_title: 'Blue Mug',
          confidence: 'confirmed',
          evidence: ['Google named it.'],
        },
      ]);
      expect(body.advertised_products).toEqual([
        expect.objectContaining({ title: 'Blue Mug', ad_spend_micros: 4_000_000, units_sold: 0 }),
      ]);
      expect(body.unlinked_product_ad_spend_micros).toBe(1_000_000);
    });
  });

  it('gives any member their own organization’s last 30 days, and nobody else’s', async () => {
    ctx.connections.push(store(ORG_A.id));
    const today = new Date().toISOString().slice(0, 10);
    await placeOrder(ORG_A.id, 'recent', `${today}T00:30:00Z`);
    await placeOrder(ORG_A.id, 'old', '2020-01-01T00:00:00Z');
    await placeOrder('22222222-2222-4222-8222-222222222222', 'other-org', `${today}T00:30:00Z`);

    const res = await get(MEMBER_A.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      has_store: true,
      orders: 1,
      product_sales_micros: 10_000_000,
    });

    const other = await get(CUSTOMER_B.id);
    expect(other.body).toMatchObject({ has_store: false, orders: 0 });
    expect((await get(ADMIN.id)).status).toBe(403);
    expect((await request(ctx.app).get('/api/v1/org/business')).status).toBe(401);
    expect((await get(CUSTOMER_A.id)).body.orders).toBe(1);
  });
});
