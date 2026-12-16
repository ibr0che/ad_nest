import { describe, expect, it } from 'vitest';
import { conversionTrackingOn, searchCampaignPlanSchema } from './campaignPlan';

describe('conversion tracking on a plan', () => {
  const stored = {
    campaign_type: 'search',
    name: 'Snowboards',
    goal: null,
    currency: 'USD',
    daily_budget_micros: 15_000_000,
    budget_why: '',
    bidding: { strategy: 'maximize_conversions', target_cpa_micros: null, why: '' },
    locations: ['United States'],
    languages: ['English'],
    networks: { google_search: true, search_partners: false, display: false },
    final_url: null,
    ad_groups: [],
    negative_keywords: [],
    summary: '',
  };

  it('reads a plan stored before the choice existed as tracking on', () => {
    const plan = searchCampaignPlanSchema.parse(stored);
    expect(conversionTrackingOn(plan)).toBe(true);
    expect(plan.bidding.cpc_bid_ceiling_micros).toBeUndefined();
  });

  it('reads a plan set up without tracking', () => {
    const plan = searchCampaignPlanSchema.parse({
      ...stored,
      conversion_tracking_enabled: false,
      objective: 'awareness',
      bidding: {
        strategy: 'target_impression_share',
        target_cpa_micros: null,
        cpc_bid_ceiling_micros: 2_000_000,
        why: '',
      },
    });
    expect(conversionTrackingOn(plan)).toBe(false);
  });
});

describe('Flight Plan parts of a plan', () => {
  const base = {
    campaign_type: 'search',
    name: 'Snowboards',
    goal: null,
    currency: 'USD',
    daily_budget_micros: 15_000_000,
    budget_why: '',
    bidding: { strategy: 'maximize_clicks', target_cpa_micros: null, why: '' },
    locations: ['United States'],
    languages: ['English'],
    networks: { google_search: true, search_partners: false, display: false },
    final_url: null,
    ad_groups: [],
    negative_keywords: [],
    summary: '',
  };
  const unknown = { value: null, kind: null, note: 'No history.' };

  it('parses a plan without Flight Plan keys', () => {
    const plan = searchCampaignPlanSchema.parse(base);
    expect(plan.evidence).toBeUndefined();
    expect(plan.forecast).toBeUndefined();
  });

  it('keeps the Flight Plan keys', () => {
    const flight = {
      business_outcome: 'More online orders of snowboards.',
      keyword_themes: [
        {
          theme: 'Snowboards',
          why: 'People search for it.',
          ad_groups: ['Boards'],
          evidence_ids: ['niche:0'],
        },
      ],
      negative_strategy: 'Keep out jobs and free searches.',
      research_summary: 'Searchers compare prices.',
      evidence: [
        {
          id: 'niche:0',
          source: 'niche_intelligence',
          label: 'Keyword themes',
          detail: 'People search for snowboards.',
          kind: 'reported',
          url: 'https://example.com',
          checked_at: '2026-12-15T00:00:00.000Z',
          supports: ['keywords'],
        },
      ],
      forecast: {
        history_days: 30,
        keywords_with_history: 0,
        keywords_total: 3,
        matched_clicks: unknown,
        matched_cost_micros: unknown,
        matched_conversions: unknown,
        cost_per_click_micros: unknown,
        conversion_rate: unknown,
        clicks_per_day: unknown,
        conversions_per_day: unknown,
        cost_per_conversion_micros: unknown,
        max_month_spend_micros: {
          value: 456_000_000,
          kind: 'derived',
          note: 'Daily budget × 30.4.',
        },
        overlap_campaigns: [],
        google_forecast: { available: false, why: 'Needs Basic access.' },
      },
    };
    const plan = searchCampaignPlanSchema.parse({ ...base, ...flight });
    expect(plan).toMatchObject(flight);
  });
});
