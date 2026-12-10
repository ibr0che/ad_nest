import { describe, expect, it } from 'vitest';
import {
  asksForNewCampaign,
  conversionTrackingOn,
  mentionsCreatingAds,
  searchCampaignPlanSchema,
} from './campaignPlan';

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

describe('asksForNewCampaign', () => {
  it.each([
    'Create a campaign for my snowboards',
    'create a new campaign',
    'Can you set up a Google Ads search campaign for beginner boards?',
    'I want a campaign for our winter jackets',
    'make me a new campaign for gift cards',
    'Build another campaign for the boots',
    'can I have a new campaign for helmets',
    'start a campaign',
    'I need a new search campaign targeting Denver',
    // Wordings a pilot user typed and was refused for (2026-12-01).
    'create campaign for beginner snowboards',
    'Create ad groups for my snowboards and ski wax',
    'set up an ad group for ski wax',
    'make ads for my snowboards',
    'Write an ad about our gift cards',
    'new campaign for helmets',
    'make campaigns for each product',
    'Advertise my snowboards on Google',
    'I want to promote our winter boots',
  ])('hands "%s" to the planner', (message) => {
    expect(asksForNewCampaign(message)).toBe(true);
  });

  it.each([
    'Which campaigns need my attention?',
    'Why is my new campaign not getting clicks?',
    'Launch the New product launch campaign',
    'Start the Summer sale campaign again',
    'Pause the campaigns with no conversions this month',
    'Pause a new campaign that spends too much',
    'Set up a campaign budget of $20',
    'Create a campaign on Facebook for my boots',
    'make a TikTok campaign',
    'Raise the budget of Brand search by 10%',
    'reject 2',
    'Why can’t you create ad groups?',
    'Which products should I advertise?',
    'How do I make ads for my boots?',
    'Add an ad group to the Brand search campaign',
    'write ads for the Summer sale campaign',
    'Add keywords to the ad group',
    'New product launch campaign is not getting clicks',
    'make ads for my boots on Instagram',
  ])('leaves "%s" to the chat', (message) => {
    expect(asksForNewCampaign(message)).toBe(false);
  });
});

describe('requests about a campaign the account already has', () => {
  it('leaves an ad group or ads for a named campaign to the chat', () => {
    const names = ['Brand search', 'Summer sale'];
    expect(asksForNewCampaign('create an ad for Brand search', names)).toBe(false);
    expect(asksForNewCampaign('create an ad for snowboard wax', names)).toBe(true);
    // A whole new campaign is new whatever it mentions.
    expect(asksForNewCampaign('create a campaign like Brand search for boots', names)).toBe(true);
  });
});

describe('mentionsCreatingAds', () => {
  it.each([
    'I’d love some new ads for the wax range',
    'could we get a campaign going for helmets',
    'set me up with ad groups for boots',
    'start advertising our gift cards',
    // Seen live 2026-12-01: the model offered to build it, and the check had refused.
    'could we get something going on Google for our ski wax',
  ])('lets "%s" be handed to the planner when the model asks', (message) => {
    expect(mentionsCreatingAds(message)).toBe(true);
  });

  it.each([
    'How is Brand search doing this week?',
    'Raise the budget by 10%',
    'pause my new campaign',
    'make a TikTok campaign',
    'What should I do next?',
  ])('never lets "%s" start a plan', (message) => {
    expect(mentionsCreatingAds(message)).toBe(false);
  });
});
