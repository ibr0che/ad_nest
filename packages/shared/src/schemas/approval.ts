import { z } from 'zod';
import { autopilotRecordSchema } from './autopilot';
import { capabilitySchema } from './entitlements';
import { amountMicrosSchema, currencyCodeSchema } from './budget';
import { campaignStatusSchema } from './campaign';
import { PLAN_BIDDING_STRATEGIES, planKeywordSchema } from './campaignPlan';
import { paginationQuerySchema, timestampSchema, uuidSchema } from './common';

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const APPROVAL_KINDS = [
  'campaign.set_daily_budget',
  'campaign.set_status',
  'campaign.create',
  'campaign.remove',
  'keyword.set_status',
  'keyword.set_bid',
  'keyword.add',
  'keyword.add_negative',
  'ad.create_rsa',
  'ad.set_status',
  'ad_group.set_status',
] as const;
export const approvalKindSchema = z.enum(APPROVAL_KINDS);
export type ApprovalKind = z.infer<typeof approvalKindSchema>;

/** Who wrote the proposal: a member of the organization, or the AI on an owner's request. */
/** Who proposed a change: a member, the AI, or AdNest's own rules (`rules/`). */
export const APPROVAL_SOURCES = ['person', 'ai', 'rule'] as const;
export const approvalSourceSchema = z.enum(APPROVAL_SOURCES);
export type ApprovalSource = z.infer<typeof approvalSourceSchema>;

/**
 * How far one change may move a daily budget or a keyword bid, in percent, whoever proposes
 * it. The API enforces it (apps/api/src/policy/changePolicy.ts); the web app shows it.
 */
export const MAX_CHANGE_PCT = 20;

export const MAX_APPROVAL_REASON_LENGTH = 600;
export const MAX_APPROVAL_EVIDENCE_ITEMS = 6;

/** One number behind an AI suggestion, e.g. { label: "Spend this month", value: "$412.00" }. */
export const approvalEvidenceItemSchema = z.object({
  label: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1).max(120),
});
export type ApprovalEvidenceItem = z.infer<typeof approvalEvidenceItemSchema>;

export const AI_RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const aiRiskLevelSchema = z.enum(AI_RISK_LEVELS);
export type AiRiskLevel = z.infer<typeof aiRiskLevelSchema>;

/**
 * A second model's look at a high-risk AI suggestion (set by the API's code). `risk` and
 * `triggers` are AdNest's own deterministic classification; `decision`, `reviewer_risk`
 * and `reason` are the reviewer's. UNAVAILABLE: the check could not run. It never approves
 * anything: when `requires_human_review` is true, Autopilot leaves the request to an owner.
 */
export const approvalAiReviewSchema = z.object({
  decision: z.enum(['AGREE', 'DISAGREE', 'INSUFFICIENT_DATA', 'UNAVAILABLE']),
  risk: aiRiskLevelSchema,
  reviewer_risk: aiRiskLevelSchema.nullable(),
  triggers: z.array(z.string().max(40)).max(10),
  reason: z.string().max(400),
  requires_human_review: z.boolean(),
  /** The model that reviewed it; null when the check could not run. */
  model: z.string().max(200).nullable(),
});
export type ApprovalAiReview = z.infer<typeof approvalAiReviewSchema>;

export const KEYWORD_MATCH_TYPES = ['exact', 'phrase', 'broad'] as const;
export const keywordMatchTypeSchema = z.enum(KEYWORD_MATCH_TYPES);
export type KeywordMatchType = z.infer<typeof keywordMatchTypeSchema>;

/**
 * The keyword a keyword change is about. An existing keyword has all three ids; a keyword
 * to be added has no criterion id yet; a negative keyword belongs to the campaign, so it
 * has no ad group either.
 */
export const approvalKeywordSchema = z.object({
  ad_group_id: z.string().nullable(),
  ad_group_name: z.string().nullable(),
  criterion_id: z.string().nullable(),
  text: z.string(),
  match_type: keywordMatchTypeSchema,
});
export type ApprovalKeyword = z.infer<typeof approvalKeywordSchema>;

