import type { BusinessSummary, Product } from '@adnest/shared';
import { STOCK_ALERT_DAYS } from '../metrics/business';

/** How many products the model is shown; the rest are only counted. */
export const MAX_PRODUCTS_SHOWN = 40;

/**
 * Titles and handles shorter than this are not matched against the owner's words, so a
 * product called "A" or "Tee" is not "named" by every request that happens to contain it.
 */
const MIN_NAME_LENGTH = 4;

type SelectableProduct = Product & { handle?: string | null };

export type ProductSelectionInput<P extends SelectableProduct> = {
  /** Every product of the organization. */
  products: P[];
  /** What the owner typed; null for a full review. Untrusted: plain substring matching only. */
  request: string | null;
  /** The business summary, already worked out by code; null when unavailable. */
  business: BusinessSummary | null;
  limit?: number;
};

/** Lower-cased with runs of whitespace made single spaces, for plain substring matching. */
function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** True when the owner's (normalized) words contain the product's title or handle. */
function namedIn(request: string, product: SelectableProduct): boolean {
  const names = [product.title];
  if (product.handle) names.push(product.handle, product.handle.replace(/-/g, ' '));
  return names.some((name) => {
    const needle = normalize(name);
    return needle.length >= MIN_NAME_LENGTH && request.includes(needle);
  });
}

/**
 * Which products the model is shown, at most `limit` and each once, in this order: products
 * the owner's request names (by title or store handle), products advertised by a campaign
 * (own ad spend, or a confirmed campaign link), best sellers, products running out of stock
 * within STOCK_ALERT_DAYS, then the rest by title. Pure; decided by code, never by a model.
 */
export function selectProductsForAi<P extends SelectableProduct>({
  products,
  request,
  business,
  limit = MAX_PRODUCTS_SHOWN,
}: ProductSelectionInput<P>): P[] {
  const byId = new Map(products.map((product) => [product.id, product]));
  const chosen = new Map<string, P>();
  const add = (id: string | null | undefined) => {
    if (chosen.size >= limit || !id || chosen.has(id)) return;
    const product = byId.get(id);
    if (product) chosen.set(id, product);
  };
  const byTitle = [...products].sort(
    (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
  );

  // 1. Named in the owner's request.
  if (request !== null) {
    const words = normalize(request);
    for (const product of byTitle) if (namedIn(words, product)) add(product.id);
  }

  if (business) {
    // 2. Advertised: own ad spend (biggest first), then any other confirmed campaign link.
    for (const product of business.advertised_products) add(product.product_id);
    for (const product of business.products) {
      if ((product.ad_spend_micros ?? 0) > 0) add(product.product_id);
    }
    for (const link of business.product_links) {
      if (link.confidence === 'confirmed') add(link.product_id);
    }

    // 3. Best sellers, in the summary's own order.
    for (const product of business.products) add(product.product_id);

    // 4. Running out of stock soonest first: sold out, then within STOCK_ALERT_DAYS.
    const runningOut = [
      ...business.stock_alerts.map((alert) => ({
        id: alert.product_id,
        days: alert.level === 'out' ? 0 : alert.days_of_stock,
      })),
      ...business.products.map((product) => ({
        id: product.product_id,
        days: product.days_of_stock,
      })),
    ]
      .filter(
        (entry): entry is { id: string; days: number } =>
          entry.id !== null && entry.days !== null && entry.days <= STOCK_ALERT_DAYS,
      )
      .sort((a, b) => a.days - b.days);
    for (const entry of runningOut) add(entry.id);
  }

  // 5. The rest, by title.
  for (const product of byTitle) add(product.id);

  return [...chosen.values()];
}
