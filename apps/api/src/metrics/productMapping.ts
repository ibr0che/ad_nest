/**
 * Which Google Ads campaigns advertise which store products, worked out by code from
 * evidence, never by the AI. Pure: no I/O.
 *
 * Evidence, strongest first, and the confidence each gives:
 * - `confirmed`: Google reported a product id (Shopping / Performance Max product figures)
 *   that names one of this store's products: either Shopify's own form
 *   `shopify_<country>_<productId>_<variantId>` with a product and variant that both
 *   belong to this store, or exactly one of the store's SKUs. Only these links carry
 *   money: the product's spend is Google's own figure for that product id.
 *   Shopify's id form is not in Shopify's documentation (checked 2026-11-28); it is relied
 *   on only when both numbers match this store's product and that product's variant, which
 *   does not happen by chance with Shopify's 13-digit ids.
 * - `likely`: the product id names this store's product but a variant the store no longer
 *   has; or one of the campaign's ads leads to the product's page (`/products/<handle>`).
 *   An ad's page shows what it promotes, but a campaign may promote more than one product,
 *   so no spend is assigned.
 * - `uncertain`: the campaign's name contains the product's title. Judged from a name only:
 *   shown as "looks related", never used for a decision.
 */

export const LINK_CONFIDENCES = ['confirmed', 'likely', 'uncertain'] as const;
export type LinkConfidence = (typeof LINK_CONFIDENCES)[number];

export type LinkEvidenceKind = 'product_id' | 'sku' | 'landing_page' | 'campaign_name';

/** One reason for a link, in words a business owner can check. */
export type LinkEvidence = { kind: LinkEvidenceKind; detail: string };

export type ProductLink = {
  campaign_id: string;
  product_id: string;
  confidence: LinkConfidence;
  /** Strongest first, at most MAX_EVIDENCE. */
  evidence: LinkEvidence[];
  /** Google's product ids that confirm the link; their spend is this product's. */
  item_ids: string[];
};

export type CatalogProduct = {
  /** AdNest's id. */
  id: string;
  /** Shopify's global id, e.g. gid://shopify/Product/123. */
  external_id: string;
  title: string;
  handle: string | null;
};

export type CatalogVariant = {
  /** Shopify's global id, e.g. gid://shopify/ProductVariant/456. */
  external_id: string;
  /** AdNest's id of its product. */
  product_id: string;
  sku: string | null;
};

/** A product id Google reported for a campaign (lower-cased by `normalizeItemId`). */
export type AdItem = { campaign_id: string; item_id: string };
export type LandingPage = { campaign_id: string; url: string };
export type CampaignFacts = { id: string; name: string };

const MAX_EVIDENCE = 5;
/** Shorter SKUs and titles match too much by accident. */
const MIN_SKU_LENGTH = 3;
const MIN_TITLE_LENGTH = 4;
const SHOPIFY_ITEM_ID = /^shopify_[a-z]{2,3}_(\d+)_(\d+)$/;
const RANK: Record<LinkConfidence, number> = { confirmed: 0, likely: 1, uncertain: 2 };

/** Google may change the case of product ids; compare them lower-cased and trimmed. */
export const normalizeItemId = (itemId: string) => itemId.trim().toLowerCase();

/** The number at the end of a Shopify global id, or null. */
export const shopifyNumericId = (gid: string): string | null => /\/(\d+)$/.exec(gid)?.[1] ?? null;

/** Lower-case words only, for comparing names. */
const words = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The product handle in a store URL ("/products/<handle>", also under a collection or language). */
export function productHandleFromUrl(url: string): string | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const parts = path.split('/').filter(Boolean);
  const at = parts.lastIndexOf('products');
  const handle = at >= 0 ? parts[at + 1] : undefined;
  if (!handle) return null;
  try {
    return decodeURIComponent(handle).toLowerCase();
  } catch {
    return null;
  }
}

const shortUrl = (url: string) => (url.length > 200 ? `${url.slice(0, 197)}...` : url);