/** The existing ad an 'ad.set_status' request pauses or resumes, with a headline to name it. */
export const approvalExistingAdSchema = z.object({
  ad_group_id: z.string(),
  ad_group_name: z.string().nullable(),
  ad_id: z.string(),
  headline: z.string().nullable(),
});
export type ApprovalExistingAd = z.infer<typeof approvalExistingAdSchema>;

/**
 * The responsive search ad an 'ad.create_rsa' request creates: a copy of the ad draft, so
 * what an owner approves is exactly what was proposed.
 */
export const approvalAdSchema = z.object({
  ad_draft_id: z.string(),
  ad_group_id: z.string(),
  ad_group_name: z.string().nullable(),
  headlines: z.array(z.string()),
  descriptions: z.array(z.string()),
  path1: z.string().nullable(),
  path2: z.string().nullable(),
  final_url: z.string(),
});
export type ApprovalAd = z.infer<typeof approvalAdSchema>;

/**
 * The Search campaign a 'campaign.create' request creates, paused: a copy of the campaign
 * plan with its locations already resolved to Google's own location ids, so what an owner
 * approves is exactly what is sent. Approving it also makes the stated EU political
 * advertising declaration to Google on the owner's behalf.
 */
export const approvalCampaignCreateSchema = z.object({
  plan_id: z.string(),
  name: z.string(),
  currency: z.string(),
  daily_budget_micros: z.number().int(),
  /**
   * False when the owner set the campaign up without conversion tracking: it then bids for
   * clicks or impression share only. Absent on requests from before the choice existed (on).
   */
  conversion_tracking_enabled: z.boolean().optional(),
  bidding: z.object({
    strategy: z.enum(PLAN_BIDDING_STRATEGIES),
    target_cpa_micros: z.number().int().nullable(),
    /** Only for Target impression share: the highest amount to pay for a click. */
    cpc_bid_ceiling_micros: z.number().int().nullable().optional(),
  }),
  /** Google's location ids (geoTargetConstants/…) with their full names. */
  geo_targets: z.array(z.object({ resource_name: z.string(), name: z.string() })),
  /** Google's language id (languageConstants/…) and its name. */
  language: z.object({ resource_name: z.string(), name: z.string() }),
  final_url: z.string(),
  ad_groups: z.array(
    z.object({
      name: z.string(),
      keywords: z.array(planKeywordSchema),
      negative_keywords: z.array(planKeywordSchema),
      ad: z.object({
        headlines: z.array(z.string()),
        descriptions: z.array(z.string()),
        path1: z.string().nullable(),
        path2: z.string().nullable(),
      }),
    }),
  ),
  negative_keywords: z.array(planKeywordSchema),
  /** Declared to Google with the campaign: it contains no political advertising for the EU. */
  eu_political_advertising: z.literal('does_not_contain'),
});
export type ApprovalCampaignCreate = z.infer<typeof approvalCampaignCreateSchema>;

/** One period's campaign totals, as decision memory stores them. Money in micros. */
export const decisionFiguresSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** Days in the period with any figures. */
  days_with_data: z.number().int(),
  impressions: z.number(),
  clicks: z.number(),
  cost_micros: z.number(),
  conversions: z.number(),
  conversion_value_micros: z.number(),
  ctr: z.number().nullable(),
  cpc_micros: z.number().nullable(),
  cost_per_conversion_micros: z.number().nullable(),
  roas: z.number().nullable(),
});
export type DecisionFigures = z.infer<typeof decisionFiguresSchema>;

/** How much data is behind a figure or comparison, worked out by code (never a model's). */
export const dataConfidenceSchema = z.enum(['low', 'medium', 'high']);
export type DataConfidence = z.infer<typeof dataConfidenceSchema>;

/** The campaign's last 14 complete days when the request was decided. */
export const decisionSnapshotSchema = decisionFiguresSchema.extend({
  confidence: dataConfidenceSchema,
});
export type DecisionSnapshot = z.infer<typeof decisionSnapshotSchema>;

/**
 * The campaign's performance in the days before and after a change applied in Google Ads.
 * It says what happened after the change, never that the change caused it.
 */
