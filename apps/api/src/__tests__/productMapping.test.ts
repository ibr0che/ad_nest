import { describe, expect, it } from 'vitest';
import {
  matchProducts,
  productAdSpend,
  productHandleFromUrl,
  type CatalogProduct,
  type CatalogVariant,
} from '../metrics/productMapping';

const products: CatalogProduct[] = [
  {
    id: 'hoodie',
    external_id: 'gid://shopify/Product/111',
    title: 'AirFlex Hoodie',
    handle: 'airflex-hoodie',
  },
  { id: 'mug', external_id: 'gid://shopify/Product/333', title: 'Blue Mug', handle: 'blue-mug' },
  { id: 'cap', external_id: 'gid://shopify/Product/555', title: 'Cap', handle: 'cap' },
];
const variants: CatalogVariant[] = [
  { external_id: 'gid://shopify/ProductVariant/222', product_id: 'hoodie', sku: 'HOOD-M' },
  { external_id: 'gid://shopify/ProductVariant/444', product_id: 'mug', sku: 'SHARED' },
  { external_id: 'gid://shopify/ProductVariant/666', product_id: 'cap', sku: 'shared' },
];
const campaigns = [
  { id: 'shopping', name: 'Shopping - all products' },
  { id: 'search', name: 'Search | Brand' },
];
/** The search campaign, named after a product. */
const NAMED = { id: 'search', name: 'Search | Blue Mug promo' };
const match = (input: Partial<Parameters<typeof matchProducts>[0]>) =>
  matchProducts({ campaigns, products, variants, items: [], landingPages: [], ...input });

describe('product mapping (pure)', () => {
  it("confirms a link when Google's product id names this store's product and its variant", () => {
    const [link, ...rest] = match({
      items: [{ campaign_id: 'shopping', item_id: 'shopify_US_111_222' }],
    });
    expect(rest).toEqual([]);
    expect(link).toMatchObject({
      campaign_id: 'shopping',
      product_id: 'hoodie',
      confidence: 'confirmed',
      item_ids: ['shopify_us_111_222'],
    });
    expect(link!.evidence[0]!.kind).toBe('product_id');
  });

  it('is only likely when the variant is not one of that product’s, and carries no spend', () => {
    // 444 is the mug's variant, not the hoodie's.
    expect(match({ items: [{ campaign_id: 'shopping', item_id: 'shopify_US_111_444' }] })).toEqual([
      expect.objectContaining({ product_id: 'hoodie', confidence: 'likely', item_ids: [] }),
    ]);
  });

  it('ignores a Shopify-style id of a product this store does not have', () => {
    expect(match({ items: [{ campaign_id: 'shopping', item_id: 'shopify_US_999_222' }] })).toEqual(
      [],
    );
  });

  it('confirms a unique SKU, case aside, and is uncertain about a SKU two products share', () => {
    const links = match({
      items: [
        { campaign_id: 'shopping', item_id: 'hood-m' },
        { campaign_id: 'shopping', item_id: 'SHARED' },
      ],
    });
    expect(links.map((l) => [l.product_id, l.confidence, l.item_ids])).toEqual([
      ['hoodie', 'confirmed', ['hood-m']],
      ['cap', 'uncertain', []],
      ['mug', 'uncertain', []],
    ]);
  });

  it('calls a link likely when an ad leads to the product page', () => {
    const links = match({
      landingPages: [
        {
          campaign_id: 'shopping',
          url: 'https://shop.example/en/collections/all/products/AirFlex-Hoodie?variant=1',
        },
        { campaign_id: 'shopping', url: 'https://shop.example/pages/about' },
        { campaign_id: 'shopping', url: 'not a url' },
      ],
    });
    expect(links).toEqual([
      expect.objectContaining({ product_id: 'hoodie', confidence: 'likely', item_ids: [] }),
    ]);
  });

  it('says a campaign name only looks related, and ignores titles too short to mean anything', () => {
    const links = match({ campaigns: [campaigns[0]!, NAMED] });
    // "Cap" is too short; "Blue Mug" is in the search campaign's name.
    expect(links).toEqual([
      expect.objectContaining({
        campaign_id: 'search',
        product_id: 'mug',
        confidence: 'uncertain',
      }),
    ]);
    expect(links[0]!.evidence[0]!.detail).toMatch(/judged from the name only/);
  });

  it('keeps the strongest confidence and every reason, strongest first', () => {
    const [link] = match({
      campaigns: [NAMED],
      items: [{ campaign_id: 'search', item_id: 'shopify_us_333_444' }],
      landingPages: [{ campaign_id: 'search', url: 'https://shop.example/products/blue-mug' }],
    });
    expect(link!.confidence).toBe('confirmed');
    expect(link!.evidence.map((e) => e.kind)).toEqual([
      'product_id',
      'landing_page',
      'campaign_name',
    ]);
  });

  it('never links a campaign or product it was not given', () => {
    expect(match({ items: [{ campaign_id: 'other-org-campaign', item_id: 'hood-m' }] })).toEqual(
      [],
    );
  });

  it('reads product handles from store URLs', () => {
    expect(productHandleFromUrl('https://x.example/products/blue%20mug')).toBe('blue mug');
    expect(productHandleFromUrl('https://x.example/products/')).toBeNull();
    expect(productHandleFromUrl('https://x.example/collections/mugs')).toBeNull();
  });
});

describe('product ad spend (pure)', () => {
  it('adds up spend through confirmed links only, and counts the rest as unlinked', () => {
    const spend = productAdSpend(
      [
        {
          campaign_id: 'shopping',
          product_id: 'hoodie',
          confidence: 'confirmed',
          item_ids: ['hood-m'],
        },
        { campaign_id: 'shopping', product_id: 'mug', confidence: 'likely', item_ids: ['ignored'] },
      ],
      [
        { campaign_id: 'shopping', item_id: 'HOOD-M', cost_micros: 2_000_000 },
        { campaign_id: 'shopping', item_id: 'hood-m', cost_micros: 3_000_000 },
        // Same product id in another campaign: not covered by that campaign's link.
        { campaign_id: 'other', item_id: 'hood-m', cost_micros: 1_000_000 },
        { campaign_id: 'shopping', item_id: 'ignored', cost_micros: 4_000_000 },
      ],
    );
    expect(Object.fromEntries(spend.byProduct)).toEqual({ hoodie: 5_000_000 });
    expect(spend.unlinkedMicros).toBe(5_000_000);
  });
});
