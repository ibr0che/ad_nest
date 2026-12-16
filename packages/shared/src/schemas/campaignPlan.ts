import { z } from 'zod';
import { businessGoalSchema } from './businessProfile';
import { campaignStatusSchema } from './campaign';
import { timestampSchema, uuidSchema } from './common';

/*
 * A proposed Google Ads campaign, built by AdNest for an owner to review. Only Search
 * campaigns for now: Shopping and Performance Max are structured differently (product data,
 * asset groups) and get their own plan shapes when they are built.
 *
 * Code decides the money, bidding, targeting and checks; the AI writes the words (names,
 * keywords, ads, summary), and code checks every one of those too. A plan is never sent to
 * Google Ads.
 */

export const PLAN_BIDDING_STRATEGIES = [
  'maximize_clicks',
  'maximize_conversions',
  'target_cpa',
  /** Awareness without conversion tracking: Google's Target impression share. */
  'target_impression_share',
] as const;
export type PlanBiddingStrategy = (typeof PLAN_BIDDING_STRATEGIES)[number];

/**
 * What a campaign set up without conversion tracking is for, chosen by the owner: traffic
 * (visits to the page, bidding Maximize clicks) or awareness (being seen at the top of the
 * search results, bidding Target impression share). Its results are judged by views, clicks,
 * click rate, cost per click and spend, never by sales or leads.
 */
export const NO_TRACKING_OBJECTIVES = ['traffic', 'awareness'] as const;
export type NoTrackingObjective = (typeof NO_TRACKING_OBJECTIVES)[number];

/** The bid strategy each objective uses: decided by code, never by the owner or the AI. */
export const OBJECTIVE_BIDDING: Record<NoTrackingObjective, PlanBiddingStrategy> = {
  traffic: 'maximize_clicks',
  awareness: 'target_impression_share',
};

/**
 * What an awareness campaign asks Google for: its ads at the top of the search results (above
 * the other results) in half of the searches they could show in. AdNest's default; the owner
 * sets only the highest amount to pay for a click, which Google requires.
 */
export const AWARENESS_TARGET = { location: 'TOP_OF_PAGE', fraction_micros: 500_000 } as const;

/**
 * Whether a plan measures conversions. Plans written before the choice existed, and every plan
 * AdNest or Autopilot writes, have it on: only an owner's edit switches it off.
 */
export const conversionTrackingOn = (plan: { conversion_tracking_enabled?: boolean }) =>
  plan.conversion_tracking_enabled !== false;

export const planKeywordSchema = z.object({
  text: z.string(),
  match_type: z.enum(['exact', 'phrase']),
});
export type PlanKeyword = z.infer<typeof planKeywordSchema>;

export const planAdSchema = z.object({
  headlines: z.array(z.string()),
  descriptions: z.array(z.string()),
  path1: z.string().nullable(),
  path2: z.string().nullable(),
});

export const planAdGroupSchema = z.object({
  name: z.string(),
  /** What searches this group is for, in a few words. */
  theme: z.string(),
  keywords: z.array(planKeywordSchema),
  negative_keywords: z.array(planKeywordSchema),
  /** Null when the ad written for it did not pass the checks. */
  ad: planAdSchema.nullable(),
});
export type PlanAdGroup = z.infer<typeof planAdGroupSchema>;

/*
 * Flight Plan parts: the evidence a plan was built from and a forecast from the account's own
 * history, both by code (`planning/flightEvidence.ts`, `planning/forecast.ts`), plus a few
 * words by the AI that code checks. All optional: plans written before them parse unchanged.
 */

/** What a piece of evidence speaks to on the plan. */
export const PLAN_TOPICS = [
  'budget',
  'bidding',
  'tracking',
  'location',
  'landing_page',
  'keywords',
  'negatives',
  'messaging',
  'risk',
] as const;
export type PlanTopic = (typeof PLAN_TOPICS)[number];

/** reported: Google or a cited page states it. derived: computed from reported figures.
 * estimated: a projection or judgement. Same meaning as the Competitive Map's kinds (not
 * imported: approval.ts imports this file, and competitiveMap.ts imports approval.ts). */
const figureKindSchema = z.enum(['reported', 'derived', 'estimated']);

/** A figure with where it came from; `value` null means unknown, and `note` says why. */
export const planFigureSchema = z.object({
  value: z.number().nullable(),
  kind: figureKindSchema.nullable(),
  note: z.string(),
});
export type PlanFigure = z.infer<typeof planFigureSchema>;

