import { describe, expect, it } from 'vitest';
import type { AccountBrain, MarketResearch, Opportunity, PlanKeyword } from '@adnest/shared';
import { forecastPlan, forecastReasons, FORECAST_MIN_CLICKS } from '../planning/forecast';
import { buildEvidence } from '../planning/flightEvidence';
import { checkFlightWords } from '../planning/searchPlan';
import type { SearchTermDay } from '../repositories/types';

const kw = (text: string, match_type: PlanKeyword['match_type'] = 'phrase'): PlanKeyword => ({
  text,
  match_type,
});

const term = (search_term: string, over: Partial<SearchTermDay> = {}): SearchTermDay => ({
  date: '2026-12-01',
  campaign_id: 'c1',
  ad_group_external_id: '1',
  search_term,
  status: 'none',
  impressions: 100,
  clicks: 10,
  cost_micros: 20_000_000,
  conversions: 1,
  conversion_value_micros: 0,
  ...over,
});

const names = new Map([
  ['c1', 'Boards - US'],
  ['c2', 'Brand'],
]);

const base = {
  keywords: [kw('snowboard'), kw('buy snowboard', 'exact')],
  dailyBudgetMicros: 50_000_000,
  terms: [] as SearchTermDay[],
  campaignNames: names,
  trackingRecording: true,
};

describe('forecastPlan', () => {
  it('no history: every figure unknown with a reason, never zero', () => {
    const { forecast, matchedTerms } = forecastPlan(base);
    expect(matchedTerms).toEqual([]);
    expect(forecast.keywords_with_history).toBe(0);
    expect(forecast.keywords_total).toBe(2);
    for (const key of [
      'matched_clicks',
      'matched_cost_micros',
      'matched_conversions',
      'cost_per_click_micros',
      'conversion_rate',
      'clicks_per_day',
      'conversions_per_day',
      'cost_per_conversion_micros',
    ] as const) {
      expect(forecast[key].value).toBeNull();
      expect(forecast[key].kind).toBeNull();
      expect(forecast[key].note.length).toBeGreaterThan(0);
    }
    // The budget cap is known without history.
    expect(forecast.max_month_spend_micros).toMatchObject({
      value: 1_520_000_000,
      kind: 'derived',
    });
    expect(forecast.google_forecast.available).toBe(false);
  });

  it(`below ${FORECAST_MIN_CLICKS} clicks a click is not priced`, () => {
    const { forecast } = forecastPlan({ ...base, terms: [term('snowboard sale', { clicks: 19 })] });
    expect(forecast.matched_clicks).toMatchObject({ value: 19, kind: 'reported' });
    expect(forecast.cost_per_click_micros.value).toBeNull();
    expect(forecast.clicks_per_day.value).toBeNull();
  });

  it('derives cost per click and estimates clicks a day from the budget', () => {
    const { forecast } = forecastPlan({
      ...base,
      terms: [
        term('cheap snowboard'),
        term('snowboard boots', { clicks: 30, cost_micros: 40_000_000, conversions: 3 }),
      ],
    });
    // 40 clicks, 60 currency units: 1.5 a click.
    expect(forecast.cost_per_click_micros).toMatchObject({ value: 1_500_000, kind: 'derived' });
    expect(forecast.conversion_rate).toMatchObject({ value: 0.1, kind: 'derived' });
    expect(forecast.clicks_per_day).toMatchObject({ value: 33.3, kind: 'estimated' });
    expect(forecast.conversions_per_day).toMatchObject({ value: 3.33, kind: 'estimated' });
    expect(forecast.cost_per_conversion_micros).toMatchObject({
      value: 15_000_000,
      kind: 'estimated',
    });
  });

  it('conversion figures are unknown when tracking does not record', () => {
    const { forecast } = forecastPlan({
      ...base,
      trackingRecording: false,
      terms: [term('snowboard', { clicks: 40 })],
    });
    expect(forecast.cost_per_click_micros.value).not.toBeNull();
    expect(forecast.matched_conversions.value).toBeNull();
    expect(forecast.conversion_rate.value).toBeNull();
    expect(forecast.conversions_per_day.value).toBeNull();
    expect(forecast.cost_per_conversion_micros.value).toBeNull();
  });

  it('phrase matches words in order, exact matches the whole search', () => {
    const { forecast, matchedTerms } = forecastPlan({
      ...base,
      keywords: [kw('buy snowboard', 'exact'), kw('red board')],
      terms: [
        term('buy snowboard'),
        term('buy snowboard online'),
        term('board red'),
        term('big red board'),
      ],
    });
    expect(matchedTerms.sort()).toEqual(['big red board', 'buy snowboard']);
    expect(forecast.keywords_with_history).toBe(2);
  });

  it('lists the campaigns the matched searches already reach', () => {
    const { forecast } = forecastPlan({
      ...base,
      terms: [
        term('snowboard', { campaign_id: 'c2' }),
        term('snowboard', { campaign_id: 'c1' }),
        term('ski', { campaign_id: 'c3' }),
      ],
    });
    expect(forecast.overlap_campaigns).toEqual(['Boards - US', 'Brand']);
  });

  it('no daily budget: no clicks a day and no monthly cap', () => {
    const { forecast } = forecastPlan({
      ...base,
      dailyBudgetMicros: null,
      terms: [term('snowboard', { clicks: 40 })],
    });
    expect(forecast.clicks_per_day.value).toBeNull();
    expect(forecast.max_month_spend_micros.value).toBeNull();
  });
});

