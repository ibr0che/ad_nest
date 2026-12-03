import { z } from 'zod';
import { currencyCodeSchema } from './budget';
import { campaignStatusSchema } from './campaign';
import { timestampSchema, uuidSchema } from './common';

/** How the campaign figures on the Overview are grouped: by day, by week (Monday first), by month. */
export const PERFORMANCE_PERIODS = ['day', 'week', 'month'] as const;
export const performancePeriodSchema = z.enum(PERFORMANCE_PERIODS);
export type PerformancePeriod = z.infer<typeof performancePeriodSchema>;

export const performanceQuerySchema = z.object({
  period: performancePeriodSchema.default('day'),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Figures over one stretch of days. A ratio is null when there is nothing to divide by. */
export const performanceFiguresSchema = z.object({
  impressions: z.number().int(),
  clicks: z.number().int(),
  cost_micros: z.number().int(),
  /** Can be fractional: Google shares one conversion between clicks. */
  conversions: z.number(),
  conversion_value_micros: z.number().int(),
  /** Clicks per impression, 0..1. */
  ctr: z.number().nullable(),
  cpc_micros: z.number().int().nullable(),
  cost_per_conversion_micros: z.number().int().nullable(),
  /** Conversion value per unit of cost. */
  roas: z.number().nullable(),
});
export type PerformanceFigures = z.infer<typeof performanceFiguresSchema>;

/** Percentage change from the bucket before; null when there is no fair base to compare. */
export const performanceChangeSchema = z.object({
  cost: z.number().nullable(),
  clicks: z.number().nullable(),
  conversions: z.number().nullable(),
  cost_per_conversion: z.number().nullable(),
  roas: z.number().nullable(),
});
export type PerformanceChange = z.infer<typeof performanceChangeSchema>;

export const performanceBucketSchema = z.object({
  /** First and last day, inclusive (yyyy-mm-dd). */
  from: isoDate,
  to: isoDate,
  /** False for the day, week or month still running: its figures are so far. */
  complete: z.boolean(),
  /** False when AdNest's copy starts after `from`: the figures cover only part of it. */
  covered: z.boolean(),
  totals: performanceFiguresSchema,
  /** Against the bucket before; null when either is incomplete or not covered. */
  change_pct: performanceChangeSchema.nullable(),
  /** Campaigns with any figures in this bucket, biggest spender first. */
  campaigns: z.array(performanceFiguresSchema.extend({ campaign_id: uuidSchema })),
});
export type PerformanceBucket = z.infer<typeof performanceBucketSchema>;

export const campaignPerformanceSchema = z.object({
  period: performancePeriodSchema,
  /** Whether the organization has Google Ads campaigns (the only ones with daily figures). */
  has_google_ads: z.boolean(),
  /**
   * True when the figures include made-up days for sample campaigns. Those are worked out
   * for this answer only and stored nowhere; the page must say so.
   */
  includes_samples: z.boolean(),
  currency: currencyCodeSchema.nullable(),
  /** The first day with figures in AdNest's copy; null when there are none yet. */
  data_from: isoDate.nullable(),
  /** When the campaign figures were last copied from Google Ads. */
  synced_at: timestampSchema.nullable(),
  campaigns: z.array(
    z.object({
      id: uuidSchema,
      name: z.string(),
      status: campaignStatusSchema,
      /**
       * True for a campaign AdNest created in Google Ads from one of its campaign plans;
       * false for one made in Google Ads itself or anywhere else (and for samples).
       */
      created_by_adnest: z.boolean(),
    }),
  ),
  /** Oldest first; the last one is the day, week or month running now. */
  buckets: z.array(performanceBucketSchema),
});
export type CampaignPerformance = z.infer<typeof campaignPerformanceSchema>;
