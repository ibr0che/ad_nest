import {
  PLAN_IDS,
  type ApprovalKind,
  type Capability,
  type LimitKey,
  type Limits,
  type PlanId,
  type UsageFeature,
} from '@adnest/shared';

/** The limits metered through the usage ledger, per usage period. */
export type UsageLimit = Extract<
  LimitKey,
  'maxAIUsage' | 'maxCreativeGenerations' | 'maxLandingPageBuilds'
>;
export const USAGE_LIMITS: readonly UsageLimit[] = [
  'maxAIUsage',
  'maxCreativeGenerations',
  'maxLandingPageBuilds',
];

/**
 * Which usage limits each metered feature uses. Every AI operation counts toward
 * `maxAIUsage`; ad ideas and landing pages also have their own limit.
 */
export const FEATURE_LIMITS: Readonly<Record<UsageFeature, readonly UsageLimit[]>> = {
  ai_question: ['maxAIUsage'],
  ai_analysis: ['maxAIUsage'],
  campaign_plan_generation: ['maxAIUsage'],
  creative_generation: ['maxAIUsage', 'maxCreativeGenerations'],
  landing_page_generation: ['maxAIUsage', 'maxLandingPageBuilds'],
};

/** The features a usage limit counts; null: every feature. */
export const LIMIT_FEATURES: Readonly<Record<UsageLimit, readonly UsageFeature[] | null>> = {
  maxAIUsage: null,
  maxCreativeGenerations: ['creative_generation'],
  maxLandingPageBuilds: ['landing_page_generation'],
};

/** Limits on things an organization has (not usage): over them after a downgrade is shown. */
export const RESOURCE_LIMITS = [
  'maxGoogleAdsAccounts',
  'maxShopifyStores',
  'maxTeamMembers',
] as const;

/** Plans in ascending order, for telling an upgrade from a downgrade. */
export function planRank(plan: PlanId): number {
  return PLAN_IDS.indexOf(plan);
}

/**
 * What each plan includes. **The one place plan contents are decided**: change a number or
 * move a capability here and every check follows. Code elsewhere asks for a capability or a
 * limit (`entitlements/service.ts`), never for a plan name.
 *
 * Money is in micros of `AD_SPEND_LIMIT_CURRENCY` (USD). A null limit means no limit.
 * Usage limits count per usage period (the subscription's period, else the calendar month).
 */
export type PlanDefinition = {
  name: string;
  /** What the plan is for, in the customer's words (the pricing page). */
  tagline: string;
  /** A display price. */
  priceLabel: string;
  /** Shown as the most popular plan. */
  highlight: boolean;
  capabilities: readonly Capability[];
  limits: Limits;
};

const USD = 1_000_000;

const STARTER_CAPABILITIES: readonly Capability[] = [
  'AI_ADVISOR',
  'CAMPAIGN_PLANNING',
  'GOOGLE_ADS_ANALYSIS',
  'SHOPIFY_INTELLIGENCE',
  'RECOMMENDATIONS',
  // Ad ideas with a small allowance: every plan gets the same quality of writing.
  'CREATIVE_STUDIO',
];
const GROWTH_CAPABILITIES: readonly Capability[] = [
  ...STARTER_CAPABILITIES,
  'COPILOT',
  'GOOGLE_ADS_WRITE',
  'MERCHANT_CENTER',
  'SHOPIFY_INTELLIGENCE_ADVANCED',
  'SEARCH_TERM_OPTIMIZATION',
  'CAMPAIGN_CREATION',
];
const PRO_CAPABILITIES: readonly Capability[] = [
  ...GROWTH_CAPABILITIES,
  'AUTOPILOT',
  'ADVANCED_AUTOMATION',
  'MULTI_STORE',
  'LANDING_PAGE_BUILDER',
  'ADVANCED_REPORTING',
];
const AGENCY_CAPABILITIES: readonly Capability[] = [
  ...PRO_CAPABILITIES,
  'TEAM_ACCESS',
  'PORTFOLIO_DASHBOARD',
  'MULTI_ACCOUNT',
  'BULK_ACTIONS',
  'API_ACCESS',
];

