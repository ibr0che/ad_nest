import { describe, expect, it } from 'vitest';
import type { BusinessSummary, Campaign } from '@adnest/shared';
import {
  campaignState,
  conversionTracking,
  reviewRecommendations,
} from '../metrics/accountSignals';
import {
  parseCampaignStates,
  parseConversionActions,
  parseRecommendations,
} from '../services/googleAdsAccountSignals';
import {
  buildSuggestionRequest,
  knowledgeSignals,
  type PromptContext,
} from '../ai/suggestionPrompt';
import type { StoredConversionAction } from '../repositories/types';
import { ORG_A } from './helpers';

const ids = new Map([['11', 'c-uuid']]);

describe('reading Google’s answers', () => {
  it('keeps each campaign’s type, strategy, status and reasons', () => {
    expect(
      parseCampaignStates(
        [
          {
            campaign: {
              id: '11',
              advertisingChannelType: 'SEARCH',
              biddingStrategyType: 'MAXIMIZE_CONVERSIONS',
              primaryStatus: 'LIMITED',
              primaryStatusReasons: ['BUDGET_CONSTRAINED', 'BUDGET_CONSTRAINED', 'not an enum'],
            },
          },
          { campaign: { id: '99', primaryStatus: 'ELIGIBLE' } },
        ],
        ids,
      ),
    ).toEqual([
      {
        campaign_id: 'c-uuid',
        channel_type: 'SEARCH',
        bidding_strategy_type: 'MAXIMIZE_CONVERSIONS',
        primary_status: 'LIMITED',
        primary_status_reasons: ['BUDGET_CONSTRAINED'],
        optimization_score: null,
        search_impression_share: null,
        search_budget_lost_impression_share: null,
        search_rank_lost_impression_share: null,
        ad_strengths: [],
      },
    ]);
  });

  it('adds optimization score, impression share and Ad Strength when Google sent them', () => {
    const [state] = parseCampaignStates(
      [{ campaign: { id: '11', optimizationScore: 0.734 } }],
      ids,
      [
        {
          campaign: { id: '11' },
          metrics: {
            searchImpressionShare: 0.0999,
            searchBudgetLostImpressionShare: 0.9001,
            searchRankLostImpressionShare: 1.5,
          },
        },
      ],
      [
        { campaign: { id: '11' }, adGroupAd: { adStrength: 'POOR' } },
        { campaign: { id: '11' }, adGroupAd: { adStrength: 'GOOD' } },
        { campaign: { id: '11' }, adGroupAd: { adStrength: 'NO_ADS' } },
        { campaign: { id: '99' }, adGroupAd: { adStrength: 'EXCELLENT' } },
      ],
    );
    expect(state).toMatchObject({
      optimization_score: 0.734,
      search_impression_share: 0.0999,
      search_budget_lost_impression_share: 0.9001,
      // Outside 0-1: not trusted.
      search_rank_lost_impression_share: null,
      ad_strengths: ['POOR', 'GOOD'],
    });
    expect(campaignState(state)).toMatchObject({
      optimization_score_pct: 73.4,
      search_impression_share_last_30_days_pct: 'under 10',
      search_impression_share_lost_to_budget_pct: 'over 90',
      search_impression_share_lost_to_rank_pct: null,
      responsive_search_ads_by_ad_strength: { Poor: 1, Good: 1 },
    });
  });

  it('reads conversion actions and the date part of Google’s dates', () => {
    expect(
      parseConversionActions([
        {
          conversionAction: {
            id: '7',
            name: 'Purchase',
            status: 'ENABLED',
            type: 'WEBPAGE',
            category: 'PURCHASE',
            includeInConversionsMetric: false,
          },
          metrics: {
            conversionLastConversionDate: '2026-11-20',
            conversionLastReceivedRequestDateTime: '2026-11-27 13:04:00',
          },
        },
        { conversionAction: { id: 'x', name: 'Bad id', status: 'ENABLED' } },
      ]),
    ).toEqual([
      {
        external_id: '7',
        name: 'Purchase',
        status: 'ENABLED',
        type: 'WEBPAGE',
        category: 'PURCHASE',
        primary_for_goal: true,
        include_in_conversions: false,
        last_conversion_date: '2026-11-20',
        last_tag_seen_date: '2026-11-27',
      },
    ]);
  });

  it('ties a recommendation to a campaign only when it names exactly one AdNest has', () => {
    const recs = parseRecommendations(
      [
        {
          recommendation: {
            resourceName: 'customers/1/recommendations/abc',
            type: 'CAMPAIGN_BUDGET',
            campaigns: ['customers/1/campaigns/11'],
            campaignBudgetRecommendation: {
              currentBudgetAmountMicros: '50000000',
              recommendedBudgetAmountMicros: '80000000',
            },
          },
        },
        {
          recommendation: {
            resourceName: 'customers/1/recommendations/def',
            type: 'MOVE_UNUSED_BUDGET',
            campaigns: ['customers/1/campaigns/11', 'customers/1/campaigns/12'],
          },
        },
        { recommendation: { resourceName: 'not a resource', type: 'KEYWORD' } },
      ],
      ids,
    );
    expect(recs).toEqual([
      {
        resource_name: 'customers/1/recommendations/abc',
        type: 'CAMPAIGN_BUDGET',
        campaign_id: 'c-uuid',
        current_budget_micros: 50_000_000,
        recommended_budget_micros: 80_000_000,
      },
      expect.objectContaining({ type: 'MOVE_UNUSED_BUDGET', campaign_id: null }),
    ]);
  });
});

