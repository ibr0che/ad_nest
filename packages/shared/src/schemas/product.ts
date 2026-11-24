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

/** POST /org/connections/shopify/start. Accepts "my-store" or the full store address. */
export const startShopifySchema = z
  .object({ shop: z.string().trim().min(1, 'Enter your store address').max(255) })
  .strict();
export type StartShopifyInput = z.infer<typeof startShopifySchema>;

/** POST /org/connections/shopify/sync */
export const syncResponseSchema = z.object({ count: z.number().int() });
