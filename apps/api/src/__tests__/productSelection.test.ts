import { describe, expect, it } from 'vitest';
import type { BusinessSummary, Product, ProductPerformance } from '@adnest/shared';
import { MAX_PRODUCTS_SHOWN, selectProductsForAi } from '../ai/productSelection';

const product = (
  n: number,
  title: string,
  handle: string | null = null,
): Product & { handle: string | null } => ({
  id: `p-${String(n).padStart(3, '0')}`,
  organization_id: 'org',
  source: 'shopify',
  external_id: String(n),
  title,
  status: 'active',
  currency: 'USD',
  price_micros: 1_000_000,
  total_inventory: 10,
  source_updated_at: null,
  synced_at: '2026-11-30T00:00:00Z',
  created_at: '2026-11-30T00:00:00Z',
  handle,
});

/** 100 products named "Item 000" … "Item 099", so their title order is their number order. */
const catalogue = Array.from({ length: 100 }, (_, i) =>
  product(i, `Item ${String(i).padStart(3, '0')}`),
);

const performance = (id: string, extra: Partial<ProductPerformance> = {}): ProductPerformance => ({
  product_id: id,
  title: id,
  units_sold: 1,
  sales_micros: 1,
  cost_micros: null,
  contribution_micros: null,
  margin_pct: null,
  inventory: null,
  days_of_stock: null,
  ad_spend_micros: null,
  contribution_after_ads_micros: null,
  ...extra,
});

const summary = (over: Partial<BusinessSummary>): BusinessSummary => ({
  period: { from: '2026-10-31', to: '2026-11-29', days: 30 },
  has_store: true,
  currency: 'USD',
  orders: 0,
  units_sold: 0,
  product_sales_micros: 0,
  refunded_micros: 0,
  sales_without_cost_micros: 0,
  cost_of_goods_micros: null,
  estimated_contribution_micros: null,
  ad_spend_micros: null,
  ad_currency: null,
  estimated_contribution_after_ads_micros: null,
  unknown_because: null,
  products: [],
  stock_alerts: [],
  advertised_products: [],
  unlinked_product_ad_spend_micros: null,
  product_links: [],
  ...over,
});

const ids = (chosen: Array<{ id: string }>) => chosen.map((p) => p.id);

describe('selectProductsForAi', () => {
  it('without a request or business figures, shows the first 40 by title', () => {
    const chosen = selectProductsForAi({ products: catalogue, request: null, business: null });
    expect(chosen).toHaveLength(MAX_PRODUCTS_SHOWN);
    expect(ids(chosen)).toEqual(catalogue.slice(0, 40).map((p) => p.id));
  });

  it('includes a product the request names, though it sorts past the first 40', () => {
    const chosen = selectProductsForAi({
      products: catalogue,
      request: 'How is ITEM 087 doing?',
      business: null,
    });
    expect(chosen[0]!.id).toBe('p-087');
    expect(chosen).toHaveLength(40);
  });

  it('matches a store handle, with dashes or spaces', () => {
    const products = [...catalogue, product(200, 'The Zebra', 'zebra-wool-scarf')];
    for (const request of ['zebra-wool-scarf ads?', 'advertise the Zebra Wool Scarf']) {
      expect(selectProductsForAi({ products, request, business: null })[0]!.id).toBe('p-200');
    }
  });

  it('treats the request as plain text, not a pattern', () => {
    const products = [...catalogue, product(201, 'Shirt (XL) [blue]*')];
    const chosen = selectProductsForAi({
      products,
      request: 'what about shirt (xl) [blue]*?',
      business: null,
    });
    expect(chosen[0]!.id).toBe('p-201');
    // A request full of pattern characters names nothing and breaks nothing.
    expect(ids(selectProductsForAi({ products, request: '.*(', business: null }))[0]).toBe('p-000');
  });

  it('does not count very short titles as named', () => {
    const products = [product(300, 'Tee'), ...catalogue];
    const chosen = selectProductsForAi({ products, request: 'teenagers', business: null });
    expect(chosen[0]!.id).toBe('p-000');
  });

  it('orders named, advertised, best sellers, running out, then by title', () => {
    const business = summary({
      advertised_products: [performance('p-090', { ad_spend_micros: 5 })],
      product_links: [
        {
          campaign_id: 'c',
          campaign_name: 'C',
          product_id: 'p-080',
          product_title: 'Item 080',
          confidence: 'confirmed',
          evidence: [],
        },
        {
          campaign_id: 'c',
          campaign_name: 'C',
          product_id: 'p-081',
          product_title: 'Item 081',
          confidence: 'likely',
          evidence: [],
        },
      ],
      products: [performance('p-070'), performance('p-071', { days_of_stock: 30 })],
      stock_alerts: [
        {
          product_id: 'p-061',
          product_title: 'Item 061',
          variant_title: 'Default',
          sku: null,
          inventory: 3,
          units_sold: 9,
          days_of_stock: 10,
          level: 'low',
        },
        {
          product_id: 'p-060',
          product_title: 'Item 060',
          variant_title: 'Default',
          sku: null,
          inventory: 0,
          units_sold: 9,
          days_of_stock: null,
          level: 'out',
        },
      ],
    });
    const chosen = ids(
      selectProductsForAi({ products: catalogue, request: 'look at item 099', business }),
    );
    expect(chosen.slice(0, 8)).toEqual([
      'p-099', // named
      'p-090', // own ad spend
      'p-080', // confirmed link ("likely" does not count)
      'p-070', // best sellers
      'p-071',
      'p-060', // sold out
      'p-061', // 10 days left
      'p-000', // then by title
    ]);
    expect(chosen).toHaveLength(40);
    expect(chosen).not.toContain('p-081');
  });

  it('never repeats a product and caps at the limit', () => {
    const business = summary({
      advertised_products: [performance('p-050', { ad_spend_micros: 5 })],
      products: [performance('p-050', { ad_spend_micros: 5, days_of_stock: 2 })],
    });
    const chosen = ids(
      selectProductsForAi({ products: catalogue, request: 'item 050', business, limit: 5 }),
    );
    expect(chosen).toEqual(['p-050', 'p-000', 'p-001', 'p-002', 'p-003']);
    expect(new Set(chosen).size).toBe(chosen.length);
  });

  it('ignores business entries for products not in the catalogue', () => {
    const business = summary({ products: [performance('gone'), performance('p-042')] });
    expect(ids(selectProductsForAi({ products: catalogue, request: null, business }))[0]).toBe(
      'p-042',
    );
  });
});
