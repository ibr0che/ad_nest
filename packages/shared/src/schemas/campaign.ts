import { z } from 'zod';
import { currencyCodeSchema } from './budget';
import { timestampSchema, uuidSchema } from './common';

export const CAMPAIGN_STATUSES = ['enabled', 'paused', 'removed'] as const;
export const campaignStatusSchema = z.enum(CAMPAIGN_STATUSES);
export type CampaignStatus = z.infer<typeof campaignStatusSchema>;

/** Where sample campaigns come from. Real ad platforms get their own source name later. */
export const SAMPLE_CAMPAIGN_SOURCE = 'sample';

/**
 * A campaign as AdNest stores it. `source` + `external_id` identify it where it came from,
 * so loading the same campaign again updates the row instead of duplicating it.
 */
export const campaignSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema,
  source: z.string(),
  external_id: z.string(),
  name: z.string(),
  status: campaignStatusSchema,
  currency: currencyCodeSchema,
  /** Micros per day; null when the campaign has no daily budget. */
  daily_budget_micros: z.number().int().nullable(),
  spend_month_micros: z.number().int(),
  clicks_month: z.number().int(),
  conversions_month: z.number().int(),
  synced_at: timestampSchema,
  created_at: timestampSchema,
});
export type Campaign = z.infer<typeof campaignSchema>;

export const campaignIdParamsSchema = z.object({ id: uuidSchema });

/** POST /admin/organizations/:id/sample-campaigns */
export const sampleCampaignsResponseSchema = z.object({ count: z.number().int() });
