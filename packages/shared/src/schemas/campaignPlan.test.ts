import { describe, expect, it } from 'vitest';
import { asksForNewCampaign } from './campaignPlan';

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
  ])('leaves "%s" to the chat', (message) => {
    expect(asksForNewCampaign(message)).toBe(false);
  });
});