export const planEvidenceSchema = z.object({
  id: z.string(),
  source: z.enum(['account_brain', 'niche_intelligence', 'opportunity', 'account_history']),
  label: z.string(),
  detail: z.string(),
  kind: figureKindSchema,
  /** The public page, for Niche Intelligence evidence. */
  url: z.string().nullable(),
  checked_at: timestampSchema.nullable(),
  supports: z.array(z.enum(PLAN_TOPICS)),
});
export type PlanEvidence = z.infer<typeof planEvidenceSchema>;

/**
 * What the plan's keywords did in the account's own search terms, and what the budget would
 * buy at those prices. Never written by a model. Google's own forecast is not available yet.
 */
export const planForecastSchema = z.object({
  history_days: z.number().int(),
  keywords_with_history: z.number().int(),
  keywords_total: z.number().int(),
  matched_clicks: planFigureSchema,
  matched_cost_micros: planFigureSchema,
  matched_conversions: planFigureSchema,
  cost_per_click_micros: planFigureSchema,
  /** 0-1. */
  conversion_rate: planFigureSchema,
  clicks_per_day: planFigureSchema,
  conversions_per_day: planFigureSchema,
  cost_per_conversion_micros: planFigureSchema,
  max_month_spend_micros: planFigureSchema,
  /** Campaigns the matched searches already reach: the new campaign competes with them. */
  overlap_campaigns: z.array(z.string()),
  google_forecast: z.object({ available: z.literal(false), why: z.string() }),
});
export type PlanForecast = z.infer<typeof planForecastSchema>;

export const keywordThemeSchema = z.object({
  theme: z.string(),
  why: z.string(),
  ad_groups: z.array(z.string()),
  evidence_ids: z.array(z.string()),
});
export type KeywordTheme = z.infer<typeof keywordThemeSchema>;

export const searchCampaignPlanSchema = z.object({
  campaign_type: z.literal('search'),
  name: z.string(),
  goal: businessGoalSchema.nullable(),
  currency: z.string(),
  /** Decided by code from the owner's monthly budget; null when it is not known. */
  daily_budget_micros: z.number().int().nullable(),
  budget_why: z.string(),
  /**
   * False when the owner set the campaign up without conversion tracking; absent (true) on
   * every other plan. See `conversionTrackingOn`.
   */
  conversion_tracking_enabled: z.boolean().optional(),
  /** Set only when conversion tracking is off: what the campaign is for. */
  objective: z.enum(NO_TRACKING_OBJECTIVES).nullable().optional(),
  bidding: z.object({
    strategy: z.enum(PLAN_BIDDING_STRATEGIES),
    target_cpa_micros: z.number().int().nullable(),
    /** The highest amount to pay for a click; only for Target impression share. */
    cpc_bid_ceiling_micros: z.number().int().nullable().optional(),
    why: z.string(),
  }),
  locations: z.array(z.string()),
  languages: z.array(z.string()),
  networks: z.object({
    google_search: z.literal(true),
    search_partners: z.boolean(),
    display: z.boolean(),
  }),
  /** Where the ads lead; null when AdNest knows no page for it yet. */
  final_url: z.string().nullable(),
  ad_groups: z.array(planAdGroupSchema),
  /** Negative keywords for the whole campaign. */
  negative_keywords: z.array(planKeywordSchema),
  /** The AI's plain-English explanation of the plan. */
  summary: z.string(),
  /** Flight Plan words by the AI, checked by code (no figures). */
  business_outcome: z.string().optional(),
  keyword_themes: z.array(keywordThemeSchema).optional(),
  negative_strategy: z.string().optional(),
  research_summary: z.string().optional(),
  /** Flight Plan evidence and forecast, by code. */
  evidence: z.array(planEvidenceSchema).optional(),
  forecast: planForecastSchema.optional(),
});
export type SearchCampaignPlan = z.infer<typeof searchCampaignPlanSchema>;

export const planChecksSchema = z.object({
  /** What must be true before this campaign could be created, each marked done or not. */
  launch_requirements: z.array(z.object({ what: z.string(), done: z.boolean(), why: z.string() })),
  /** Business answers that would change the plan, from the business profile. */
  missing_information: z.array(z.object({ field: z.string(), why: z.string() })),
  /** What the plan assumes because it is not known. */
  assumptions: z.array(z.string()),
  warnings: z.array(z.string()),
  /** What code removed from the AI's answer, and why. */
  dropped: z.array(z.string()),
  /** Worked out by code from the data behind the plan, never the AI's own confidence. */
  confidence: z.enum(['low', 'medium', 'high']),
  confidence_reasons: z.array(z.string()),
  risk_level: z.enum(['low', 'medium', 'high']),
  risk_reasons: z.array(z.string()),
});
export type PlanChecks = z.infer<typeof planChecksSchema>;

/** draft → proposed (waiting for approval) → created (in Google Ads, paused); or discarded. */
export const CAMPAIGN_PLAN_STATUSES = ['draft', 'proposed', 'created', 'discarded'] as const;