const action = (overrides: Partial<StoredConversionAction> = {}): StoredConversionAction => ({
  external_id: '7',
  name: 'Purchase',
  status: 'ENABLED',
  type: 'WEBPAGE',
  category: 'PURCHASE',
  primary_for_goal: true,
  include_in_conversions: true,
  last_conversion_date: null,
  last_tag_seen_date: null,
  ...overrides,
});

describe('conversionTracking', () => {
  const status = (actions: StoredConversionAction[]) =>
    conversionTracking(actions, '2026-11-28').status;

  it('says whether tracking is set up and recording', () => {
    expect(status([])).toBe('not_set_up');
    expect(status([action({ status: 'HIDDEN' })])).toBe('not_set_up');
    expect(status([action({ include_in_conversions: false })])).toBe('not_set_up');
    expect(status([action()])).toBe('no_conversions_recorded');
    expect(status([action({ last_conversion_date: '2026-10-01' })])).toBe('no_recent_conversions');
    expect(status([action({ last_conversion_date: '2026-11-20' })])).toBe('recording');
  });

  it('works out the days since the last conversion', () => {
    expect(
      conversionTracking(
        [
          action({ last_conversion_date: '2026-11-20' }),
          action({ last_conversion_date: '2026-11-25' }),
        ],
        '2026-11-28',
      ),
    ).toMatchObject({ last_conversion_date: '2026-11-25', days_since_last_conversion: 3 });
  });
});

describe('campaignState', () => {
  it('says plainly when Google reports the budget is limiting the campaign', () => {
    expect(
      campaignState({
        campaign_id: 'c',
        channel_type: 'PERFORMANCE_MAX',
        bidding_strategy_type: 'MAXIMIZE_CONVERSION_VALUE',
        primary_status: 'LIMITED',
        primary_status_reasons: ['BUDGET_CONSTRAINED'],
        optimization_score: null,
        search_impression_share: null,
        search_budget_lost_impression_share: null,
        search_rank_lost_impression_share: null,
        ad_strengths: [],
      }),
    ).toMatchObject({
      campaign_type: 'Performance max',
      bidding_strategy: 'Maximize conversion value',
      limited_by_budget: true,
    });
    expect(campaignState(undefined)).toBeNull();
  });
});

const campaign = (overrides: Partial<Campaign> = {}): Campaign => ({
  id: 'c-uuid',
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: '11',
  name: 'Shopping',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 40,
  conversions_month: 2,
  synced_at: '2026-11-28T08:00:00.000Z',
  created_at: '2026-11-01T00:00:00.000Z',
  ...overrides,
});
const business = {
  has_store: true,
  product_links: [
    {
      campaign_id: 'c-uuid',
      campaign_name: 'Shopping',
      product_id: 'p1',
      product_title: 'Snowboard',
      confidence: 'confirmed',
      evidence: [],
    },
  ],
  stock_alerts: [
    {
      product_id: 'p1',
      product_title: 'Snowboard',
      variant_title: '150',
      sku: null,
      inventory: 4,
      units_sold: 20,
      days_of_stock: 6,
      level: 'low',
    },
  ],
  advertised_products: [{ product_id: 'p1', contribution_after_ads_micros: -5_000_000 }],
} as unknown as BusinessSummary;
const budgetRec = {
  resource_name: 'customers/1/recommendations/abc',
  type: 'CAMPAIGN_BUDGET',
  campaign_id: 'c-uuid',
  current_budget_micros: 50_000_000,
  recommended_budget_micros: 80_000_000,
};

