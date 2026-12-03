import { z } from 'zod';

export const ATTENTION_KINDS = [
  'connection_needs_reconnect',
  'sync_failed',
  'google_account_stopped',
  'account_budget_used_up',
  'ads_stopped_showing',
  'account_budget_low',
  'sold_out',
  'approvals_waiting',
  'running_low',
  'no_conversions_recorded',
  'spend_without_conversions',
  'fresh_creative',
  'ad_spend_over_plan',
] as const;

/** Where the Review link goes. The web app turns it into a page address. */
export const ATTENTION_REVIEW = [
  'connections',
  'products',
  'approvals',
  'campaigns',
  'ideas',
  'plan',
] as const;

/**
 * One thing that needs a person's attention, in plain words written by code from AdNest's
 * own figures. `urgent` stops something working or loses sales; `warning` is worth a look.
 */
export const attentionItemSchema = z.object({
  kind: z.enum(ATTENTION_KINDS),
  severity: z.enum(['urgent', 'warning']),
  title: z.string(),
  detail: z.string().nullable(),
  review: z.enum(ATTENTION_REVIEW),
  /** The campaign it is about, when it is about one (e.g. to write ad ideas for it). */
  campaign_id: z.string().nullable().optional(),
});
export type AttentionItem = z.infer<typeof attentionItemSchema>;

/** GET /org/attention. Any member. Most important first. */
export const attentionSchema = z.object({
  count: z.number().int(),
  items: z.array(attentionItemSchema),
});
export type Attention = z.infer<typeof attentionSchema>;