export const PLANS: Readonly<Record<PlanId, PlanDefinition>> = {
  starter: {
    name: 'Starter',
    tagline: 'Tell me what to do.',
    priceLabel: '$29 a month',
    highlight: false,
    capabilities: STARTER_CAPABILITIES,
    limits: {
      maxGoogleAdsAccounts: 1,
      maxShopifyStores: 1,
      maxMonthlyAdSpend: 5_000 * USD,
      maxAIUsage: 200,
      maxCreativeGenerations: 10,
      maxLandingPageBuilds: 0,
      maxTeamMembers: 2,
    },
  },
  growth: {
    name: 'Growth',
    tagline: 'Do it after I approve.',
    priceLabel: '$79 a month',
    highlight: true,
    capabilities: GROWTH_CAPABILITIES,
    limits: {
      maxGoogleAdsAccounts: 2,
      maxShopifyStores: 2,
      maxMonthlyAdSpend: 25_000 * USD,
      maxAIUsage: 1_000,
      maxCreativeGenerations: 100,
      maxLandingPageBuilds: 0,
      maxTeamMembers: 5,
    },
  },
  pro: {
    name: 'Pro',
    tagline: 'Handle approved routine work automatically.',
    priceLabel: '$199 a month',
    highlight: false,
    capabilities: PRO_CAPABILITIES,
    limits: {
      maxGoogleAdsAccounts: 5,
      maxShopifyStores: 5,
      maxMonthlyAdSpend: 100_000 * USD,
      maxAIUsage: 5_000,
      maxCreativeGenerations: 500,
      maxLandingPageBuilds: 100,
      maxTeamMembers: 10,
    },
  },
  agency: {
    name: 'Agency',
    tagline: 'Manage many businesses.',
    priceLabel: 'Custom',
    highlight: false,
    capabilities: AGENCY_CAPABILITIES,
    limits: {
      maxGoogleAdsAccounts: 25,
      maxShopifyStores: 25,
      // Custom: set per agency with an admin override.
      maxMonthlyAdSpend: null,
      maxAIUsage: 25_000,
      maxCreativeGenerations: 2_500,
      maxLandingPageBuilds: 500,
      maxTeamMembers: 50,
    },
  },
};

/**
 * The plan of an organization with no subscription row (every new sign-up). Agency for now
 * (the owner, 2026-12-10), while customers are not shown plans.
 */
export const DEFAULT_PLAN: PlanId = 'agency';

/**
 * What approving each kind of change needs, on top of being an owner. Checked when the
 * change is approved (when it would be sent to Google Ads), so a change queued under a
 * bigger plan cannot be applied after a downgrade. Proposing and rejecting need none.
 */
export const APPROVAL_CAPABILITIES: Readonly<Record<ApprovalKind, readonly Capability[]>> = {
  'campaign.set_daily_budget': ['GOOGLE_ADS_WRITE'],
  'campaign.set_status': ['GOOGLE_ADS_WRITE'],
  'campaign.create': ['GOOGLE_ADS_WRITE', 'CAMPAIGN_CREATION'],
  'keyword.set_status': ['GOOGLE_ADS_WRITE'],
  'keyword.set_bid': ['GOOGLE_ADS_WRITE'],
  'keyword.add': ['GOOGLE_ADS_WRITE', 'SEARCH_TERM_OPTIMIZATION'],
  'campaign.remove': ['GOOGLE_ADS_WRITE'],
  'keyword.add_negative': ['GOOGLE_ADS_WRITE', 'SEARCH_TERM_OPTIMIZATION'],
  'ad.create_rsa': ['GOOGLE_ADS_WRITE', 'CREATIVE_STUDIO'],
  'ad.set_status': ['GOOGLE_ADS_WRITE'],
  'ad_group.set_status': ['GOOGLE_ADS_WRITE'],
};

/** Plain names for refusals. */
export const CAPABILITY_NAMES: Readonly<Record<Capability, string>> = {
  AI_ADVISOR: 'the AI advisor',
  CAMPAIGN_PLANNING: 'campaign planning',
  GOOGLE_ADS_ANALYSIS: 'Google Ads analysis',
  SHOPIFY_INTELLIGENCE: 'Shopify insights',
  RECOMMENDATIONS: 'recommendations',
  COPILOT: 'Copilot mode',
  GOOGLE_ADS_WRITE: 'applying changes in Google Ads',
  MERCHANT_CENTER: 'Merchant Center',
  SHOPIFY_INTELLIGENCE_ADVANCED: 'advanced Shopify insights',
  SEARCH_TERM_OPTIMIZATION: 'search-term optimization',
  CREATIVE_STUDIO: 'ad creative tools',
  CAMPAIGN_CREATION: 'creating campaigns',
  AUTOPILOT: 'Autopilot',
  ADVANCED_AUTOMATION: 'advanced automation',
  MULTI_STORE: 'several stores',
  LANDING_PAGE_BUILDER: 'landing pages',
  ADVANCED_REPORTING: 'advanced reporting',
  TEAM_ACCESS: 'team access',
  PORTFOLIO_DASHBOARD: 'the portfolio dashboard',
  MULTI_ACCOUNT: 'managing several accounts',
  BULK_ACTIONS: 'bulk actions',
  API_ACCESS: 'API access',
};

export const LIMIT_NAMES: Readonly<Record<keyof Limits, string>> = {
  maxGoogleAdsAccounts: 'Google Ads accounts',
  maxShopifyStores: 'Shopify stores',
  maxMonthlyAdSpend: 'monthly ad spend',
  maxAIUsage: 'AI requests this period',
  maxCreativeGenerations: 'ad idea generations this period',
  maxLandingPageBuilds: 'landing page builds this period',
  maxTeamMembers: 'team members',
};
