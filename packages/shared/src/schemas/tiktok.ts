import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

/**
 * What an owner approved at TikTok, as the API returns it. The tokens themselves are never
 * part of this shape: they stay encrypted in the API's database.
 */
export const tiktokGrantSchema = z.object({
  connection_id: uuidSchema,
  /** The AdNest user who approved at TikTok. */
  granted_by: uuidSchema.nullable(),
  /** TikTok's permission scope ids, as text (some are too large for a number). */
  scopes: z.array(z.string()),
  /** Null: the access token does not expire. */
  access_token_expires_at: timestampSchema.nullable(),
  has_refresh_token: z.boolean(),
  refresh_token_expires_at: timestampSchema.nullable(),
  /** The last thing TikTok's API refused for the whole grant; null when nothing has. */
  last_error: z.string().nullable(),
  last_error_code: z.number().int().nullable(),
  last_error_at: timestampSchema.nullable(),
  granted_at: timestampSchema,
  updated_at: timestampSchema,
});
export type TikTokGrant = z.infer<typeof tiktokGrantSchema>;

export const TIKTOK_AD_ACCOUNT_STATUSES = ['connected', 'error'] as const;

/** One TikTok ad account (advertiser id) a grant reaches. */
export const tiktokAdAccountSchema = z.object({
  id: uuidSchema,
  connection_id: uuidSchema,
  advertiser_id: z.string(),
  /** The AdNest user who linked it. */
  connected_by: uuidSchema.nullable(),
  status: z.enum(TIKTOK_AD_ACCOUNT_STATUSES),
  /** The last sync that finished without an error; null if never. */
  last_synced_at: timestampSchema.nullable(),
  last_error: z.string().nullable(),
  last_error_code: z.number().int().nullable(),
  last_error_at: timestampSchema.nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
});
export type TikTokAdAccount = z.infer<typeof tiktokAdAccountSchema>;

/** GET /api/tiktok/status. `grant` is null when TikTok is not connected. */
export const tiktokStatusSchema = z.object({
  connected: z.boolean(),
  /** The connection's own status; null when not connected. */
  status: z.enum(['connected', 'error']).nullable(),
  grant: tiktokGrantSchema.nullable(),
  accounts: z.array(tiktokAdAccountSchema),
});
export type TikTokStatus = z.infer<typeof tiktokStatusSchema>;