export const decisionOutcomeSchema = z.object({
  approval_request_id: uuidSchema,
  window_days: z.union([z.literal(7), z.literal(30)]),
  applied_on: z.string(),
  before: decisionFiguresSchema,
  after: decisionFiguresSchema,
  /** Other changes applied to the same campaign in either period. */
  overlapping_changes: z.number().int(),
  confidence: dataConfidenceSchema,
  measured_at: timestampSchema,
});
export type DecisionOutcome = z.infer<typeof decisionOutcomeSchema>;

/** The statuses a change may ask for. Removing a campaign is its own kind ('campaign.remove'). */
const proposableStatusSchema = z.enum(['enabled', 'paused']);

const noteSchema = z.string().trim().min(1).max(500);

/** A proposed change to a campaign, waiting for (or after) an owner's decision. */
export const approvalRequestSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema,
  /** Null if the campaign has since been deleted; `campaign_name` keeps the history readable. */
  campaign_id: uuidSchema.nullable(),
  campaign_name: z.string(),
  kind: approvalKindSchema,
  /**
   * The change itself, matching `kind`. A campaign change has `daily_budget_micros` or
   * `status`. A keyword change always has `keyword`, plus `status` (pause / resume) or
   * `cpc_bid_micros` (bid); adding a keyword or a negative keyword has `keyword` alone.
   */
  proposed: z.object({
    daily_budget_micros: z.number().int().optional(),
    status: proposableStatusSchema.optional(),
    cpc_bid_micros: z.number().int().optional(),
    keyword: approvalKeywordSchema.optional(),
    /** An ad to create (kind 'ad.create_rsa'), paused. */
    ad: approvalAdSchema.optional(),
    /** The ad to pause or resume (kind 'ad.set_status', with `status`). */
    existing_ad: approvalExistingAdSchema.optional(),
    /** The ad group to pause or resume (kind 'ad_group.set_status', with `status`). */
    ad_group: z.object({ ad_group_id: z.string(), ad_group_name: z.string() }).optional(),
    /** A Search campaign to create (kind 'campaign.create'), paused. */
    campaign: approvalCampaignCreateSchema.optional(),
    /**
     * Kind 'campaign.remove': delete the campaign in Google Ads. Permanent: Google never
     * switches a removed campaign back on.
     */
    remove: z.literal(true).optional(),
  }),
  /** The campaign's values when the change was proposed. */
  previous: z.object({
    daily_budget_micros: z.number().int().nullable(),
    status: campaignStatusSchema,
    currency: currencyCodeSchema,
    /** For a change to an existing keyword: the keyword's own values at the time. */
    keyword_status: proposableStatusSchema.optional(),
    /** For pausing or resuming an ad: the ad's own status at the time. */
    ad_status: proposableStatusSchema.optional(),
    /** For pausing or resuming an ad group: the ad group's own status at the time. */
    ad_group_status: proposableStatusSchema.optional(),
    cpc_bid_micros: z.number().int().nullable().optional(),
  }),
  /** The proposer's note. For an AI suggestion: the request the owner typed, if any. */
  note: z.string().nullable(),
  source: approvalSourceSchema,
  /** Why the AI suggests this, in plain language. Null for a person's proposal. */
  reason: z.string().nullable(),
  /** The numbers behind `reason`. Null for a person's proposal. */
  evidence: z.array(approvalEvidenceItemSchema).nullable(),
  /** Set when a high-risk AI suggestion got a second model's look (or that look failed). */
  ai_review: approvalAiReviewSchema.nullable().optional(),
  status: approvalStatusSchema,
  /** Null for an AI suggestion: the organization asked, nobody proposed it. */
  requested_by: uuidSchema.nullable(),
  decided_by: uuidSchema.nullable(),
  decided_at: timestampSchema.nullable(),
  decision_note: z.string().nullable(),
  /** How it was decided: by an owner, or applied by Autopilot within the owner's limits. */
  decided_mode: z.enum(['person', 'autopilot']).nullable().optional(),
  /** What Autopilot checked, when it applied the change itself. */
  autopilot: autopilotRecordSchema.nullable().optional(),
  /** The campaign's figures when it was decided; null before decision memory or with none. */
  decision_snapshot: decisionSnapshotSchema.nullable().optional(),
  created_at: timestampSchema,
});
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;