describe('buildEvidence', () => {
  const brain = {
    generated_at: '2026-12-15T00:00:00.000Z',
    business: {
      currency: { known: true, value: 'USD', source: 'owner' },
      monthly_budget_micros: { known: true, value: 1_000_000_000, source: 'owner' },
      locations: { known: true, value: ['San Diego'], source: 'owner' },
      website: { known: false, why: 'The owner has not said.' },
      competitors: { known: false, why: 'The owner has not said.' },
    },
    google_ads: {
      conversion_tracking: {
        known: true,
        source: 'google_ads',
        value: {
          status: 'recording',
          counted_actions: 2,
          last_conversion_date: '2026-12-14',
          days_since_last_conversion: 1,
        },
      },
    },
  } as unknown as AccountBrain;

  const research = {
    status: 'done',
    findings: [
      {
        category: 'keyword_themes',
        observation: 'People search for snowboard sizes.',
        basis: 'fact',
        confidence: 'high',
        relevance: 'high',
        sources: [
          {
            url: 'https://a.example',
            source_type: 'public_web',
            checked_at: '2026-12-14T00:00:00.000Z',
          },
        ],
      },
      {
        category: 'competitor_offers',
        observation: 'Competitors lead with free returns.',
        basis: 'inference',
        confidence: 'medium',
        relevance: 'high',
        sources: [
          {
            url: 'https://b.example',
            source_type: 'public_web',
            checked_at: '2026-12-14T00:00:00.000Z',
          },
        ],
      },
    ],
  } as unknown as MarketResearch;

  const opportunity = {
    id: 'audit:waste:c1',
    type: 'search_term_waste',
    title: 'Searches for jobs cost money',
    explanation: 'Job searches clicked your ads.',
  } as unknown as Opportunity;

  it('maps Niche Intelligence categories and opportunity types to topics', () => {
    const { matchedTerms } = forecastPlan({ ...base, terms: [term('snowboard')] });
    const evidence = buildEvidence({ brain, research, opportunities: [opportunity], matchedTerms });
    const byId = new Map(evidence.map((e) => [e.id, e]));
    expect(byId.get('niche:0')).toMatchObject({
      kind: 'reported',
      supports: ['keywords'],
      url: 'https://a.example',
    });
    expect(byId.get('niche:1')).toMatchObject({ kind: 'estimated', supports: ['messaging'] });
    expect(byId.get('opp:audit:waste:c1')).toMatchObject({
      source: 'opportunity',
      supports: ['negatives'],
    });
    expect(byId.get('history:terms')).toMatchObject({
      source: 'account_history',
      supports: ['keywords'],
    });
    expect(byId.get('brain:monthly_budget')?.supports).toEqual(['budget']);
    expect(byId.get('brain:conversion_tracking')?.supports).toEqual(['bidding', 'tracking']);
    expect(byId.get('brain:locations')?.detail).toBe('San Diego');
  });

  it('unknown brain facts and unfinished research are not evidence', () => {
    const evidence = buildEvidence({
      brain,
      research: { ...research, status: 'running' },
      opportunities: [],
      matchedTerms: [],
    });
    const ids = evidence.map((e) => e.id);
    expect(ids).not.toContain('brain:website');
    expect(ids).not.toContain('brain:competitors');
    expect(ids.some((id) => id.startsWith('niche:'))).toBe(false);
    expect(ids).not.toContain('history:terms');
  });

  it('works with nothing loaded', () => {
    expect(
      buildEvidence({ brain: null, research: null, opportunities: [], matchedTerms: [] }),
    ).toEqual([]);
  });
});

