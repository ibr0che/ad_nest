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
