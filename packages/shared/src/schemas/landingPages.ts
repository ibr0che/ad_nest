import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

/** A landing-page variant the AI wrote and AdNest built, for an owner to preview. */
export const landingPageDraftSchema = z.object({
  id: uuidSchema,
  /** Null for a page about the business itself (no store product), leading to its website. */
  product_id: uuidSchema.nullable(),
  /** The product's title, or the website's host name for a page about the business. */
  product_title: z.string(),
  concept: z.string(),
  concept_name: z.string(),
  content: z.object({
    headline: z.string(),
    subheadline: z.string(),
    bullets: z.array(z.string()),
    sections: z.array(z.object({ title: z.string(), body: z.string() })),
    cta: z.string(),
  }),
  /** Where the page's button leads: the product's own page in the store, or the website. */
  target_url: z.string(),
  /**
   * True when Shopify gave no address for the product (a password-protected store, or a
   * product not on the online store) and AdNest built the usual one from the store's
   * address and the product's handle. It may not open for visitors.
   */
  target_url_built: z.boolean(),
  /** The page as AdNest builds it: plain HTML, no script. Shown in a sandboxed frame. */
  html: z.string(),
  status: z.enum(['draft', 'discarded']),
  model: z.string(),
  created_by: uuidSchema.nullable(),
  created_at: timestampSchema,
});
export type LandingPageDraft = z.infer<typeof landingPageDraftSchema>;

export const landingPageListSchema = z.object({
  data: z.array(landingPageDraftSchema),
  /** Whether "Preview in a sandbox" is available on this server. */
  sandbox_preview: z.boolean().optional(),
});

/**
 * POST /org/landing-pages/:id/preview. Owners only. The page served from a temporary sandbox:
 * an address anyone with it can open until `expires_at`, when the sandbox is deleted.
 */
export const landingPagePreviewSchema = z.object({
  id: uuidSchema,
  /** This page on its own. */
  preview_url: z.url(),
  /**
   * The product's variants side by side, from the same sandbox (each variant's own page is
   * there too). Null when the product has only this page.
   */
  compare_url: z.url().nullable(),
  /** How many variants the sandbox serves. */
  variants: z.number().int().min(1),
  expires_at: timestampSchema,
});
export type LandingPagePreview = z.infer<typeof landingPagePreviewSchema>;

/**
 * POST /org/landing-pages/generate. Owners only. Without `product_id` the pages are about the
 * business itself, written from the business profile and its website's text.
 */
export const generateLandingPagesSchema = z
  .object({
    product_id: uuidSchema.optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strict();
export type GenerateLandingPagesInput = z.infer<typeof generateLandingPagesSchema>;

export const generateLandingPagesResponseSchema = z.object({
  drafts: z.array(landingPageDraftSchema),
  refused: z.array(z.object({ concept: z.string().nullable(), why: z.string() })),
});
export type GenerateLandingPagesResponse = z.infer<typeof generateLandingPagesResponseSchema>;

export const landingPageIdParamsSchema = z.object({ id: uuidSchema });

/** POST /org/landing-pages/:id/discard. */
export const discardedLandingPageSchema = z.object({
  id: uuidSchema,
  status: z.literal('discarded'),
});

/** The longest note the owner's words can give the landing-page writer. */
export const LANDING_PAGE_NOTE_MAX = 300;
