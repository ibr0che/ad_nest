/**
 * The business side, calculated by code from the synced copies: what the store sold, what
 * the goods cost, what was spent on ads, and which products are running out. Pure: no I/O.
 *
 * Honesty rules (the product's, and CLAUDE.md's):
 * - "Contribution" is sales minus the cost of the goods sold (and minus ad spend after ads).
 *   It is an estimate, not profit: shipping, payment fees and other costs are not known.
 * - A figure is null (unknown) when what it needs is missing: a sold item with no cost
 *   entered in the store, or ad spend in a different currency from the store's. Never 0.
 * - Unit costs are today's, from the store; Shopify gives no cost at the time of sale.
 */
import type {
  BusinessSummary,
  Product,
  ProductLink,
  ProductPerformance,
  StockAlert,
} from '@adnest/shared';

/** A variant as needed here. */
export type VariantFacts = {
  external_id: string;
  product_id: string;
  product_title: string;
  title: string;
  sku: string | null;
  unit_cost_micros: number | null;
  inventory_tracked: boolean | null;
  inventory_quantity: number | null;
};

/** An order as needed here, with its lines. */
export type OrderFacts = {
  placed_at: string;
  cancelled_at: string | null;
  test: boolean;
  currency: string;
  refunded_micros: number;
  lines: Array<{
    variant_external_id: string | null;
    quantity: number;
    current_quantity: number;
    discounted_total_micros: number | null;
  }>;
};

/** A variant is "low" when it will sell out within this many days at its selling rate. */
export const STOCK_ALERT_DAYS = 14;
const MAX_PRODUCTS = 10;
const MAX_ALERTS = 10;
const MAX_LINKS = 50;

const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/**
 * Products that sold in the period and that no campaign advertises, best seller first: what
 * Autopilot may write a campaign plan for. Left out: a product any campaign is linked to
 * (whatever the confidence, so a second campaign is never planned for the same product), one
 * that is sold out or about to be, one that loses money on its own, and the products in
 * `skip` (planned for recently).
 */
export function unadvertisedBestSellers(
  summary: Pick<BusinessSummary, 'products' | 'product_links' | 'stock_alerts'>,
  skip: Iterable<string | null>,
): Array<{ product_id: string; title: string; units_sold: number }> {
  const taken = new Set<string>([...skip].filter((id): id is string => id !== null));
  for (const link of summary.product_links) taken.add(link.product_id);
  for (const alert of summary.stock_alerts) taken.add(alert.product_id);
  return summary.products
    .filter(
      (product) =>
        product.product_id !== null &&
        product.units_sold > 0 &&
        !taken.has(product.product_id) &&
        (product.contribution_micros === null || product.contribution_micros >= 0),
    )
    .sort((a, b) => b.units_sold - a.units_sold || b.sales_micros - a.sales_micros)
    .map((product) => ({
      product_id: product.product_id!,
      title: product.title,
      units_sold: product.units_sold,
    }));
}

/**
 * The store's other products Autopilot may plan a campaign for when no best seller is left:
 * active, in stock, advertised by no campaign and not in `skip`. One that sold at a loss or
 * is running out is left out, as for the best sellers.
 */
export function unadvertisedProducts(
  summary: Pick<BusinessSummary, 'products' | 'product_links' | 'stock_alerts'>,
  catalog: ReadonlyArray<Pick<Product, 'id' | 'title' | 'status' | 'total_inventory'>>,
  skip: Iterable<string | null>,
): Array<{ product_id: string; title: string }> {
  const taken = new Set<string | null>(skip);
  for (const link of summary.product_links) taken.add(link.product_id);
  for (const alert of summary.stock_alerts) taken.add(alert.product_id);
  for (const product of summary.products) {
    if (product.contribution_micros !== null && product.contribution_micros < 0)
      taken.add(product.product_id);
  }
  return catalog
    .filter(
      (product) =>
        product.status === 'active' &&
        (product.total_inventory === null || product.total_inventory > 0) &&
        !taken.has(product.id),
    )
    .map((product) => ({ product_id: product.id, title: product.title }));
}

