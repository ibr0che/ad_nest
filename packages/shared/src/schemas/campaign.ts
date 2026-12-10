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

/** Activity over a period. Conversions can be fractional: Google shares one between clicks. */
const campaignActivitySchema = z.object({
  impressions: z.number().int(),
  clicks: z.number().int(),
  cost_micros: z.number().int(),
  conversions: z.number(),
});

export const campaignDaySchema = campaignActivitySchema.extend({
  /** yyyy-mm-dd, in the Google Ads account's time zone. */
  date: z.string(),
});
export type CampaignDay = z.infer<typeof campaignDaySchema>;

export const campaignAdGroupSchema = campaignActivitySchema.extend({
  id: z.string(),
  name: z.string(),
  status: z.enum(['enabled', 'paused']),
  /** In plain words, e.g. "Search standard". Null when Google does not say. */
  type: z.string().nullable(),
});
export type CampaignAdGroup = z.infer<typeof campaignAdGroupSchema>;

/**
 * What Google Ads says about one campaign right now, read when the page asks and not
 * stored. Each part is null when Google could not be asked for it; the others still show.
 */
export const googleCampaignDetailsSchema = z.object({
  /** Labels are in plain words, e.g. "Performance max". Null when Google does not say. */
  settings: z
    .object({
      channel_type: z.string().nullable(),
      bidding_strategy: z.string().nullable(),
      serving_status: z.string().nullable(),
      primary_status: z.string().nullable(),
      /** yyyy-mm-dd. */
      start_date: z.string().nullable(),
      /** yyyy-mm-dd; null when the campaign has no end date. */
      end_date: z.string().nullable(),
    })
    .nullable(),
  last_30_days: z
    .object({
      totals: campaignActivitySchema.extend({
        /** Value of the conversions, in micros of the campaign's currency. */
        conversions_value_micros: z.number().int(),
      }),
      /** Only days with activity, oldest first. */
      days: z.array(campaignDaySchema),
    })
    .nullable(),
  /** Ad groups that still exist, biggest spender first, with their last 30 days. */
  ad_groups: z.array(campaignAdGroupSchema).nullable(),
  fetched_at: timestampSchema,
});
export type GoogleCampaignDetails = z.infer<typeof googleCampaignDetailsSchema>;

/** GET /org/campaigns/:id/details. Any member of the campaign's organization. */
export const campaignDetailsSchema = z.object({
  campaign: campaignSchema,
  google: googleCampaignDetailsSchema.nullable(),
  /** Why `google` is null, in words for the page. Null when it is present. */
  unavailable: z.string().nullable(),
  /**
   * False when AdNest created the campaign from a plan the owner set up without conversion
   * tracking: it is judged by views, clicks and cost, not conversions. Absent otherwise.
   */
  conversion_tracking_enabled: z.boolean().optional(),
});
export type CampaignDetails = z.infer<typeof campaignDetailsSchema>;

/** POST /admin/organizations/:id/sample-campaigns */
export const sampleCampaignsResponseSchema = z.object({ count: z.number().int() });

/** DELETE /admin/organizations/:id/sample-campaigns: campaigns and change requests removed. */
export const removeSampleCampaignsResponseSchema = z.object({
  count: z.number().int(),
  requests: z.number().int(),
});
