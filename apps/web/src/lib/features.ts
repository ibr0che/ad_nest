import type { Capability } from '@adnest/shared';

/**
 * Features AdNest has today, in plain words (the admin Plan page). A capability that maps to
 * null is reserved for a feature not built yet (Merchant Center, API access...) and is not
 * shown as included, so nobody is told they have something that does not exist.
 */
export const FEATURE_LABELS: Readonly<Record<Capability, string | null>> = {
  AI_ADVISOR: 'AI advisor',
  CAMPAIGN_PLANNING: 'Campaign planning',
  GOOGLE_ADS_ANALYSIS: 'Account audit',
  SHOPIFY_INTELLIGENCE: 'Business summary from Shopify',
  RECOMMENDATIONS: 'Things that need your attention',
  GOOGLE_ADS_WRITE: 'Applying approved changes in Google Ads',
  SEARCH_TERM_OPTIMIZATION: 'Adding keywords and negatives',
  CREATIVE_STUDIO: 'Ad ideas',
  CAMPAIGN_CREATION: 'Creating campaigns in Google Ads',
  LANDING_PAGE_BUILDER: 'Landing pages',
  AUTOPILOT: 'Autopilot: routine budget changes within your limits',
  COPILOT: null,
  MERCHANT_CENTER: null,
  SHOPIFY_INTELLIGENCE_ADVANCED: null,
  ADVANCED_AUTOMATION: null,
  MULTI_STORE: null,
  ADVANCED_REPORTING: null,
  TEAM_ACCESS: null,
  PORTFOLIO_DASHBOARD: null,
  MULTI_ACCOUNT: null,
  BULK_ACTIONS: null,
  API_ACCESS: null,
};

/**
 * Names for capabilities reserved for features AdNest has not built yet, for "coming later"
 * lists. Copilot is not listed: it is the way of working that applying approved changes
 * gives, not a feature of its own.
 */
export const RESERVED_LABELS: Readonly<Partial<Record<Capability, string>>> = {
  MERCHANT_CENTER: 'Merchant Center',
  SHOPIFY_INTELLIGENCE_ADVANCED: 'Deeper Shopify insights',
  ADVANCED_AUTOMATION: 'Custom automation rules',
  MULTI_STORE: 'Several stores and ad accounts',
  ADVANCED_REPORTING: 'Advanced reporting',
  TEAM_ACCESS: 'Team roles',
  PORTFOLIO_DASHBOARD: 'Portfolio dashboard',
  MULTI_ACCOUNT: 'Managing many businesses',
  BULK_ACTIONS: 'Bulk actions',
  API_ACCESS: 'API access',
};
