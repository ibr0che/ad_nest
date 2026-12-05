import { z } from 'zod';
import { timestampSchema } from './common';

/**
 * Meta (Facebook / Instagram) ads, read only. An owner connects through Facebook Login for
 * Business, picks one ad account, and AdNest reads its campaigns and figures live from the
 * Marketing API. The access token never leaves the API.
 */

/**
 * The permissions AdNest needs from Meta. Reading ad accounts, campaigns and figures needs
 * only `ads_read`; `ads_management` and `business_management` are not asked for until AdNest
 * changes Meta campaigns, so the stored sign-in cannot change anything.
 */
export const META_PERMISSIONS = ['ads_read'] as const;

/** A Meta ad account id: the digits only (Meta's `account_id`); requests use act_<digits>. */
export const metaAdAccountIdSchema = z
  .string()
  .regex(/^\d{1,30}$/, 'Use the ad account id, digits only');

/** GET /integrations/meta/status (any member). */
export const metaStatusSchema = z.object({
  connected: z.boolean(),
  /** The connection's own status: error once Meta refused the sign-in. Null: not connected. */
  status: z.enum(['connected', 'error']).nullable(),
  /** The chosen ad account; null until the owner picks one. */
  ad_account_id: z.string().nullable(),
  account_name: z.string().nullable(),
  /** How many ad accounts the sign-in reached when it was made. */
  account_count: z.number().int(),
  token_expires_at: timestampSchema.nullable(),
  token_expired: z.boolean(),
  /** Asked-for permissions Meta did not grant (none when everything was allowed). */
  missing_permissions: z.array(z.string()),
  /** When campaigns or figures were last read from Meta without an error. */
  last_synced_at: timestampSchema.nullable(),
  /** The last thing Meta refused, written for the customer. */
  last_error: z.string().nullable(),
  last_error_at: timestampSchema.nullable(),
});
export type MetaStatus = z.infer<typeof metaStatusSchema>;

/** One ad account the owner's Meta sign-in reaches, read live from /me/adaccounts. */
export const metaAdAccountSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  currency: z.string().nullable(),
  timezone_name: z.string().nullable(),
  /** Meta's account_status number (1 is active). */
  account_status: z.number().int().nullable(),
  /** Meta's status in words, e.g. "Active", "Disabled". */
  status_label: z.string(),
  /** Only active accounts can be chosen. */
  usable: z.boolean(),
  selected: z.boolean(),
});
export type MetaAdAccount = z.infer<typeof metaAdAccountSchema>;

export const metaAccountsResponseSchema = z.object({ data: z.array(metaAdAccountSchema) });

/** POST /integrations/meta/select-account. */
export const metaSelectAccountSchema = z.object({ ad_account_id: metaAdAccountIdSchema }).strict();
export type MetaSelectAccountInput = z.infer<typeof metaSelectAccountSchema>;

/**
 * One campaign as Meta reports it. Budgets are Meta's own text, unchanged: Meta's reference
 * does not state their unit for campaigns (for spend caps it is the currency's smallest
 * unit, e.g. cents), so they are not converted.
 */
export const metaCampaignSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string().nullable(),
  effective_status: z.string().nullable(),
  objective: z.string().nullable(),
  daily_budget: z.string().nullable(),
  lifetime_budget: z.string().nullable(),
  start_time: z.string().nullable(),
  stop_time: z.string().nullable(),
  created_time: z.string().nullable(),
  updated_time: z.string().nullable(),
});
export type MetaCampaign = z.infer<typeof metaCampaignSchema>;

/** GET /meta/campaigns: the chosen account's campaigns that are not archived or deleted. */
export const metaCampaignsResponseSchema = z.object({
  ad_account_id: z.string(),
  currency: z.string().nullable(),
  data: z.array(metaCampaignSchema),
});
export type MetaCampaignsResponse = z.infer<typeof metaCampaignsResponseSchema>;

/** Meta's date presets AdNest accepts. */
export const META_DATE_PRESETS = [
  'today',
  'yesterday',
  'last_7d',
  'last_14d',
  'last_28d',
  'last_30d',
  'last_90d',
  'this_month',
  'last_month',
] as const;

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date as YYYY-MM-DD');

/**
 * GET /meta/insights query. Either a preset (default last_30d) or both `since` and `until`.
 * `daily` splits the figures by day.
 */
export const metaInsightsQuerySchema = z
  .object({
    level: z.enum(['account', 'campaign']).default('campaign'),
    date_preset: z.enum(META_DATE_PRESETS).optional(),
    since: isoDay.optional(),
    until: isoDay.optional(),
    daily: z.enum(['true', 'false']).default('false'),
  })
  .strict()
  .refine((q) => (q.since === undefined) === (q.until === undefined), {
    error: 'Give both since and until, or neither',
  })
  .refine((q) => !(q.date_preset && q.since), {
    error: 'Give a date_preset or a date range, not both',
  });
export type MetaInsightsQuery = z.infer<typeof metaInsightsQuerySchema>;

/** One row of figures from Meta's insights. */
export const metaInsightRowSchema = z.object({
  campaign_id: z.string().nullable(),
  campaign_name: z.string().nullable(),
  date_start: z.string().nullable(),
  date_stop: z.string().nullable(),
  /** Meta's spend (sent in the account currency's main unit), as micros. */
  spend_micros: z.number().int().nullable(),
  impressions: z.number().int().nullable(),
  clicks: z.number().int().nullable(),
  /** Meta's own click-through rate, a percentage. */
  ctr: z.number().nullable(),
  /** Meta's own cost per click, in the main unit as Meta sends it. */
  cpc: z.number().nullable(),
  /** Meta's action counts by type (e.g. purchase, lead). */
  actions: z.array(z.object({ action_type: z.string(), value: z.number() })),
});
export type MetaInsightRow = z.infer<typeof metaInsightRowSchema>;

export const metaInsightsResponseSchema = z.object({
  ad_account_id: z.string(),
  currency: z.string().nullable(),
  data: z.array(metaInsightRowSchema),
});
export type MetaInsightsResponse = z.infer<typeof metaInsightsResponseSchema>;

/**
 * GET /meta/data-deletion/:code (public): the status of a data deletion request Meta sent
 * when a person removed AdNest in Facebook. The confirmation code is the only key; nothing
 * about the person or their organization is returned.
 */
export const metaDataDeletionStatusSchema = z.object({
  confirmation_code: z.string(),
  status: z.enum(['completed']),
  requested_at: timestampSchema,
  completed_at: timestampSchema.nullable(),
});
export type MetaDataDeletionStatus = z.infer<typeof metaDataDeletionStatusSchema>;
