import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

/** Google's responsive search ad limits (Google Ads Help, "About responsive search ads", 2026-11-28). */
export const RSA_LIMITS = {
  minHeadlines: 3,
  maxHeadlines: 15,
  headlineLength: 30,
  minDescriptions: 2,
  maxDescriptions: 4,
  descriptionLength: 90,
  pathLength: 15,
} as const;

/** A responsive search ad the AI wrote for an owner to review. Never sent to Google from here. */
export const adDraftSchema = z.object({
  id: uuidSchema,
  campaign_id: uuidSchema,
  ad_group_id: z.string().nullable(),
  ad_group_name: z.string().nullable(),
  product_id: uuidSchema.nullable(),
  /** The concept's key in AdNest's library. */
  concept: z.string(),
  /** The concept's name, for people. */
  concept_name: z.string(),
  headlines: z.array(z.string()),
  descriptions: z.array(z.string()),
  path1: z.string().nullable(),
  path2: z.string().nullable(),
  final_url: z.string(),
  /** proposed: waiting for an owner's approval to create it; live: created in Google, paused. */
  status: z.enum(['draft', 'proposed', 'live', 'discarded']),
  /** The request that proposes (or proposed) putting it live. */
  approval_request_id: uuidSchema.nullable(),
  /** The ad's resource name in Google once created. */
  google_resource_name: z.string().nullable(),
  model: z.string(),
  created_by: uuidSchema.nullable(),
  created_at: timestampSchema,
});
export type AdDraft = z.infer<typeof adDraftSchema>;

/** POST /org/ad-drafts/generate. Owners only. */
export const generateAdDraftsSchema = z
  .object({
    campaign_id: uuidSchema,
    /** Google's ad group id; the campaign's only ad group is used when left out. */
    ad_group_id: z
      .string()
      .regex(/^\d{1,20}$/)
      .optional(),
    /** A store product the ads are about. */
    product_id: uuidSchema.optional(),
    /** Anything the owner wants the AI to keep in mind. */
    note: z.string().trim().max(300).optional(),
    /**
     * An existing ad ("ad group id~ad id") to write a new version of: its ad group and page
     * are used, and its text guides the topic. The old ad is not changed.
     */
    rewrite_ad_id: z
      .string()
      .regex(/^\d{1,20}~\d{1,20}$/)
      .optional(),
  })
  .strict();
export type GenerateAdDraftsInput = z.infer<typeof generateAdDraftsSchema>;

export const generateAdDraftsResponseSchema = z.object({
  drafts: z.array(adDraftSchema),
  /** Drafts AdNest's checks refused, and lines dropped from the ones kept, and why. */
  refused: z.array(z.object({ concept: z.string().nullable(), why: z.string() })),
});
export type GenerateAdDraftsResponse = z.infer<typeof generateAdDraftsResponseSchema>;

/** GET /org/ad-drafts query. */
export const adDraftListQuerySchema = z.object({ campaign_id: uuidSchema.optional() });

export const adDraftIdParamsSchema = z.object({ id: uuidSchema });

/** GET /org/ad-drafts. */
export const adDraftListSchema = z.object({ data: z.array(adDraftSchema) });
