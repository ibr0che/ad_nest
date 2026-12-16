import type {
  AccountBrain,
  BrainFact,
  MarketResearch,
  Opportunity,
  OpportunityType,
  PlanEvidence,
  PlanTopic,
  ResearchCategory,
} from '@adnest/shared';
import { formatAmount } from '../metrics/attention';
import { HISTORY_DAYS } from './forecast';

/*
 * The evidence a Flight Plan was built from, put in one shape by code. Pure. Each item says
 * which part of the plan it speaks to. Unknown facts are not evidence.
 */

const MAX_NICHE = 12;
const MAX_OPPORTUNITIES = 8;
const MAX_TERMS_SHOWN = 8;

const NICHE_TOPICS: Record<ResearchCategory, PlanTopic[]> = {
  search_intent: ['keywords'],
  keyword_themes: ['keywords'],
  search_demand: ['keywords'],
  cpc_pressure: ['bidding', 'budget'],
  competitor_positioning: ['messaging'],
  competitor_offers: ['messaging'],
  seasonality: ['budget'],
  niche_considerations: ['risk'],
  policy: ['risk'],
};

const NICHE_LABELS: Record<ResearchCategory, string> = {
  search_intent: 'What searchers want',
  keyword_themes: 'Keyword themes',
  search_demand: 'Search demand',
  cpc_pressure: 'Competition and cost per click',
  competitor_positioning: 'How competitors present themselves',
  competitor_offers: 'What competitors offer',
  seasonality: 'Seasonality',
  niche_considerations: 'Things to know in your niche',
  policy: 'Google Ads policy',
};

const OPPORTUNITY_TOPICS: Partial<Record<OpportunityType, PlanTopic[]>> = {
  keyword_opportunity: ['keywords'],
  search_term_waste: ['negatives'],
  tracking_problem: ['tracking'],
  budget_constraint: ['budget'],
};

const value = <T>(fact: BrainFact<T> | undefined): T | null =>
  fact && fact.known ? fact.value : null;

export function buildEvidence(input: {
  brain: AccountBrain | null;
  research: MarketResearch | null;
  opportunities: Opportunity[];
  /** Searches in the account the plan's keywords match (`forecastPlan`); none before it has keywords. */
  matchedTerms: string[];
}): PlanEvidence[] {
  const out: PlanEvidence[] = [];
  const { brain, research } = input;

  if (brain) {
    const at = brain.generated_at;
    const add = (id: string, label: string, detail: string, supports: PlanTopic[]) =>
      out.push({
        id: `brain:${id}`,
        source: 'account_brain',
        label,
        detail,
        kind: 'reported',
        url: null,
        checked_at: at,
        supports,
      });
    const b = brain.business;
    const budget = value(b.monthly_budget_micros);
    if (budget !== null) {
      add('monthly_budget', 'Monthly ad budget', formatAmount(budget, value(b.currency) ?? 'USD'), [
        'budget',
      ]);
    }
    const tracking = value(brain.google_ads.conversion_tracking);
    if (tracking) {
      add(
        'conversion_tracking',
        'Conversion tracking',
        `${tracking.status.replace(/_/g, ' ')}; ${tracking.counted_actions} counted action${tracking.counted_actions === 1 ? '' : 's'}`,
        ['bidding', 'tracking'],
      );
    }
    const locations = value(b.locations);
    if (locations?.length) add('locations', 'Where you serve', locations.join(', '), ['location']);
    const website = value(b.website);
    if (website) add('website', 'Your website', website, ['landing_page']);
    const competitors = value(b.competitors);
    if (competitors?.length) {
      add('competitors', 'Competitors you named', competitors.join(', '), ['messaging']);
    }
  }

  if (research?.status === 'done') {
    research.findings.slice(0, MAX_NICHE).forEach((f, i) => {
      out.push({
        id: `niche:${i}`,
        source: 'niche_intelligence',
        label: NICHE_LABELS[f.category],
        detail: f.observation,
        kind: f.basis === 'fact' ? 'reported' : 'estimated',
        url: f.sources[0]?.url ?? null,
        checked_at: f.sources[0]?.checked_at ?? null,
        supports: NICHE_TOPICS[f.category],
      });
    });
  }

  for (const o of input.opportunities.slice(0, MAX_OPPORTUNITIES)) {
    out.push({
      id: `opp:${o.id}`,
      source: 'opportunity',
      label: o.title,
      detail: o.explanation,
      kind: 'derived',
      url: null,
      checked_at: null,
      supports: OPPORTUNITY_TOPICS[o.type] ?? ['risk'],
    });
  }

  if (input.matchedTerms.length > 0) {
    const shown = input.matchedTerms.slice(0, MAX_TERMS_SHOWN);
    const more = input.matchedTerms.length - shown.length;
    out.push({
      id: 'history:terms',
      source: 'account_history',
      label: `Searches in your account (last ${HISTORY_DAYS} days)`,
      detail: `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
      kind: 'reported',
      url: null,
      checked_at: null,
      supports: ['keywords'],
    });
  }
  return out;
}