export const campaignPlanSchema = z.object({
  id: uuidSchema,
  status: z.enum(CAMPAIGN_PLAN_STATUSES),
  /** What the owner asked for. */
  brief: z.string(),
  product_id: uuidSchema.nullable(),
  plan: searchCampaignPlanSchema,
  checks: planChecksSchema,
  model: z.string(),
  created_by: uuidSchema.nullable(),
  created_at: timestampSchema,
  /** When an owner last changed the plan; null while it is as AdNest wrote it. */
  edited_at: timestampSchema.nullable(),
  edited_by: uuidSchema.nullable(),
  /** The request to create it, while one is waiting or once it was approved. */
  approval_request_id: uuidSchema.nullable(),
  /** The campaign in Google Ads once created: customers/{c}/campaigns/{id}. */
  google_resource_name: z.string().nullable(),
  /**
   * For a created plan, in the list only: whether its campaign can be switched on (launched),
   * worked out by the API, which checks it again when it is proposed and approved.
   */
  launch: z
    .object({
      /** The campaign as AdNest has it; null until a sync has copied it. */
      campaign_id: uuidSchema.nullable(),
      campaign_status: campaignStatusSchema.nullable(),
      /** Why it may not be switched on yet; null when it may. */
      blocked_because: z.string().nullable(),
      /** A request to switch it on that is waiting for a decision. */
      waiting_approval_id: uuidSchema.nullable(),
      /**
       * The campaign is no longer in Google Ads: a sync after it was created did not find it
       * (removed there, or through another copy of AdNest). Such a plan is not listed.
       */
      gone: z.boolean().optional(),
    })
    .nullable()
    .optional(),
});
export type CampaignPlan = z.infer<typeof campaignPlanSchema>;
export const campaignPlanListSchema = z.array(campaignPlanSchema);

export const CAMPAIGN_PLAN_BRIEF_MAX = 1000;

/** POST /org/campaign-plans/generate. Owners only. */
export const generateCampaignPlanSchema = z
  .object({
    brief: z
      .string()
      .trim()
      .min(5, 'Say in a few words what the campaign is for')
      .max(CAMPAIGN_PLAN_BRIEF_MAX, `Keep it under ${CAMPAIGN_PLAN_BRIEF_MAX} characters`),
    product_id: uuidSchema.nullable().optional(),
  })
  .strict();
export type GenerateCampaignPlanInput = z.infer<typeof generateCampaignPlanSchema>;

export const campaignPlanIdParamsSchema = z.object({ id: uuidSchema });

/** Ad groups an edited plan may have. */
export const PLAN_MAX_AD_GROUPS = 5;

/**
 * PUT /org/campaign-plans/:id. Owners only. The parts of a plan an owner may change; the type,
 * networks, language and currency stay as AdNest set them. Every word is checked again in the
 * API: Google's rules block saving, AdNest's stricter fact rules come back as warnings.
 */
export const updateCampaignPlanSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the campaign a name').max(120),
    daily_budget_micros: z
      .number()
      .int()
      .positive('Enter a budget greater than zero')
      .multipleOf(10_000, 'Use whole cents')
      .max(100_000_000 * 1_000_000)
      .nullable(),
    /** Left out: the plan keeps what it had. */
    conversion_tracking_enabled: z.boolean().optional(),
    objective: z.enum(NO_TRACKING_OBJECTIVES).nullable().optional(),
    bidding: z.object({
      strategy: z.enum(PLAN_BIDDING_STRATEGIES),
      target_cpa_micros: z
        .number()
        .int()
        .positive()
        .multipleOf(10_000, 'Use whole cents')
        .nullable(),
      cpc_bid_ceiling_micros: z
        .number()
        .int()
        .positive('Enter an amount greater than zero')
        .multipleOf(10_000, 'Use whole cents')
        .nullable()
        .optional(),
    }),
    locations: z.array(z.string().trim().min(1).max(100)).max(20),
    final_url: z
      .string()
      .trim()
      .max(2048)
      .regex(/^https?:\/\/\S+$/, 'The page must start with https://')
      .nullable(),
    ad_groups: z
      .array(
        z.object({
          name: z.string().trim().min(1, 'Every ad group needs a name').max(100),
          theme: z.string().trim().max(200),
          keywords: z.array(planKeywordSchema).max(20),
          negative_keywords: z.array(planKeywordSchema).max(30),
          ad: planAdSchema.nullable(),
        }),
      )
      .min(1, 'A plan needs at least one ad group')
      .max(PLAN_MAX_AD_GROUPS),
    negative_keywords: z.array(planKeywordSchema).max(30),
  })
  .strict();
export type UpdateCampaignPlanInput = z.infer<typeof updateCampaignPlanSchema>;
