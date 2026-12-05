/**
 * The Campaigns page's tabs, in order; the first is shown when the address names none.
 * - `google`: the campaigns already in Google Ads;
 * - `waiting`: what is awaiting approval (changes, and planned campaigns not created yet).
 */
export const CAMPAIGN_VIEWS = ['google', 'waiting'] as const;
export type CampaignView = (typeof CAMPAIGN_VIEWS)[number];

export const isCampaignView = (value: string | null): value is CampaignView =>
  CAMPAIGN_VIEWS.includes(value as CampaignView);
