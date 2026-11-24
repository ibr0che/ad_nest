import { z } from 'zod';
import { listResponseSchema, timestampSchema, uuidSchema } from './common';

export const CONNECTION_PROVIDERS = ['google_ads', 'shopify'] as const;
export const connectionProviderSchema = z.enum(CONNECTION_PROVIDERS);
export type ConnectionProvider = z.infer<typeof connectionProviderSchema>;

export const CONNECTION_STATUSES = ['connected', 'error'] as const;
export const connectionStatusSchema = z.enum(CONNECTION_STATUSES);

/**
 * A linked external account, as the API returns it. The stored credentials are
 * deliberately not part of this shape: they never leave the API.
 */
export const connectionSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema,
  provider: connectionProviderSchema,
  status: connectionStatusSchema,
  external_account_id: z.string().nullable(),
  account_name: z.string().nullable(),
  /** Every account the sign-in can reach; the owner picks one when there are several. */
  pending_account_ids: z.array(z.string()),
  /** The same accounts with their names, and the manager each is reached through. */
  account_options: z.array(
    z.object({ id: z.string(), name: z.string().nullable(), login_id: z.string().nullable() }),
  ),
  /** The manager account the chosen account is reached through; null when direct. */
  login_account_id: z.string().nullable(),
  connected_by: uuidSchema.nullable(),
  /** When data was last copied from the linked account; null if never. */
  last_synced_at: timestampSchema.nullable(),
  connected_at: timestampSchema,
  updated_at: timestampSchema,
});
export type Connection = z.infer<typeof connectionSchema>;

/** GET /org/connections. `connectable` lists the providers this server is set up to link. */
export const connectionsResponseSchema = listResponseSchema(connectionSchema).extend({
  connectable: z.array(connectionProviderSchema),
});
export type ConnectionsResponse = z.infer<typeof connectionsResponseSchema>;

/** POST /org/connections/google_ads/start: where to send the browser. */
export const startConnectionResponseSchema = z.object({ url: z.url() });

/** PUT /org/connections/google_ads/account. A Google Ads customer id, digits only. */
export const selectAccountSchema = z
  .object({ customer_id: z.string().regex(/^\d{6,12}$/, 'Use the account id, digits only') })
  .strict();
export type SelectAccountInput = z.infer<typeof selectAccountSchema>;