export function summarizeBusiness(input: {
  hasStore: boolean;
  /**
   * Whether the store's latest sync succeeded. False (failed, or never synced since it was
   * connected) means orders may be missing: the reason says so instead of "no orders".
   * Left out: assumed synced.
   */
  storeSynced?: boolean;
  orders: OrderFacts[];
  variants: VariantFacts[];
  /** Total Google Ads spend over the period, and its currency; null without ads. */
  adSpend: { micros: number; currency: string } | null;
  period: { from: string; to: string; days: number };
  /**
   * Each product's ad spend over the period through confirmed links (`productAdSpend`),
   * in the ad account's currency. Ignored when `adSpend` is null (spend unknown).
   */
  productAds?: { byProduct: Map<string, number>; unlinkedMicros: number } | null;
  /** The campaign-to-product links, strongest first. */
  links?: ProductLink[];
}): BusinessSummary {
  const { period } = input;
  const variants = new Map(input.variants.map((variant) => [variant.external_id, variant]));
  // Test orders and cancelled orders were never sales.
  const orders = input.orders.filter((order) => !order.test && order.cancelled_at === null);
  const currencies = [...new Set(orders.map((order) => order.currency))];
  // One store has one currency; if not, the totals cannot be added up honestly.
  const currency = currencies.length === 1 ? currencies[0]! : null;

  type Totals = { units: number; sales: number; cost: number; costUnknown: boolean };
  const byProduct = new Map<string, Totals & { productId: string | null; title: string }>();
  const unitsByVariant = new Map<string, number>();
  let units = 0;
  let sales = 0;
  let cost = 0;
  let salesWithoutCost = 0;

  for (const order of orders) {
    for (const line of order.lines) {
      if (line.current_quantity <= 0) continue;
      // The line's total covers every unit ordered; take the share still kept.
      const lineSales =
        line.quantity > 0 && line.discounted_total_micros !== null
          ? Math.round((line.discounted_total_micros * line.current_quantity) / line.quantity)
          : 0;
      const variant = line.variant_external_id ? variants.get(line.variant_external_id) : null;
      const unitCost = variant?.unit_cost_micros ?? null;

      units += line.current_quantity;
      sales += lineSales;
      if (unitCost === null) salesWithoutCost += lineSales;
      else cost += unitCost * line.current_quantity;
      if (variant) {
        unitsByVariant.set(
          variant.external_id,
          (unitsByVariant.get(variant.external_id) ?? 0) + line.current_quantity,
        );
      }

      const key = variant?.product_id ?? 'removed';
      const totals = byProduct.get(key) ?? {
        productId: variant?.product_id ?? null,
        title: variant?.product_title ?? 'Products no longer in the store',
        units: 0,
        sales: 0,
        cost: 0,
        costUnknown: false,
      };
      totals.units += line.current_quantity;
      totals.sales += lineSales;
      if (unitCost === null) totals.costUnknown = true;
      else totals.cost += unitCost * line.current_quantity;
      byProduct.set(key, totals);
    }
  }

  // Stock by product, from its tracked variants.
  const stockByProduct = new Map<string, number>();
  for (const variant of input.variants) {
    if (variant.inventory_tracked && variant.inventory_quantity !== null) {
      stockByProduct.set(
        variant.product_id,
        (stockByProduct.get(variant.product_id) ?? 0) + variant.inventory_quantity,
      );
    }
  }
  const daysOfStock = (inventory: number | null, sold: number) =>
    inventory === null || sold <= 0
      ? null
      : oneDecimal(Math.max(0, inventory) / (sold / period.days));

  const links = input.links ?? [];
  const confirmed = new Set(
    links.filter((link) => link.confidence === 'confirmed').map((link) => link.product_id),
  );
  // Product spend is only known when the account's spend is, and only in its currency.
  const productAds = input.adSpend ? (input.productAds ?? null) : null;
  const sameCurrency = input.adSpend !== null && input.adSpend.currency === currency;
  const adSpendOf = (productId: string | null): number | null =>
    productId !== null && productAds && confirmed.has(productId)
      ? (productAds.byProduct.get(productId) ?? 0)
      : null;

  const perform = (totals: Totals & { productId: string | null; title: string }) => {
    const inventory = totals.productId ? (stockByProduct.get(totals.productId) ?? null) : null;
    const known = !totals.costUnknown;
    const contribution = known ? totals.sales - totals.cost : null;
    const adSpend = adSpendOf(totals.productId);
    return {
      product_id: totals.productId,
      title: totals.title,
      units_sold: totals.units,
      sales_micros: totals.sales,
      cost_micros: known ? totals.cost : null,
      contribution_micros: contribution,
      margin_pct:
        contribution !== null && totals.sales > 0
          ? oneDecimal((contribution / totals.sales) * 100)
          : null,
      inventory,
      days_of_stock: daysOfStock(inventory, totals.units),
      ad_spend_micros: adSpend,
      contribution_after_ads_micros:
        contribution !== null && adSpend !== null && sameCurrency ? contribution - adSpend : null,
    };
  };

  const products: ProductPerformance[] = [...byProduct.values()]
    .sort((a, b) => b.sales - a.sales)
    .slice(0, MAX_PRODUCTS)
    .map(perform);

  const titleOf = new Map<string, string>();
  for (const variant of input.variants) titleOf.set(variant.product_id, variant.product_title);
  for (const link of links)
    if (!titleOf.has(link.product_id)) titleOf.set(link.product_id, link.product_title);
  const advertisedProducts: ProductPerformance[] = [...confirmed]
    .map((productId) => ({ productId, spend: adSpendOf(productId) ?? 0 }))
    .filter(({ spend }) => spend > 0)
    .sort((a, b) => b.spend - a.spend)
    .slice(0, MAX_PRODUCTS)
    .map(({ productId }) =>
      perform(
        byProduct.get(productId) ?? {
          productId,
          title: titleOf.get(productId) ?? 'Untitled product',
          units: 0,
          sales: 0,
          cost: 0,
          costUnknown: false,
        },
      ),
    );

  const stockAlerts: StockAlert[] = input.variants
    .flatMap((variant): StockAlert[] => {
      if (!variant.inventory_tracked || variant.inventory_quantity === null) return [];
      const sold = unitsByVariant.get(variant.external_id) ?? 0;
      // Only what is selling: an unsold item at zero stock is not urgent.
      if (sold <= 0) return [];
      const days = daysOfStock(variant.inventory_quantity, sold);
      const level =
        variant.inventory_quantity <= 0
          ? 'out'
          : days !== null && days <= STOCK_ALERT_DAYS
            ? 'low'
            : null;
      return level
        ? [
            {
              product_id: variant.product_id,
              product_title: variant.product_title,
              variant_title: variant.title,
              sku: variant.sku,
              inventory: variant.inventory_quantity,
              units_sold: sold,
              days_of_stock: days,
              level,
            },
          ]
        : [];
    })
    .sort((a, b) => (a.days_of_stock ?? 0) - (b.days_of_stock ?? 0))
    .slice(0, MAX_ALERTS);

  // The figures that need everything to be known.
  const reasons: string[] = [];
  if (!input.hasStore) reasons.push('no store is connected');
  else if (input.storeSynced === false) {
    reasons.push(
      'the store’s orders could not be read: its last sync did not succeed, so sales here may be missing',
    );
  } else if (orders.length === 0) reasons.push('there are no orders in this period');
  if (currencies.length > 1) reasons.push('the orders are in more than one currency');
  if (salesWithoutCost > 0) reasons.push('some items sold have no cost entered in Shopify');
  const contribution =
    input.hasStore && currency !== null && orders.length > 0 && salesWithoutCost === 0
      ? sales - cost
      : null;

  let afterAds: number | null = null;
  if (contribution !== null) {
    if (!input.adSpend) reasons.push('Google Ads is not connected or has no daily figures yet');
    else if (input.adSpend.currency !== currency) {
      reasons.push('the store and the Google Ads account use different currencies');
    } else afterAds = contribution - input.adSpend.micros;
  }

  return {
    period,
    has_store: input.hasStore,
    currency,
    orders: orders.length,
    units_sold: units,
    product_sales_micros: sales,
    refunded_micros: orders.reduce((total, order) => total + order.refunded_micros, 0),
    sales_without_cost_micros: salesWithoutCost,
    cost_of_goods_micros: salesWithoutCost === 0 && orders.length > 0 ? cost : null,
    estimated_contribution_micros: contribution,
    ad_spend_micros: input.adSpend?.micros ?? null,
    ad_currency: input.adSpend?.currency ?? null,
    estimated_contribution_after_ads_micros: afterAds,
    unknown_because: reasons.length > 0 ? sentence(reasons) : null,
    products,
    stock_alerts: stockAlerts,
    advertised_products: advertisedProducts,
    unlinked_product_ad_spend_micros: productAds?.unlinkedMicros ?? null,
    product_links: links.slice(0, MAX_LINKS),
  };
}

/** "a", "a and b", "a, b and c", with a capital and a full stop. */
function sentence(parts: string[]): string {
  const joined =
    parts.length === 1
      ? parts[0]!
      : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
}
