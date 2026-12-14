import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

/** A landing-page variant the AI wrote and AdNest built, for an owner to preview. */
export const landingPageDraftSchema = z.object({
  id: uuidSchema,
  product_id: uuidSchema,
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
  /** Where the page's button leads: the product's own page in the store. */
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
  /** The AI chat it was written in; null or absent when in none. */
  chat_id: uuidSchema.nullable().optional(),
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

/** POST /org/landing-pages/generate. Owners only. */
export const generateLandingPagesSchema = z
  .object({
    product_id: uuidSchema,
    note: z.string().trim().max(300).optional(),
    /** The AI chat it was asked for in. */
    chat_id: uuidSchema.optional(),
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

/** "landing page", "landing-pages", "landingpage". */
const LANDING_PAGE = /\blanding[ -]?pages?\b/i;
/** A request to write one: "make", "write me", "I need", "can you build". */
const WRITE_VERB =
  /\b(create|make|build|write|design|draft|generate|set ?up|need|want|give me|get me|try|new|another|more|some)\b/i;
/** "landing page for the wax", typed as a command with no verb. */
const LANDING_PAGE_FIRST = /^\s*landing[ -]?pages?\s+(?:for|about|on)\b/i;
/** A question ("what makes a good landing page?") is answered by the chat, not the writer. */
const LANDING_QUESTION =
  /^\s*(?:why|how|what|which|when|where|who|should|is|are|does|do|did|was|were)\b/i;
/** A campaign or ads are the campaign planner's, even when a landing page is mentioned. */
const ABOUT_CAMPAIGNS = /\b(campaigns?|ad[ -]?groups?|keywords?)\b/i;

/**
 * Whether the owner's words in the AI chat ask for landing pages. Such a request goes to the
 * landing-page writer (`POST /org/landing-pages/generate`) instead of the chat model. Word
 * patterns, English only; only decides what the web does, the API checks and meters as usual.
 */
export function asksForLandingPage(message: string): boolean {
  if (!LANDING_PAGE.test(message)) return false;
  if (LANDING_QUESTION.test(message) || ABOUT_CAMPAIGNS.test(message)) return false;
  return WRITE_VERB.test(message) || LANDING_PAGE_FIRST.test(message);
}

/**
 * The products the owner's words name by title (titles of 4 characters or more, case ignored).
 * When one title contains another that also matched ("Snowboard" inside "The Complete
 * Snowboard"), only the longer one counts.
 */
export function productsNamedIn<T extends { title: string }>(message: string, products: T[]): T[] {
  const lower = message.toLowerCase();
  const named = products.filter((product) => {
    const title = product.title.trim().toLowerCase();
    return title.length >= 4 && lower.includes(title);
  });
  return named.filter(
    (product) =>
      !named.some(
        (other) =>
          other !== product &&
          other.title.trim().length > product.title.trim().length &&
          other.title.toLowerCase().includes(product.title.trim().toLowerCase()),
      ),
  );
}
