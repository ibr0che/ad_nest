import { z } from 'zod';
import { keywordMatchTypeSchema } from './approval';
import { researchFindingSchema } from './marketResearch';
import { timestampSchema } from './common';

/**
 * Competitive Map: where each keyword or search the account pays for stands against the
 * competition, built by code (`metrics/competitiveMap.ts`) from AdNest's synced Google Ads
 * copies, the business's product links and Niche Intelligence. Nothing is made up: a figure
 * nobody reported is null with the reason, never zero.
 */

/**
 * reported: Google or a cited public page states it. derived: AdNest computed it from reported
 * figures (cost ÷ clicks). estimated: a judgement (AdNest's rating, or an inference Niche
 * Intelligence drew from its sources).
 */
export const VALUE_KINDS = ['reported', 'derived', 'estimated'] as const;
export const valueKindSchema = z.enum(VALUE_KINDS);
export type ValueKind = z.infer<typeof valueKindSchema>;

export const COMPETITIVE_SOURCES = ['google_ads', 'niche_intelligence', 'store'] as const;

/** A figure with where it came from; `value` null means unknown, and `note` says why. */
export const mapFigureSchema = z.object({
  value: z.number().nullable(),
  kind: valueKindSchema.nullable(),
  note: z.string(),
});
export type MapFigure = z.infer<typeof mapFigureSchema>;

const levelSchema = z.enum(['high', 'medium', 'low']);

export const competitiveEvidenceSchema = z.object({
  label: z.string(),
  value: z.string(),
  kind: valueKindSchema,
  source: z.enum(COMPETITIVE_SOURCES),
  /** The public page, for Niche Intelligence evidence. */
  url: z.string().nullable(),
});
export type CompetitiveEvidence = z.infer<typeof competitiveEvidenceSchema>;

export const competitiveOpportunitySchema = z.object({
  /** Stable while the same keyword or search is found: kind and lower-case text. */
  id: z.string(),
  /** keyword: one the account bids on. search_term: a search that showed the ads, not a keyword. */
  kind: z.enum(['keyword', 'search_term']),
  theme: z.string(),
  /** Keywords only; a keyword in several match types shows the first found. */
  match_type: keywordMatchTypeSchema.nullable(),
  campaigns: z.array(z.object({ id: z.string(), name: z.string() })),
  /** Store products the campaigns are linked to (confirmed or likely links). */
  products: z.array(z.string()),
  /** Impressions the account's ads got; the market's search volume is not available. */
  search_demand: mapFigureSchema,
  /** Share of eligible searches the campaign lost to ad rank (0–1): others outranked it. */
  competition: mapFigureSchema,
  /** Average cost per click actually paid, in micros. */
  bid_pressure: mapFigureSchema,
  customer_performance: z.object({
    impressions: z.number().int(),
    clicks: z.number().int(),
    cost_micros: z.number().int(),
    conversions: z.number(),
    conversion_value_micros: z.number().int(),
    /** Null without conversions. */
    cost_per_conversion_micros: z.number().int().nullable(),
  }),
  /** AdNest's estimate; null level when nothing shows how it relates to the business. */
  business_relevance: z.object({ level: levelSchema.nullable(), reasons: z.array(z.string()) }),
  /** How far the figures can be trusted, from the number of clicks behind them. */
  confidence: levelSchema,
  evidence: z.array(competitiveEvidenceSchema),
  recommendation: z.object({
    action: z.string(),
    /** True when acting would change Google Ads, so it goes through an owner's approval. */
    requires_approval: z.boolean(),
  }),
});
export type CompetitiveOpportunity = z.infer<typeof competitiveOpportunitySchema>;

export const competitiveMapSchema = z.object({
  has_google_ads: z.boolean(),
  currency: z.string().nullable(),
  period: z.object({ from: z.string(), to: z.string() }),
  opportunities: z.array(competitiveOpportunitySchema),
  /** Niche Intelligence findings about competitors and click prices, with their sources. */
  competitor_evidence: z.array(researchFindingSchema),
  niche_checked_at: timestampSchema.nullable(),
  /** Data the map would use but cannot have today, and why. */
  unavailable: z.array(z.object({ name: z.string(), reason: z.string() })),
});
export type CompetitiveMap = z.infer<typeof competitiveMapSchema>;
