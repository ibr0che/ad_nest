import type { UsageFeature } from '@adnest/shared';
import type { AiRunRepository } from '../repositories/types';
import { AD_DRAFTS_PURPOSE } from '../services/adDraftService';
import { OWNER_REQUEST_PURPOSE, REVIEW_PURPOSE } from '../services/aiSuggestionService';
import { CAMPAIGN_PLAN_PURPOSE } from '../services/campaignPlanService';
import { LANDING_PAGES_PURPOSE } from '../services/landingPageService';
import { MARKET_RESEARCH_PURPOSE } from '../services/marketResearchService';

/** A model's price in US dollars per million tokens, from AI_PRICES. */
export type AiPrice = { input: number; output: number };
export type AiPrices = ReadonlyMap<string, AiPrice>;

/** The product feature each AI purpose belongs to. */
export const PURPOSE_FEATURES: Readonly<Record<string, UsageFeature>> = {
  [REVIEW_PURPOSE]: 'ai_analysis',
  [OWNER_REQUEST_PURPOSE]: 'ai_question',
  [AD_DRAFTS_PURPOSE]: 'creative_generation',
  [LANDING_PAGES_PURPOSE]: 'landing_page_generation',
  [CAMPAIGN_PLAN_PURPOSE]: 'campaign_plan_generation',
  [MARKET_RESEARCH_PURPOSE]: 'ai_analysis',
};

/**
 * The estimated cost of one call, in US dollar micros: tokens × dollars per million tokens
 * is exactly micros. Null when the model has no configured price (unknown, not free).
 */
export function estimateCostMicros(
  prices: AiPrices,
  model: string,
  inputTokens: number,
  outputTokens: number,
): number | null {
  const price = prices.get(model);
  if (!price) return null;
  return Math.round(inputTokens * price.input + outputTokens * price.output);
}

/**
 * The AI runs repository with metering filled in centrally, so no service has to: the
 * provider, the product feature, the kind of failure (services write AiError's failure,
 * or why AdNest dropped the answer, into `error`) and the estimated cost. The cost is for
 * admins only; customers cannot read that column.
 */
export function meteredAiRuns(
  aiRuns: AiRunRepository,
  { provider, prices }: { provider: string | null; prices: AiPrices },
): AiRunRepository {
  return {
    ...aiRuns,
    insert: (run) =>
      aiRuns.insert({
        ...run,
        provider: run.provider ?? provider,
        feature: run.feature ?? PURPOSE_FEATURES[run.purpose] ?? null,
        failure:
          run.failure ??
          (run.status === 'failed'
            ? run.error && /^[a-z_]{1,40}$/.test(run.error)
              ? run.error
              : 'unknown'
            : null),
        estimated_cost_micros:
          run.estimated_cost_micros ??
          estimateCostMicros(prices, run.model, run.input_tokens, run.output_tokens),
      }),
  };
}

/** AiError failures that mean the provider did not answer. */
export const PROVIDER_FAILURES = new Set([
  'not_authorized',
  'rate_limited',
  'unavailable',
  'out_of_credit',
  'no_eligible_provider',
]);
/** AiError failures where the model answered with nothing usable. */
export const OUTPUT_FAILURES = new Set(['refused', 'cut_off', 'invalid_output']);