describe('reviewRecommendations', () => {
  it('checks a budget increase against stock, money after ads, tracking and the 20% limit', () => {
    const [review] = reviewRecommendations({
      recommendations: [budgetRec],
      campaigns: [campaign()],
      business,
      tracking: 'not_set_up',
    });
    expect(review).toMatchObject({
      recommendation: 'Campaign budget',
      campaign: 'Shopping',
      current_daily_budget: 50,
      recommended_daily_budget: 80,
      change_pct: 60,
    });
    expect(review!.adnest_concerns).toHaveLength(4);
    expect(review!.adnest_concerns.join(' ')).toMatch(/Snowboard.*Snowboard.*tracking.*20%/s);
  });

  it('has no concerns when nothing stands against it', () => {
    const [review] = reviewRecommendations({
      recommendations: [{ ...budgetRec, recommended_budget_micros: 55_000_000 }],
      campaigns: [campaign()],
      business: null,
      tracking: 'recording',
    });
    expect(review!.adnest_concerns).toEqual([]);
  });
});

describe('what the AI is shown', () => {
  const context = (): PromptContext => ({
    campaigns: [campaign()],
    budget: null,
    products: [],
    productTotal: 0,
    pending: [],
    decided: [],
    // Tracking and the 20% limit still raise concerns without a store.
    business: null,
    signals: {
      campaignStates: [
        {
          campaign_id: 'c-uuid',
          channel_type: 'SHOPPING',
          bidding_strategy_type: 'MANUAL_CPC',
          primary_status: 'LIMITED',
          primary_status_reasons: ['BUDGET_CONSTRAINED'],
          optimization_score: null,
          search_impression_share: null,
          search_budget_lost_impression_share: null,
          search_rank_lost_impression_share: null,
          ad_strengths: [],
        },
      ],
      conversionActions: [action()],
      recommendations: [budgetRec],
      conversionActionsSyncedAt: '2026-11-28T08:00:00.000Z',
    },
    today: new Date('2026-11-28T12:00:00Z'),
  });
  const shown = (user: string) =>
    JSON.parse(user.slice(user.indexOf('<account_data>') + 14, user.indexOf('</account_data>')));

  it('gets each campaign’s Google status, tracking and reviewed recommendations', () => {
    const data = shown(buildSuggestionRequest(context()));
    expect(data.campaigns[0].google_status).toMatchObject({
      campaign_type: 'Shopping',
      limited_by_budget: true,
    });
    expect(data.conversion_tracking).toMatchObject({
      status: 'no_conversions_recorded',
      checked_on: '2026-11-28',
    });
    expect(data.google_recommendations[0].adnest_concerns.length).toBeGreaterThan(0);
  });

  it('picks the knowledge about tracking and Google’s recommendations', () => {
    const signals = knowledgeSignals(context());
    expect(signals.has('no_conversions')).toBe(true);
    expect(signals.has('google_recommendations')).toBe(true);
    const user = buildSuggestionRequest(context());
    expect(user).toContain('strategy.decisions.google_recommendations');
    expect(user).toContain('strategy.conversions.tracking_first');
  });

  it('gets none of it for sample campaigns only', () => {
    const data = shown(
      buildSuggestionRequest({ ...context(), campaigns: [campaign({ source: 'sample' })] }),
    );
    expect(data.conversion_tracking).toBeUndefined();
    expect(data.campaigns[0].google_status).toBeUndefined();
  });
});

describe('Google’s placeholder dates', () => {
  it('treats a date before 2000 as unknown', () => {
    const [action] = parseConversionActions([
      {
        conversionAction: { id: '8', name: 'Page view', status: 'ENABLED' },
        metrics: { conversionLastReceivedRequestDateTime: '1969-12-31 16:00:00' },
      },
    ]);
    expect(action!.last_tag_seen_date).toBeNull();
  });
});

describe('recommendations as Google can send them', () => {
  const rec = (type: string, id: string, campaignId: string | null = 'c-uuid') => ({
    resource_name: `customers/1/recommendations/${id}`,
    type,
    campaign_id: campaignId,
    current_budget_micros: null,
    recommended_budget_micros: null,
  });

  it('counts repeated kinds per campaign, budget ones first', () => {
    const review = reviewRecommendations({
      recommendations: [
        ...Array.from({ length: 32 }, (_, i) => rec('KEYWORD', `k${i}`)),
        rec('CALLOUT_ASSET', 'a1'),
        rec('CAMPAIGN_BUDGET', 'b1'),
      ],
      campaigns: [campaign()],
      business: null,
      tracking: 'recording',
    });
    expect(review.map((r) => [r.recommendation, r.count])).toEqual([
      ['Campaign budget', 1],
      ['Keyword', 32],
      ['Callout asset', 1],
    ]);
  });

  it('still checks a budget recommendation whose amounts are unknown', () => {
    const [review] = reviewRecommendations({
      recommendations: [rec('CAMPAIGN_BUDGET', 'b1')],
      campaigns: [campaign()],
      business,
      tracking: 'no_conversions_recorded',
    });
    expect(review).toMatchObject({ recommended_daily_budget: null, change_pct: null });
    // Stock, money after ads and tracking; the 20% check needs the amounts.
    expect(review!.adnest_concerns).toHaveLength(3);
  });
});