export function matchProducts(input: {
  campaigns: CampaignFacts[];
  products: CatalogProduct[];
  variants: CatalogVariant[];
  items: AdItem[];
  landingPages: LandingPage[];
}): ProductLink[] {
  const campaigns = new Map(input.campaigns.map((c) => [c.id, c]));
  const productByNumericId = new Map<string, CatalogProduct>();
  for (const product of input.products) {
    const numeric = shopifyNumericId(product.external_id);
    if (numeric) productByNumericId.set(numeric, product);
  }
  const productById = new Map(input.products.map((p) => [p.id, p]));
  const variantProduct = new Map<string, string>();
  const skuProducts = new Map<string, Set<string>>();
  for (const variant of input.variants) {
    const numeric = shopifyNumericId(variant.external_id);
    if (numeric) variantProduct.set(numeric, variant.product_id);
    const sku = variant.sku?.trim().toLowerCase();
    if (sku && sku.length >= MIN_SKU_LENGTH) {
      const set = skuProducts.get(sku) ?? new Set<string>();
      set.add(variant.product_id);
      skuProducts.set(sku, set);
    }
  }
  const productByHandle = new Map<string, CatalogProduct>();
  for (const product of input.products) {
    if (product.handle) productByHandle.set(product.handle.toLowerCase(), product);
  }

  const links = new Map<string, ProductLink>();
  const add = (
    campaignId: string,
    productId: string,
    confidence: LinkConfidence,
    evidence: LinkEvidence,
    itemId?: string,
  ) => {
    if (!campaigns.has(campaignId) || !productById.has(productId)) return;
    const key = `${campaignId}|${productId}`;
    const link = links.get(key) ?? {
      campaign_id: campaignId,
      product_id: productId,
      confidence,
      evidence: [],
      item_ids: [],
    };
    if (RANK[confidence] < RANK[link.confidence]) link.confidence = confidence;
    if (!link.evidence.some((e) => e.kind === evidence.kind && e.detail === evidence.detail)) {
      link.evidence.push(evidence);
    }
    if (itemId && !link.item_ids.includes(itemId)) link.item_ids.push(itemId);
    links.set(key, link);
  };

  for (const { campaign_id: campaignId, item_id: raw } of input.items) {
    const itemId = normalizeItemId(raw);
    const shopify = SHOPIFY_ITEM_ID.exec(itemId);
    if (shopify) {
      const product = productByNumericId.get(shopify[1]!);
      if (!product) continue;
      if (variantProduct.get(shopify[2]!) === product.id) {
        add(
          campaignId,
          product.id,
          'confirmed',
          {
            kind: 'product_id',
            detail: `Google reported spend on product id "${itemId}" in this campaign; it names this product and one of its variants in your store.`,
          },
          itemId,
        );
      } else {
        add(campaignId, product.id, 'likely', {
          kind: 'product_id',
          detail: `Google reported product id "${itemId}" in this campaign; it names this product, but a variant your store no longer has.`,
        });
      }
      continue;
    }
    const owners = skuProducts.get(itemId);
    if (!owners) continue;
    if (owners.size === 1) {
      add(
        campaignId,
        [...owners][0]!,
        'confirmed',
        {
          kind: 'sku',
          detail: `Google reported spend on product id "${itemId}" in this campaign; it is this product's SKU in your store.`,
        },
        itemId,
      );
    } else {
      for (const productId of owners) {
        add(campaignId, productId, 'uncertain', {
          kind: 'sku',
          detail: `Google reported product id "${itemId}", which is the SKU of more than one product in your store.`,
        });
      }
    }
  }

  for (const { campaign_id: campaignId, url } of input.landingPages) {
    const handle = productHandleFromUrl(url);
    const product = handle ? productByHandle.get(handle) : undefined;
    if (!product) continue;
    add(campaignId, product.id, 'likely', {
      kind: 'landing_page',
      detail: `An ad in this campaign leads to ${shortUrl(url)}, this product's page.`,
    });
  }

  for (const campaign of input.campaigns) {
    const name = ` ${words(campaign.name)} `;
    for (const product of input.products) {
      const title = words(product.title);
      if (title.length < MIN_TITLE_LENGTH || !name.includes(` ${title} `)) continue;
      add(campaign.id, product.id, 'uncertain', {
        kind: 'campaign_name',
        detail:
          'The campaign name contains this product’s title. This is judged from the name only.',
      });
    }
  }

  const order: LinkEvidenceKind[] = ['product_id', 'sku', 'landing_page', 'campaign_name'];
  return [...links.values()]
    .map((link) => ({
      ...link,
      evidence: link.evidence
        .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
        .slice(0, MAX_EVIDENCE),
      item_ids: link.item_ids.sort(),
    }))
    .sort(
      (a, b) =>
        RANK[a.confidence] - RANK[b.confidence] ||
        a.campaign_id.localeCompare(b.campaign_id) ||
        a.product_id.localeCompare(b.product_id),
    );
}

/** One product id's figures in one campaign on one day. Money in micros; `date` yyyy-mm-dd. */
export type ProductDay = {
  campaign_id: string;
  item_id: string;
  date: string;
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
  conversion_value_micros: number;
};

/**
 * Each product's ad spend from Google's own product figures, through confirmed links only,
 * and the product-level spend no confirmed link explains.
 */
export function productAdSpend(
  links: Pick<ProductLink, 'campaign_id' | 'product_id' | 'confidence' | 'item_ids'>[],
  days: Pick<ProductDay, 'campaign_id' | 'item_id' | 'cost_micros'>[],
): { byProduct: Map<string, number>; unlinkedMicros: number } {
  const owner = new Map<string, string>();
  for (const link of links) {
    if (link.confidence !== 'confirmed') continue;
    for (const itemId of link.item_ids) owner.set(`${link.campaign_id}|${itemId}`, link.product_id);
  }
  const byProduct = new Map<string, number>();
  let unlinkedMicros = 0;
  for (const day of days) {
    const productId = owner.get(`${day.campaign_id}|${normalizeItemId(day.item_id)}`);
    if (productId) byProduct.set(productId, (byProduct.get(productId) ?? 0) + day.cost_micros);
    else unlinkedMicros += day.cost_micros;
  }
  return { byProduct, unlinkedMicros };
}
