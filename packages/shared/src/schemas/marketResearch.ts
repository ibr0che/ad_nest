import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

/**
 * Niche Intelligence: how one business competes in Google Search, researched on the public
 * web for an owner and stored as a snapshot, so pages read it instead of searching each time.
 * The AI writes findings; code keeps only those whose every source is a page the search really
 * returned, decides each source's type, and drops claims about competitors' private figures.
 */

export const RESEARCH_CATEGORIES = [
  'search_intent',
  'keyword_themes',
  'search_demand',
  'cpc_pressure',
  'competitor_positioning',
  'competitor_offers',
  'seasonality',
  'niche_considerations',
  'policy',
] as const;
export const researchCategorySchema = z.enum(RESEARCH_CATEGORIES);
export type ResearchCategory = z.infer<typeof researchCategorySchema>;

/** Decided by code from the address, never by the model. */
export const RESEARCH_SOURCE_TYPES = ['official_google', 'customer_website', 'public_web'] as const;
export const researchSourceTypeSchema = z.enum(RESEARCH_SOURCE_TYPES);

const levelSchema = z.enum(['high', 'medium', 'low']);

export const researchFindingSchema = z.object({
  category: researchCategorySchema,
  observation: z.string().min(1).max(500),
  /** fact: a source states it. inference: the AI's reading of the sources. */
  basis: z.enum(['fact', 'inference']),
  confidence: levelSchema,
  relevance: levelSchema,
  sources: z
    .array(
      z.object({
        url: z.string(),
        source_type: researchSourceTypeSchema,
        /** When the research that read this page ran. */
        checked_at: timestampSchema,
      }),
    )
    .min(1),
});
export type ResearchFinding = z.infer<typeof researchFindingSchema>;

/** A search term from the customer's own Google Ads account, last 30 days. Figures by code. */
export const accountSearchTermSchema = z.object({
  term: z.string(),
  clicks: z.number().int(),
  cost_micros: z.number().int(),
  /** cost ÷ clicks; null without clicks. */
  average_cpc_micros: z.number().int().nullable(),
  conversions: z.number(),
});
export type AccountSearchTerm = z.infer<typeof accountSearchTermSchema>;

export const marketResearchSchema = z.object({
  id: uuidSchema,
  status: z.enum(['running', 'done', 'failed']),
  started_at: timestampSchema,
  finished_at: timestampSchema.nullable(),
  /** A sentence safe to show when the research failed. */
  error: z.string().nullable(),
  findings: z.array(researchFindingSchema),
  account_terms: z.array(accountSearchTermSchema),
  /** The Google Ads account's currency, for `account_terms`. */
  account_currency: z.string().nullable(),
  /** Findings the AI wrote that code refused (no real source, or a private competitor figure). */
  dropped: z.number().int(),
  model: z.string().nullable(),
});
export type MarketResearch = z.infer<typeof marketResearchSchema>;

export const latestMarketResearchSchema = z.object({ research: marketResearchSchema.nullable() });
export type LatestMarketResearch = z.infer<typeof latestMarketResearchSchema>;
