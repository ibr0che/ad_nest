import { z } from 'zod';

/**
 * How a business turns ad spend into results. Chosen by code from the business profile (and,
 * without one, from a connected store), never by a model.
 */
export const OUTCOME_MODELS = [
  'ecommerce',
  'lead_generation',
  'local_service',
  'saas',
  'general',
] as const;
export const outcomeModelSchema = z.enum(OUTCOME_MODELS);
export type OutcomeModel = z.infer<typeof outcomeModelSchema>;

export const OUTCOME_STAGE_KEYS = [
  'spend',
  'clicks',
  'conversions',
  'leads',
  'purchases',
  'bookings',
  'signups',
  'sales',
  'customers',
  'revenue',
  'refunds',
  'contribution',
] as const;
export const outcomeStageKeySchema = z.enum(OUTCOME_STAGE_KEYS);
export type OutcomeStageKey = z.infer<typeof outcomeStageKeySchema>;

export const OUTCOME_SOURCES = ['google_ads', 'shopify', 'zapier'] as const;

/** One step of the money flow, backed by a real figure. A stage with no data is left out. */
export const outcomeStageSchema = z.object({
  key: outcomeStageKeySchema,
  /** In the business's words: "Booked jobs", "Policies sold", "Purchases". */
  label: z.string(),
  /** A count (can be fractional for Google's conversions) or an amount in micros. */
  value: z.number(),
  unit: z.enum(['count', 'money']),
  /** Set for money. */
  currency: z.string().nullable(),
  source: z.enum(OUTCOME_SOURCES),
  /** This count as a share of the count stage before it, 0..1; null when not comparable. */
  rate_from_previous: z.number().nullable(),
  /** A short honest note, e.g. "Estimate: sales minus cost of goods and ad spend". */
  note: z.string().nullable(),
});
export type OutcomeStage = z.infer<typeof outcomeStageSchema>;

/**
 * GET /org/business-outcome. Any member. The last 30 days as the business sees them: ad spend
 * through to the results that matter to it, from Google Ads, the store and Zapier events.
 * Built by code on request and never stored. Unknown is never shown as zero.
 */
export const businessOutcomeSchema = z.object({
  model: outcomeModelSchema,
  /** True when the model was guessed because the profile does not say. */
  model_guessed: z.boolean(),
  period: z.object({ from: z.string(), to: z.string(), days: z.number().int() }),
  /** True when the Google Ads figures include sample campaigns' made-up days. */
  includes_samples: z.boolean(),
  /** In flow order: spend first, money last. */
  stages: z.array(outcomeStageSchema),
  /** The stage that best answers "what did my ads get me?"; null when none is known. */
  primary_result: outcomeStageKeySchema.nullable(),
  /** The money stage furthest down the flow; null when none is known. */
  primary_value: outcomeStageKeySchema.nullable(),
  /** Stages this business would want that have no data yet, with how to get them. */
  missing: z.array(z.object({ label: z.string(), how: z.string() })),
});
export type BusinessOutcome = z.infer<typeof businessOutcomeSchema>;
