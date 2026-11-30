import { z } from 'zod';
import { currencyCodeSchema } from './budget';
import { timestampSchema, uuidSchema } from './common';

/**
 * Ad platforms AdNest has no API connection to yet. Their figures come from reports the owner
 * exports from the platform's own ads manager and uploads. Read-only: AdNest cannot change
 * anything on these platforms.
 */
export const REPORT_PLATFORMS = ['meta_ads', 'tiktok_ads'] as const;
export const reportPlatformSchema = z.enum(REPORT_PLATFORMS);
export type ReportPlatform = z.infer<typeof reportPlatformSchema>;

export const REPORT_PLATFORM_LABELS: Record<ReportPlatform, string> = {
  meta_ads: 'Meta (Facebook and Instagram)',
  tiktok_ads: 'TikTok',
};

/** Largest report text accepted, in characters (about 3 MB). */
export const MAX_REPORT_CHARS = 3_000_000;
/** Most data rows read from one report. */
export const MAX_REPORT_ROWS = 20_000;

/** POST /org/ad-reports/preview and POST /org/ad-reports. Owners only. */
export const uploadAdReportSchema = z.object({
  platform: reportPlatformSchema,
  file_name: z.string().trim().min(1).max(255),
  /** The CSV file's text. */
  csv: z.string().min(1).max(MAX_REPORT_CHARS),
  /** Only used when the report itself does not say its currency. */
  currency: currencyCodeSchema.nullable().optional(),
});
export type UploadAdReportInput = z.infer<typeof uploadAdReportSchema>;

/** Figures summed over a period. Null means the report had no column for it (unknown, not 0). */
export const reportTotalsSchema = z.object({
  cost_micros: z.number().int(),
  impressions: z.number().int().nullable(),
  clicks: z.number().int().nullable(),
  conversions: z.number().nullable(),
  conversion_value_micros: z.number().int().nullable(),
});
export type ReportTotals = z.infer<typeof reportTotalsSchema>;

/** What AdNest read from a report, before or after saving it. */
export const adReportPreviewSchema = z.object({
  platform: reportPlatformSchema,
  currency: currencyCodeSchema,
  /** yyyy-mm-dd, inclusive. */
  date_from: z.string(),
  date_to: z.string(),
  campaigns: z.number().int(),
  /** Campaign days read (one row per campaign and day after adding up duplicates). */
  days: z.number().int(),
  /** The report's column the conversions came from, e.g. "Results". Null when none. */
  conversion_column: z.string().nullable(),
  totals: reportTotalsSchema,
  /** Rows left out, with the reason (the first 20). */
  skipped: z.array(z.object({ line: z.number().int(), reason: z.string() })),
  skipped_count: z.number().int(),
});
export type AdReportPreview = z.infer<typeof adReportPreviewSchema>;

export const adReportUploadSchema = z.object({
  id: uuidSchema,
  platform: reportPlatformSchema,
  file_name: z.string(),
  currency: currencyCodeSchema,
  date_from: z.string(),
  date_to: z.string(),
  campaigns: z.number().int(),
  days: z.number().int(),
  conversion_column: z.string().nullable(),
  uploaded_by: uuidSchema.nullable(),
  uploaded_at: timestampSchema,
});
export type AdReportUpload = z.infer<typeof adReportUploadSchema>;

export const reportCampaignSchema = reportTotalsSchema.extend({ name: z.string() });
export type ReportCampaign = z.infer<typeof reportCampaignSchema>;

/** One platform's stored figures, as GET /org/ad-reports shows them. */
export const adReportPlatformSchema = z.object({
  platform: reportPlatformSchema,
  /** Null when nothing has been uploaded for this platform. */
  currency: currencyCodeSchema.nullable(),
  /** The stored days' first and last date; null when nothing is stored. */
  stored_from: z.string().nullable(),
  stored_to: z.string().nullable(),
  /** The 30 days ending on the last stored day. Null when nothing is stored. */
  period: z.object({ from: z.string(), to: z.string() }).nullable(),
  totals: reportTotalsSchema.nullable(),
  /** Campaigns in that period, biggest spender first. */
  campaigns: z.array(reportCampaignSchema),
  /** The latest uploads, newest first. */
  uploads: z.array(adReportUploadSchema),
});
export type AdReportPlatform = z.infer<typeof adReportPlatformSchema>;

/** GET /org/ad-reports. Any member. */
export const adReportsResponseSchema = z.object({
  platforms: z.array(adReportPlatformSchema),
});
export type AdReportsResponse = z.infer<typeof adReportsResponseSchema>;

export const adReportPlatformParamsSchema = z.object({ platform: reportPlatformSchema });
