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

export const MAX_AI_REQUEST_LENGTH = 500;
/** The most waiting requests one page shows, and so the most that can be named by number. */
export const MAX_WAITING_LISTED = 100;

/** POST /org/approvals/ask. Owners only: a request or question typed for the AI. */
export const askAiSchema = z
  .object({
    message: z.string().trim().min(1).max(MAX_AI_REQUEST_LENGTH),
    /**
     * The waiting requests as the owner's page lists them, first to last. "Number 3" in the
     * message then means the third one the owner is looking at, even if the list has changed
     * since the page loaded. Optional: without it the server's own order is used.
     */
    waiting: z.array(uuidSchema).max(MAX_WAITING_LISTED).optional(),
    /** The chat it was typed in. */
    chat_id: uuidSchema.optional(),
  })
  .strict();
export type AskAiInput = z.infer<typeof askAiSchema>;

/** The AI's reply to a typed request. Changes it proposed wait in the approval queue. */
export const aiAnswerResponseSchema = z.object({
  answer: z.string(),
  created: z.array(approvalRequestSchema),
  skipped: z.array(aiSkippedSuggestionSchema),
  /** Waiting requests rejected because the owner asked for it in this message. */
  rejected: z.array(approvalRequestSchema).default([]),
  /**
   * 'campaign_plan': the owner asked for a new campaign, ad group or ads in words the web did
   * not recognise; the web then builds a campaign plan from the same words.
   */
  handoff: z.enum(['campaign_plan']).nullable().default(null),
});
export type AiAnswerResponse = z.infer<typeof aiAnswerResponseSchema>;

/** One request and what the AI answered. */
export const aiExchangeSchema = z.object({
  created_at: timestampSchema,
  model: z.string(),
  /** What the owner typed; null for a review of every campaign. */
  request: z.string().nullable(),
  answer: z.string().nullable(),
  skipped: z.array(aiSkippedSuggestionSchema),
  /** How many changes this request added to the queue. */
  proposals_created: z.number().int(),
});
export type AiExchange = z.infer<typeof aiExchangeSchema>;

/** GET /org/ai-chats/:id. Owners only: what was said in one chat, newest first. */
export const aiConversationSchema = z.object({ data: z.array(aiExchangeSchema) });
export type AiConversation = z.infer<typeof aiConversationSchema>;

/** The most requests and answers of one chat that are shown, or read for the AI. */
export const MAX_CHAT_EXCHANGES = 100;
/** How many of the newest saved chats are read for each request (the prompt has its own cap). */
export const AI_SAVED_CHATS_REMEMBERED = 20;
export const MAX_CHAT_TITLE_LENGTH = 80;
export const MAX_CHAT_FOLDER_NAME_LENGTH = 60;

/** A chat with AdNest AI, shared by the organization's owners. */
export const aiChatSchema = z.object({
  id: uuidSchema,
  /** Null: in no folder. */
  folder_id: uuidSchema.nullable(),
  /** The first line of the first request. */
  title: z.string(),
  /** Archived chats are only hidden from the list; the AI still remembers them. */
  archived_at: timestampSchema.nullable(),
  last_message_at: timestampSchema,
  created_at: timestampSchema,
});
export type AiChat = z.infer<typeof aiChatSchema>;

export const aiChatFolderSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  created_at: timestampSchema,
});
export type AiChatFolder = z.infer<typeof aiChatFolderSchema>;

/** GET /org/ai-chats. Owners only. */
export const aiChatListSchema = z.object({
  /** By name. */
  folders: z.array(aiChatFolderSchema),
  /** Most recently used first, archived ones included. */
  chats: z.array(aiChatSchema),
  /** Whether the AI remembers anything that "Forget" would make it forget. */
  remembers: z.boolean(),
  /** Whether the AI keeps what it remembers of each folder apart. */
  separate_folders: z.boolean(),
});
export type AiChatList = z.infer<typeof aiChatListSchema>;

/** POST /org/ai-chats. Owners only. `message` is the first request, which names the chat. */
export const createAiChatSchema = z
  .object({
    message: z.string().trim().min(1).max(MAX_AI_REQUEST_LENGTH),
    folder_id: uuidSchema.nullable().optional(),
  })
  .strict();
export type CreateAiChatInput = z.infer<typeof createAiChatSchema>;

/** PATCH /org/ai-chats/:id. Owners only: moves a chat to a folder, archives or restores it. */
export const updateAiChatSchema = z
  .object({ folder_id: uuidSchema.nullable().optional(), archived: z.boolean().optional() })
  .strict()
  .refine((input) => input.folder_id !== undefined || input.archived !== undefined, {
    message: 'Nothing to change',
  });
export type UpdateAiChatInput = z.infer<typeof updateAiChatSchema>;

/** POST /org/ai-chat-folders and PATCH /org/ai-chat-folders/:id. Owners only. */
export const aiChatFolderInputSchema = z
  .object({ name: z.string().trim().min(1).max(MAX_CHAT_FOLDER_NAME_LENGTH) })
  .strict();
export type AiChatFolderInput = z.infer<typeof aiChatFolderInputSchema>;

/** PUT /org/ai-chat/settings. Owners only; the body and the answer. */
export const aiChatSettingsSchema = z.object({ separate_folders: z.boolean() }).strict();
export type AiChatSettings = z.infer<typeof aiChatSettingsSchema>;

export const aiChatIdParamsSchema = z.object({ id: uuidSchema });

/** DELETE /org/ai-chat/saved. Owners only: the AI no longer remembers what was said so far. */
export const aiChatsForgottenSchema = z.object({ forgotten_at: timestampSchema });
export type AiChatsForgotten = z.infer<typeof aiChatsForgottenSchema>;

/** POST /org/approvals/suggest. The chat the review was asked for in. */
export const suggestChangesSchema = z.object({ chat_id: uuidSchema.optional() }).strict();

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
