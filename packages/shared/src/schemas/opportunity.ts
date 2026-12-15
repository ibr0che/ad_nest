import { z } from 'zod';
import { AUDIT_REVIEW } from './accountAudit';
import { approvalRequestSchema } from './approval';
import { timestampSchema } from './common';

export const OPPORTUNITY_TYPES = [
  'wasted_spend',
  'scaling_opportunity',
  'search_term_waste',
  'keyword_opportunity',
  'tracking_problem',
  'budget_constraint',
  'performance_decline',
  'business_goal_mismatch',
  // No source yet: AdNest does not check customers' own pages. Kept so the list is complete.
  'landing_page_issue',
  'competitor_opportunity',
] as const;
export type OpportunityType = (typeof OPPORTUNITY_TYPES)[number];

/** Which existing check found it. Nothing here is detected by a model. */
export const OPPORTUNITY_SOURCES = [
  'audit',
  'attention',
  'google_recommendation',
  'search_terms',
] as const;

const levelSchema = z.enum(['high', 'medium', 'low']);

/**
 * One opportunity: an audit finding, an Attention item, a Google recommendation or a search
 * term pattern, put in one shape by code (`metrics/opportunities.ts`). Reading it changes
 * nothing; acting on it goes through approvals like every other change.
 */
export const opportunitySchema = z.object({
  /** Stable while the same thing is found: source, kind and campaign. */
  id: z.string(),
  type: z.enum(OPPORTUNITY_TYPES),
  title: z.string(),
  /** What it means for the business, in plain words with the money in it when known. */
  business_impact: z.string(),
  /** Money it concerns over the last 30 days; null when not money. */
  amount_micros: z.number().int().nullable(),
  currency: z.string().nullable(),
  impact_level: levelSchema,
  /** How far the figures behind it can be trusted (sample size, freshness, source). */
  confidence: levelSchema,
  urgency: z.enum(['now', 'soon', 'later']),
  /** Why it was found, with its figures. */
  explanation: z.string(),
  evidence: z.array(z.object({ label: z.string(), value: z.string() })),
  recommended_action: z.string(),
  campaign_id: z.string().nullable(),
  /** True when the action changes Google Ads, so it goes through an owner's approval. */
  requires_approval: z.boolean(),
  source: z.enum(OPPORTUNITY_SOURCES),
  /** Where its next-step link goes. */
  review: z.enum(AUDIT_REVIEW),
  /** Changes already waiting for approval that act on it. Empty: nothing proposed yet. */
  proposals: z.array(approvalRequestSchema),
});
export type Opportunity = z.infer<typeof opportunitySchema>;

/** GET /org/opportunities. Any member. Most worth acting on first. Built on request. */
export const opportunitiesSchema = z.object({
  generated_at: timestampSchema,
  has_google_ads: z.boolean(),
  /** Said when the figures are too few or too old to trust fully. */
  data_note: z.string().nullable(),
  opportunities: z.array(opportunitySchema),
});
export type Opportunities = z.infer<typeof opportunitiesSchema>;
