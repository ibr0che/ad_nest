import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

/**
 * Where a logged store stands now: connected, connected but needing to be connected again,
 * or no longer connected to that organization.
 */
export const SHOPIFY_STORE_LOG_STATUSES = ['connected', 'error', 'disconnected'] as const;

/** A Shopify store address an organization has connected (admins only). */
export const shopifyStoreLogEntrySchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema,
  /** Null when the name could not be read. */
  organization_name: z.string().nullable(),
  /** The store's myshopify.com address, as Shopify confirmed it. */
  shop: z.string(),
  first_connected_at: timestampSchema,
  last_connected_at: timestampSchema,
  times_connected: z.number().int().min(1),
  last_connected_by: uuidSchema.nullable(),
  /** When it was last disconnected; null while connected. */
  disconnected_at: timestampSchema.nullable(),
  status: z.enum(SHOPIFY_STORE_LOG_STATUSES),
});
export type ShopifyStoreLogEntry = z.infer<typeof shopifyStoreLogEntrySchema>;
