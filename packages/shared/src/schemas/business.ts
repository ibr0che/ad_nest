import { z } from 'zod';

const micros = z.number().int();

/**
 * One product's sales over the period. `cost_micros`, `contribution_micros` and
 * `margin_pct` are null when any sold unit has no cost entered in the store: unknown,
 * never guessed.
 */
export const productPerformanceSchema = z.object({
  /** Null for sales of a product no longer in the store. */
  product_id: z.string().nullable(),
  title: z.string(),
  units_sold: z.number().int(),
  sales_micros: micros,
  cost_micros: micros.nullable(),
  contribution_micros: micros.nullable(),
  margin_pct: z.number().nullable(),
  /** Units in stock across its tracked variants; null when none is tracked. */
  inventory: z.number().int().nullable(),
  /** At the period's selling rate; null when nothing sold or stock is not tracked. */
  days_of_stock: z.number().nullable(),
});
export type ProductPerformance = z.infer<typeof productPerformanceSchema>;

/** A tracked variant that has sold out, or will within STOCK_ALERT_DAYS at its selling rate. */
export const stockAlertSchema = z.object({
  product_id: z.string(),
  product_title: z.string(),
  variant_title: z.string(),
  sku: z.string().nullable(),
  inventory: z.number().int(),
  units_sold: z.number().int(),
  days_of_stock: z.number().nullable(),
  level: z.enum(['out', 'low']),
});
export type StockAlert = z.infer<typeof stockAlertSchema>;

/**
 * GET /org/business. The store's sales and the ad account's spend over the same days,
 * calculated by code from the synced copies. "Contribution" is sales minus the cost of the
 * goods sold (and, after ads, minus ad spend): an estimate, not accounting profit, since
 * shipping, fees and other costs are not known.
 */
export const businessSummarySchema = z.object({
  period: z.object({ from: z.string(), to: z.string(), days: z.number().int() }),
  /** False when no store is connected: everything below about sales is empty. */
  has_store: z.boolean(),
  /** The store's currency, from its orders; null when there are none. */
  currency: z.string().nullable(),
  orders: z.number().int(),
  units_sold: z.number().int(),
  /** What the products sold for, after discounts, less refunded units. No tax or shipping. */
  product_sales_micros: micros,
  refunded_micros: micros,
  /** Sales of items with no cost entered in the store. */
  sales_without_cost_micros: micros,
  cost_of_goods_micros: micros.nullable(),
  estimated_contribution_micros: micros.nullable(),
  /** Google Ads spend over the same days, in the ad account's currency; null without ads. */
  ad_spend_micros: micros.nullable(),
  ad_currency: z.string().nullable(),
  estimated_contribution_after_ads_micros: micros.nullable(),
  /** Why a contribution figure is unknown, in plain words; null when both are known. */
  unknown_because: z.string().nullable(),
  products: z.array(productPerformanceSchema),
  stock_alerts: z.array(stockAlertSchema),
});
export type BusinessSummary = z.infer<typeof businessSummarySchema>;