/**
 * One attempt to apply an approved change in Google Ads, from AdNest's record of attempts.
 * `verified`: reading Google back showed the change. `already_applied`: Google already had
 * the proposed value, so nothing was sent. `error` is a sentence for the customer.
 */
export const changeAttemptSchema = z.object({
  status: z.enum(['executing', 'succeeded', 'failed', 'abandoned']),
  already_applied: z.boolean().nullable(),
  verified: z.boolean(),
  error: z.string().nullable(),
  /** The owner who approved it. */
  executed_by: uuidSchema.nullable(),
  started_at: timestampSchema,
  finished_at: timestampSchema.nullable(),
});
export type ChangeAttempt = z.infer<typeof changeAttemptSchema>;

/** A request as GET /org/approvals lists it: with its attempts to apply it, newest first. */
export const approvalListItemSchema = approvalRequestSchema.extend({
  attempts: z.array(changeAttemptSchema),
  /** Performance after the change, once measured (7 and 30 days). */
  outcomes: z.array(decisionOutcomeSchema).optional(),
  /** What approving it needs (worked out by the API); the API checks it again on approval. */
  required_capabilities: z.array(capabilitySchema).optional(),
});
export type ApprovalListItem = z.infer<typeof approvalListItemSchema>;

/** POST /org/approvals. Any member may propose; the organization comes from their profile. */
export const createApprovalSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('campaign.set_daily_budget'),
      campaign_id: uuidSchema,
      daily_budget_micros: amountMicrosSchema,
      note: noteSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('campaign.set_status'),
      campaign_id: uuidSchema,
      status: proposableStatusSchema,
      note: noteSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('campaign.remove'),
      campaign_id: uuidSchema,
      note: noteSchema.optional(),
    })
    .strict(),
]);
export type CreateApprovalInput = z.infer<typeof createApprovalSchema>;

/** POST /org/approvals/:id/decision. Owners only. */
export const decideApprovalSchema = z
  .object({ decision: z.enum(['approve', 'reject']), note: noteSchema.optional() })
  .strict();
export type DecideApprovalInput = z.infer<typeof decideApprovalSchema>;

/** GET /org/approvals. `state` narrows to what is waiting or what has been decided. */
export const approvalListQuerySchema = paginationQuerySchema.extend({
  state: z.enum(['pending', 'decided']).optional(),
});
export type ApprovalListQuery = z.infer<typeof approvalListQuerySchema>;

export const approvalIdParamsSchema = z.object({ id: uuidSchema });

/** A suggestion AdNest's checks refused, and why. */
export const aiSkippedSuggestionSchema = z.object({
  campaign_name: z.string().nullable(),
  why: z.string(),
});
export type AiSkippedSuggestion = z.infer<typeof aiSkippedSuggestionSchema>;

/**
 * POST /org/approvals/suggest. Owners only. The AI reviews the organization's campaigns;
 * what it proposes is checked by code and added to the approval queue. Nothing is applied.
 */
export const aiSuggestionsResponseSchema = z.object({
  /** The AI's one-paragraph view of the account. */
  summary: z.string(),
  /** Suggestions that passed the checks and now wait for a decision. */
  created: z.array(approvalRequestSchema),
  /** Suggestions the checks refused, with the reason each was left out. */
  skipped: z.array(aiSkippedSuggestionSchema),
});
export type AiSuggestionsResponse = z.infer<typeof aiSuggestionsResponseSchema>;

/** The most waiting requests one page shows, and so the most that can be named by number. */
export const MAX_WAITING_LISTED = 100;

/** GET /org/approvals/suggest. Any member. */
export const aiSuggestionStatusSchema = z.object({
  /** False when the server has no model configured. */
  enabled: z.boolean(),
  /** The server's name for where the model comes from, e.g. `ollama`. Display only. */
  provider: z.string().nullable(),
  /** True when the model runs on the server's own machine: answers take longer. */
  local: z.boolean(),
  model: z.string().nullable(),
});
export type AiSuggestionStatus = z.infer<typeof aiSuggestionStatusSchema>;
