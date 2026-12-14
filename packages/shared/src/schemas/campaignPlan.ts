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
  /** The AI chat it was written in; null or absent when in none. */
  chat_id: uuidSchema.nullable().optional(),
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
    /** The AI chat it was asked for in. */
    chat_id: uuidSchema.optional(),
  })
  .strict();
export type GenerateCampaignPlanInput = z.infer<typeof generateCampaignPlanSchema>;

export const campaignPlanIdParamsSchema = z.object({ id: uuidSchema });

/** Ad platforms AdNest is not connected to: a campaign there is not one AdNest can plan. */
const OTHER_PLATFORM =
  /\b(meta|facebook|instagram|tik ?tok|youtube|bing|microsoft ads|linkedin|pinterest|snapchat)\b/i;
/** "create a campaign", "set up a new Google Ads search campaign for boots", "I want a campaign". */
const CREATE_CAMPAIGN =
  /\b(create|make|build|set ?up|start|launch|run|add|open|plan|need|want|get|write|design)\b(?:\s+(?:me|us|for me|for us|up))?\s+(?:a|an|another|one|some|new|my first|our first)\b(?:\s+(?!(?:the|my|our|this|that|of|existing)\b)[\w'&-]+){0,4}?\s+campaigns?\b(?!\s+(?:budgets?|bids?|status|settings?|names?)\b)/i;
/** Words about campaigns that already exist: those requests stay with the chat. */
const CHANGES_EXISTING =
  /\b(pause|resume|unpause|re-?enable|turn (?:off|on)|switch (?:off|on)|disable|reject|delete|remove)\b/i;
/** "can I have a new campaign for boots". */
const A_NEW_CAMPAIGN = /\b(?:a|another)\s+new\s+(?:[\w'&-]+\s+){0,3}campaigns?\b/i;
/** "new campaign for helmets", typed as a command with no verb. */
const NEW_CAMPAIGN_FIRST =
  /^\s*new\s+(?:[\w'&-]+\s+){0,3}campaigns?\s+(?:for|about|on|to|targeting|selling|that)\b/i;
/**
 * No article: "create campaign for boots", "make campaigns for each product". Only verbs that
 * are never part of a campaign's name ("launch campaign" could be the "New product launch
 * campaign").
 */
const CREATE_CAMPAIGN_BARE =
  /\b(create|make|build|set ?up|generate|design)\b(?:\s+(?:me|us))?\s+(?:(?!(?:the|my|our|this|that|of|existing|a|an)\b)[\w'&-]+\s+){0,3}campaigns?\b(?!\s+(?:budgets?|bids?|status|settings?|names?)\b)/i;
/**
 * "create ad groups for boots and helmets", "set up an ad group for wax". An ad group lives in
 * a campaign, so AdNest builds one as part of a new campaign.
 */
const CREATE_AD_GROUP =
  /\b(create|make|build|set ?up|add|generate|design|need|want|write)\b(?:\s+(?:me|us))?\s+(?:(?:a|an|another|some|new|more|\d+|two|three|four|five)\s+){0,2}ad[ -]?groups?\b/i;
/** "make ads for my snowboards", "write an ad about our wax", "run ads for the boots". */
const CREATE_ADS =
  /\b(create|make|build|set ?up|generate|design|write|run|start)\b(?:\s+(?:me|us))?\s+(?:(?:a|an|another|some|new|more|\d+|google|search|text)\s+){0,3}ads?\s+(?:for|about|on|to sell|selling|promoting)\b/i;
/** "advertise my snowboards", "I want to promote our boots", typed as a request. */
const ADVERTISE =
  /^\s*(?:(?:please|can you|could you|i want to|i would like to|i'd like to|i need to|help me|let's|lets)\s+)*(?:start\s+)?(?:advertis(?:e|ing)|promot(?:e|ing))\s+(?:my|our|the|some|these|this|all)\b/i;
/** An ad group or ad aimed at a campaign that already exists: the chat answers those. */
const INTO_EXISTING =
  /\b(?:to|into|inside|under|within)\s+(?:the|my|our|this|that|an?|existing)\b|\b(?:the|my|our|this|that|existing)\s+(?:[\w'&-]+\s+){0,4}campaigns?\b/i;
/** A question about campaigns ("why…", "which…", "should I…") is never a request to build one. */
const QUESTION = /^\s*(?:why|how|what|which|when|where|who|should|is|are|does|do|did|was|were)\b/i;

/**
 * Whether the owner's words ask for a new Google Ads campaign, an ad group or ads for
 * something. The AI chat cannot create these; such a request is handed to the campaign
 * planner instead, which writes the campaign with its ad groups, keywords and ads. Word
 * patterns, English only: a miss reaches the chat, which hands it over itself (the API's
 * `handoff`). `existingCampaigns`: names of the campaigns the account already has; a request
 * for an ad group or ads that names one is about that campaign, and stays with the chat.
 * Only decides what the web shows; the API checks everything again.
 */
export function asksForNewCampaign(message: string, existingCampaigns: string[] = []): boolean {
  if (OTHER_PLATFORM.test(message) || CHANGES_EXISTING.test(message)) return false;
  if (QUESTION.test(message)) return false;
  if (
    CREATE_CAMPAIGN.test(message) ||
    A_NEW_CAMPAIGN.test(message) ||
    NEW_CAMPAIGN_FIRST.test(message) ||
    CREATE_CAMPAIGN_BARE.test(message)
  ) {
    return true;
  }
  const lower = message.toLowerCase();
  const namesExisting = existingCampaigns.some(
    (name) => name.trim().length >= 4 && lower.includes(name.trim().toLowerCase()),
  );
  if (namesExisting || INTO_EXISTING.test(message)) return false;
  return CREATE_AD_GROUP.test(message) || CREATE_ADS.test(message) || ADVERTISE.test(message);
}

const ADS_WORD =
  /\b(campaigns?|ad[ -]?groups?|ads?|adverts?|advertis\w*|promot\w*|google|marketing|ppc)\b/i;

/**
 * A loose check that the owner's own words are about advertising something, and are not a
 * question, another platform or a change to a campaign that exists. The API hands a chat
 * request to the campaign planner only when the model says the owner asked for a new campaign
 * and this agrees, so the model's word alone never starts one.
 */
export function mentionsCreatingAds(message: string): boolean {
  if (OTHER_PLATFORM.test(message) || CHANGES_EXISTING.test(message)) return false;
  return !QUESTION.test(message) && ADS_WORD.test(message);
}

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