describe('checkFlightWords', () => {
  const ids = new Set(['niche:0', 'history:terms']);
  const groups = new Set(['Boards', 'Boots']);
  const words = (over: Record<string, unknown> = {}) => ({
    business_outcome: 'More online orders.',
    negative_strategy: 'Keep out job searches.',
    research_summary: 'Searchers compare sizes.',
    keyword_themes: [],
    ...over,
  });

  it('drops sentences with digits or money', () => {
    const out = checkFlightWords(
      words({
        business_outcome: 'About 30 orders a month. More online orders.',
        research_summary:
          'Clicks cost $2 here. Prices rise 10% in winter. Searchers compare sizes.',
      }),
      { evidenceIds: ids, adGroupNames: groups },
    );
    expect(out.business_outcome).toBe('More online orders.');
    expect(out.research_summary).toBe('Searchers compare sizes.');
  });

  it('leaves a field out when nothing passes', () => {
    const out = checkFlightWords(words({ negative_strategy: 'Block 5 terms.' }), {
      evidenceIds: ids,
      adGroupNames: groups,
    });
    expect(out.negative_strategy).toBeUndefined();
  });

  it('drops unknown evidence ids and ad groups', () => {
    const out = checkFlightWords(
      words({
        keyword_themes: [
          {
            theme: 'Snowboards',
            why: 'People search for them.',
            ad_groups: ['Boards', 'Skis'],
            evidence_ids: ['niche:0', 'niche:9'],
          },
          { theme: 'Nothing', why: 'Made up.', ad_groups: ['Skis'], evidence_ids: [] },
        ],
      }),
      { evidenceIds: ids, adGroupNames: groups },
    );
    expect(out.keyword_themes).toEqual([
      {
        theme: 'Snowboards',
        why: 'People search for them.',
        ad_groups: ['Boards'],
        evidence_ids: ['niche:0'],
      },
    ]);
  });

  it('matches ad groups whatever the case and spacing, keeping the plan’s spelling', () => {
    const out = checkFlightWords(
      words({
        keyword_themes: [
          { theme: 'Boards', why: 'Why.', ad_groups: ['  boards ', 'BOOTS'], evidence_ids: [] },
        ],
      }),
      { evidenceIds: ids, adGroupNames: groups },
    );
    expect(out.keyword_themes?.[0]?.ad_groups).toEqual(['Boards', 'Boots']);
  });

  it('caps themes at 8', () => {
    const theme = (n: string) => ({
      theme: `Theme ${n}`,
      why: 'Why.',
      ad_groups: ['Boards'],
      evidence_ids: [],
    });
    const out = checkFlightWords(words({ keyword_themes: 'abcdefghij'.split('').map(theme) }), {
      evidenceIds: ids,
      adGroupNames: groups,
    });
    expect(out.keyword_themes).toHaveLength(8);
  });
});

describe('forecastReasons', () => {
  it('names competing campaigns as a risk and the forecast basis for confidence', () => {
    const { forecast } = forecastPlan({
      ...base,
      terms: [term('snowboard', { campaign_id: 'c2' })],
    });
    const reasons = forecastReasons(forecast);
    expect(reasons.risk).toEqual([expect.stringContaining('Brand')]);
    expect(reasons.confidence).toEqual([expect.stringContaining('1 of 2 keywords')]);
  });

  it('says there is no forecast from the account without history', () => {
    const reasons = forecastReasons(forecastPlan(base).forecast);
    expect(reasons.risk).toEqual([]);
    expect(reasons.confidence).toEqual([
      expect.stringContaining('no forecast from your own figures'),
    ]);
  });
});
