import { z } from 'zod';

export const AUDIT_FINDING_KINDS = [
  'tracking_not_set_up',
  'no_conversions_recorded',
  'no_recent_conversions',
  'campaign_not_serving',
  'campaign_under_review',
  'spend_without_conversions',
  'wasted_search_terms',
  'keywords_without_conversions',
  'cost_per_conversion_rising',
  'budget_limited_performer',
  'budgets_over_plan',
  'product_losing_money',
  'advertising_sold_out',
  'nothing_running',
  'figures_out_of_date',
  'google_recommendations',
] as const;
export type AuditFindingKind = (typeof AUDIT_FINDING_KINDS)[number];

/** Where a finding's Review link goes. The web app turns it into a page address. */
export const AUDIT_REVIEW = [
  'campaigns',
  'products',
  'ideas',
  'approvals',
  'connections',
  'settings',
] as const;

/**
 * One finding of the account audit, written by code from AdNest's copies. `high` costs money
 * or blinds every judgement now; `medium` is worth acting on; `low` is good to know. Text is
 * plain English with the figures in it; `evidence` repeats the figures for experts.
 */
export const auditFindingSchema = z.object({
  kind: z.enum(AUDIT_FINDING_KINDS),
  severity: z.enum(['high', 'medium', 'low']),
  /** True for a chance to grow rather than a problem. */
  opportunity: z.boolean(),
  title: z.string(),
  detail: z.string(),
  evidence: z.array(z.object({ label: z.string(), value: z.string() })),
  campaign_id: z.string().nullable(),
  /** Money the finding is about over the last 30 days, for ranking; null when not money. */
  amount_micros: z.number().int().nullable(),
  currency: z.string().nullable(),
  review: z.enum(AUDIT_REVIEW),
});
export type AuditFinding = z.infer<typeof auditFindingSchema>;

/** GET /org/audit. Any member. Most important first, at most `shown_limit`. */
export const accountAuditSchema = z.object({
  /** False without a Google Ads account (nothing to audit). */
  has_google_ads: z.boolean(),
  findings: z.array(auditFindingSchema),
  /** Every finding, before the list was cut to the most important. */
  total: z.number().int(),
  /** The last 30 complete days of the account, for context. */
  period: z.object({ from: z.string(), to: z.string() }),
  totals: z.object({
    spend_micros: z.number().int(),
    clicks: z.number().int(),
    conversions: z.number(),
    currency: z.string().nullable(),
  }),
  /** Said when the account has too little activity for performance to be judged. */
  data_note: z.string().nullable(),
});
export type AccountAudit = z.infer<typeof accountAuditSchema>;
