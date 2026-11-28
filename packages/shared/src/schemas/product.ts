import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

/**
 * A product copied from a connected store. `source` + `external_id` identify it
 * there, so syncing again updates the row instead of duplicating it.
 */
export const productSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema,
  source: z.string(),
  external_id: z.string(),
  title: z.string(),
  /** As the store reports it, lower-case: active, draft, archived, unlisted. */
  status: z.string(),
  currency: z.string().nullable(),
  /** Lowest variant price in micros (1,000,000 = one unit of currency). */
  price_micros: z.number().int().nullable(),
  total_inventory: z.number().int().nullable(),
  source_updated_at: timestampSchema.nullable(),
  synced_at: timestampSchema,
  created_at: timestampSchema,
});
export type Product = z.infer<typeof productSchema>;

/**
 * A product's variant as the Products tab shows it. Money in micros of the store's
 * currency. `margin_pct` is the share of the price left after the store's cost per item,
 * worked out by code; null when either is missing (never guessed).
 */
export const productVariantSchema = z.object({
  external_id: z.string(),
  title: z.string(),
  sku: z.string().nullable(),
  price_micros: z.number().int().nullable(),
  unit_cost_micros: z.number().int().nullable(),
  margin_pct: z.number().nullable(),
  /** Null when not known; false when the store does not count this variant's stock. */
  inventory_tracked: z.boolean().nullable(),
  inventory_quantity: z.number().int().nullable(),
});
export type ProductVariant = z.infer<typeof productVariantSchema>;

/** A product as GET /org/products lists it: with its variants. */
export const productListItemSchema = productSchema.extend({
  variants: z.array(productVariantSchema),
});
export type ProductListItem = z.infer<typeof productListItemSchema>;

/** POST /org/connections/shopify/start. Accepts "my-store" or the full store address. */
export const startShopifySchema = z
  .object({ shop: z.string().trim().min(1, 'Enter your store address').max(255) })
  .strict();
export type StartShopifyInput = z.infer<typeof startShopifySchema>;

/** POST /org/connections/shopify/sync */
export const syncResponseSchema = z.object({ count: z.number().int() });
