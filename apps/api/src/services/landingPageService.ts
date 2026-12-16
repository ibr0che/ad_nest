import type { Logger } from 'pino';
import type {
  BusinessSummary,
  GenerateLandingPagesInput,
  GenerateLandingPagesResponse,
  LandingPageDraft,
  LandingPagePreview,
} from '@adnest/shared';
import { allowedFrom } from '../ai/adCopyRules';
import { conceptName, pickConcepts, type AdFacts } from '../ai/adConcepts';
import {
  LANDING_PAGE_SYSTEM_PROMPT,
  checkPage,
  escapeHtml,
  modelPagesSchema,
  renderComparePage,
  renderPage,
} from '../landing/landingPage';
import { AiError, modelFor, type AiClient, type AiTaskType } from '../lib/ai';
import { conflict, notFound } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import { formatAmount } from '../metrics/attention';
import type { NewLandingPage, Repositories, StoredLandingPage } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import type { PreviewCheckResult, StaticSite } from './sandboxService';

/** Ordinary writing work: the routine model (lib/ai/models.ts). */
const AI_TASK: AiTaskType = 'ROUTINE_ANALYSIS';

export const LANDING_PAGES_PURPOSE = 'landing_pages';
/** Pages written per request: they are longer than ads. */
const PAGES_PER_REQUEST = 2;
const MAX_LISTED = 30;
/** Variants of one product served together in a sandbox preview, newest first. */
const MAX_COMPARED = 4;

/** An address in the same sandbox at `path`, keeping any access token in the query. */
function samePreview(base: string, path: string): string {
  const url = new URL(base);
  url.pathname = path;
  return url.toString();
}

/**
 * Serving a page from a temporary sandbox (services/sandboxService.ts), when the server has
 * sandboxes. The page is built by AdNest as always; the sandbox only serves it.
 */
export type LandingPageSandbox = {
  previewSite: (site: StaticSite) => Promise<PreviewCheckResult>;
  /** How long the sandbox and its address stay, in seconds. */
  keepSeconds: number;
};

export type LandingPageDeps = {
  ai: AiClient | null;
  sandbox?: LandingPageSandbox;
  business?: (organizationId: string) => Promise<BusinessSummary>;
  logger: Pick<Logger, 'warn' | 'error'>;
  now?: () => number;
};

type Repos = Pick<
  Repositories,
  | 'landingPages'
  | 'products'
  | 'productVariants'
  | 'aiRuns'
  | 'auditLog'
  | 'connections'
  | 'businessProfiles'
>;

type PageFacts = { title: string; price: string | null; storeUrl: string | null };

/** What one request's pages are written from, and where their button leads. */
type Subject = {
  productId: string | null;
  targetUrl: string;
  facts: PageFacts;
  conceptFacts: AdFacts;
  /** Given to the model next to the concepts. */
  data: object;
  /** The texts whose numbers and capitals the pages may repeat. */
  texts: Array<string | null>;
};

/** A website's host name without "www.", to name a page about the business. */
function siteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Your website';
  }
}

/**
 * Landing-page variants: the AI writes structured text for a product's page, or for the
 * business itself when it sells no store product (from its profile and its website's text),
 * one per concept; code checks every piece and builds the page itself. AdNest publishes
 * nothing: the owner may download a page and put it on their own site.
 */
export function createLandingPageService(
  repos: Repos,
  { ai, business, logger, sandbox, now = Date.now }: LandingPageDeps,
) {
  /** A product's title and lowest price, for the page; null when it is gone. */
  async function productFacts(organizationId: string, productId: string) {
    const details = await repos.products.findDetails(organizationId, productId);
    if (!details) return null;
    const variants = await repos.productVariants.listByProducts(organizationId, [productId]);
    const lowest = variants
      .filter((v) => v.price_micros !== null && v.currency)
      .sort((a, b) => a.price_micros! - b.price_micros!)[0];
    const tracked = variants.filter((v) => v.inventory_tracked && v.inventory_quantity !== null);
    return {
      details,
      price: lowest ? formatAmount(lowest.price_micros!, lowest.currency!) : null,
      inStock: tracked.length === 0 ? null : tracked.some((v) => (v.inventory_quantity ?? 0) > 0),
    };
  }

  /** What a page shows besides its text: the product's, or the website's name for a business page. */
  async function factsFor(organizationId: string, page: StoredLandingPage): Promise<PageFacts> {
    if (page.product_id === null) {
      return { title: siteName(page.target_url), price: null, storeUrl: null };
    }
    const found = await productFacts(organizationId, page.product_id);
    return {
      title: found?.details.title ?? 'Product',
      price: found?.price ?? null,
      storeUrl: found?.details.online_store_url ?? null,
    };
  }

  const toDraft = (page: StoredLandingPage, facts: PageFacts): LandingPageDraft => ({
    id: page.id,
    product_id: page.product_id,
    product_title: facts.title,
    concept: page.concept,
    concept_name: conceptName(page.concept),
    content: page.content,
    target_url: page.target_url,
    // Not the address Shopify gives for the product: AdNest built it. A business page leads
    // to the website the owner typed.
    target_url_built: page.product_id !== null && page.target_url !== facts.storeUrl,
    html: renderPage(page.content, {
      productTitle: facts.title,
      price: facts.price,
      targetUrl: page.target_url,
    }),
    status: page.status,
    model: page.model,
    created_by: page.created_by,
    created_at: page.created_at,
  });

  /** What a page for one store product is written from, and where its button leads. */
  async function productSubject(organizationId: string, productId: string): Promise<Subject> {
    const found = await productFacts(organizationId, productId);
    if (!found) throw notFound('Product not found');
    const { details, price, inStock } = found;
    // Shopify's own address for the product; when it gives none (a password-protected
    // store, such as a development store, or a product not on the online store), the
    // usual address built from the store and the product's handle, marked as built.
    let targetUrl = details.online_store_url;
    if (!targetUrl) {
      const store = await repos.connections.findByProvider(organizationId, 'shopify');
      const shop = store?.external_account_id;
      if (shop && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop) && details.handle) {
        targetUrl = `https://${shop}/products/${encodeURIComponent(details.handle)}`;
      }
    }
    if (!targetUrl) {
      throw conflict(
        'Shopify gives no address for this product and AdNest cannot build one, so a page would have nowhere to send people. Sync the store and try again.',
      );
    }
    let bestSeller = false;
    if (business) {
      try {
        const summary = await business(organizationId);
        bestSeller = summary.products.some((p) => p.product_id === details.id && p.units_sold > 0);
      } catch (error) {
        logger.warn({ err: error }, 'Could not read the business summary for landing pages');
      }
    }
    return {
      productId: details.id,
      targetUrl,
      facts: { title: details.title, price, storeUrl: details.online_store_url },
      conceptFacts: {
        hasProduct: true,
        hasPrice: price !== null,
        isBestSeller: bestSeller,
        hasKeywords: false,
      },
      data: {
        product: {
          title: details.title,
          description: details.description,
          price,
          in_stock: inStock,
          best_seller: bestSeller,
        },
      },
      texts: [details.title, details.description, price],
    };
  }

  /**
   * What a page about the business itself is written from (its profile and its website's
   * text, read in Settings), for a business with no store product. The button leads to the
   * website saved in Settings.
   */
  async function businessSubject(organizationId: string): Promise<Subject> {
    const profile = await repos.businessProfiles.findByOrganization(organizationId);
    if (!profile?.website) {
      throw conflict(
        'Add your website in Settings, under Business, so the page has somewhere to send people.',
      );
    }
    if (!profile.website_text && !profile.offering) {
      throw conflict(
        'AdNest does not know what your business offers yet. In Settings, under Business, read your website or say what you sell.',
      );
    }
    const facts = {
      industry: profile.industry,
      offering: profile.offering,
      target_customer: profile.target_customer,
      locations_served: profile.locations_served,
      conversion_definition: profile.conversion_definition,
      website_text: profile.website_text,
    };
    return {
      productId: null,
      targetUrl: profile.website,
      facts: { title: siteName(profile.website), price: null, storeUrl: null },
      conceptFacts: { hasProduct: false, hasPrice: false, isBestSeller: false, hasKeywords: false },
      data: { business: facts },
      texts: [
        profile.industry,
        profile.offering,
        profile.target_customer,
        profile.conversion_definition,
        profile.website_text,
        ...profile.locations_served,
      ],
    };
  }

  async function record(run: Parameters<typeof repos.aiRuns.insert>[0]) {
    try {
      await repos.aiRuns.insert({ task_type: AI_TASK, ...run });
    } catch (error) {
      logger.error({ err: error }, 'Could not record the AI run');
    }
  }

  return {
    /** The organization's pages not discarded, newest first, each built for preview. Any member. */
    async list(user: AuthUser): Promise<LandingPageDraft[]> {
      const organizationId = requireOrganizationId(user);
      const pages = await repos.landingPages.listByOrganization(organizationId, MAX_LISTED);
      const facts = new Map<string, PageFacts>();
      const drafts: LandingPageDraft[] = [];
      for (const page of pages) {
        const key = page.product_id ?? `site:${page.target_url}`;
        if (!facts.has(key)) facts.set(key, await factsFor(organizationId, page));
        drafts.push(toDraft(page, facts.get(key)!));
      }
      return drafts;
    },

    /** Whether pages can be previewed in a sandbox on this server. */
    sandboxPreview: sandbox !== undefined,

    /**
     * Owners only. Serves the page from a temporary sandbox and returns its address, so the
     * owner can open the real page in any browser or on a phone. Nothing is published to the
     * store; the sandbox is deleted after `keepSeconds`, and a newer preview from the same
     * organization replaces the older one. Logged by the sandbox service; not audited (nothing
     * in AdNest's data changes).
     */
    async previewInSandbox(actor: AuthUser, id: string): Promise<LandingPagePreview> {
      const organizationId = requireOrgOwner(actor);
      if (!sandbox) throw conflict('Sandbox previews are not available on this server');
      const page = await repos.landingPages.findById(id);
      if (!page || page.organization_id !== organizationId) {
        throw notFound('Landing page not found');
      }
      if (page.status !== 'draft') throw conflict('This page was discarded');
      const facts = await factsFor(organizationId, page);
      // The product's (or the business's) other drafts come along, so every variant can be compared from one link
      // (a new preview replaces the organization's previous sandbox).
      const others = (await repos.landingPages.listByOrganization(organizationId, MAX_LISTED))
        .filter((p) => p.product_id === page.product_id && p.status === 'draft' && p.id !== id)
        .slice(0, MAX_COMPARED - 1);
      const drafts = [page, ...others].map((p) => toDraft(p, facts));
      const pathOf = (draftId: string) => `/p/${draftId}/`;
      const compare = drafts.length > 1;

      const result = await sandbox.previewSite({
        purpose: 'landing-page-preview',
        scope: organizationId,
        files: [
          {
            name: 'index.html',
            content: compare
              ? renderComparePage(
                  facts.title,
                  drafts.map((d) => ({
                    label: d.concept_name,
                    headline: d.content.headline,
                    path: pathOf(d.id),
                  })),
                )
              : drafts[0]!.html,
          },
          ...drafts.map((d) => ({ name: `p/${d.id}/index.html`, content: d.html })),
        ],
        // The first page served names this page's headline either way.
        expect: escapeHtml(page.content.headline),
        keepSeconds: sandbox.keepSeconds,
      });
      if (!result.ok || !result.preview_url) {
        logger.warn(
          { landingPageId: id, sandboxId: result.sandbox_id, err: result.error },
          'Landing page sandbox preview failed',
        );
        throw conflict('The preview could not be prepared. Try again in a minute.');
      }
      return {
        id,
        preview_url: samePreview(result.preview_url, pathOf(id)),
        compare_url: compare ? samePreview(result.preview_url, '/') : null,
        variants: drafts.length,
        expires_at: result.destroy_at ?? result.preview_expires_at!,
      };
    },

    /** Owners only. Marks a page discarded; it stays in the record. */
    async discard(actor: AuthUser, id: string): Promise<{ id: string; status: 'discarded' }> {
      const organizationId = requireOrgOwner(actor);
      const found = await repos.landingPages.findById(id);
      if (!found || found.organization_id !== organizationId) {
        throw notFound('Landing page not found');
      }
      const discarded = await repos.landingPages.discard(id, new Date(now()).toISOString());
      if (!discarded) throw conflict('This page was already discarded');
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'landing_page.discarded',
        target_type: 'landing_page',
        target_id: id,
        metadata: { product_id: found.product_id, concept: found.concept },
      });
      return { id, status: 'discarded' };
    },

    /**
     * Owners only. Writes up to two page variants, each on its own concept: for a product, or
     * without `product_id` for the business itself.
     */
    async generate(
      actor: AuthUser,
      input: GenerateLandingPagesInput,
    ): Promise<GenerateLandingPagesResponse> {
      const organizationId = requireOrgOwner(actor);
      if (!ai) throw conflict('The AI is not set up on this server');
      const note = input.note?.trim() || null;
      const subject = input.product_id
        ? await productSubject(organizationId, input.product_id)
        : await businessSubject(organizationId);

      const recent = (await repos.landingPages.listByOrganization(organizationId, MAX_LISTED))
        .filter((page) => page.product_id === subject.productId)
        .map((page) => page.concept);
      const concepts = pickConcepts(subject.conceptFacts, {
        recentlyUsed: recent,
        count: PAGES_PER_REQUEST,
      });

      const base = {
        organization_id: organizationId,
        requested_by: actor.id,
        purpose: LANDING_PAGES_PURPOSE,
        summary: null,
      };
      const user = `<page_data>\n${JSON.stringify(
        {
          concepts: concepts.map((c) => ({ key: c.key, name: c.name, brief: c.brief })),
          ...subject.data,
          owner_note: note,
        },
        null,
        2,
      )}\n</page_data>`;
      // What the model was given, kept with the run when context recording is on.
      const prompt = (output: unknown) => ({ system: LANDING_PAGE_SYSTEM_PROMPT, user, output });
      const started = Date.now();
      let result;
      try {
        result = await ai.generate({
          task: AI_TASK,
          system: LANDING_PAGE_SYSTEM_PROMPT,
          user,
          schema: modelPagesSchema,
        });
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        logger.warn({ failure: error.failure }, `Landing pages failed: ${error.message}`);
        await record({
          ...base,
          model: modelFor(ai, AI_TASK),
          status: 'failed',
          input_tokens: 0,
          output_tokens: 0,
          proposals_created: 0,
          proposals_skipped: 0,
          skipped: [],
          error: error.failure,
          duration_ms: Date.now() - started,
          context: prompt(null),
        });
        throw conflict('The AI could not write landing pages just now. Try again in a minute.');
      }
      const durationMs = Date.now() - started;

      const allowed = allowedFrom([...subject.texts, note]);
      const wanted = new Set(concepts.map((c) => c.key));
      const used = new Set<string>();
      const refused: GenerateLandingPagesResponse['refused'] = [];
      const accepted: NewLandingPage[] = [];
      for (const page of result.output.pages) {
        const name = conceptName(page.concept);
        if (!wanted.has(page.concept) || used.has(page.concept)) {
          refused.push({ concept: null, why: 'it did not follow one of the concepts given' });
          continue;
        }
        used.add(page.concept);
        const checked = checkPage(page, allowed);
        if ('refused' in checked) {
          refused.push({ concept: name, why: checked.refused });
          continue;
        }
        for (const why of checked.dropped) refused.push({ concept: name, why: `dropped ${why}` });
        accepted.push({
          organization_id: organizationId,
          product_id: subject.productId,
          concept: page.concept,
          content: checked.content,
          target_url: subject.targetUrl,
          model: result.model,
          created_by: actor.id,
        });
      }

      const stored = await repos.landingPages.createMany(accepted);
      await record({
        ...base,
        model: result.model,
        status: 'succeeded',
        ...result.usage,
        proposals_created: stored.length,
        proposals_skipped: refused.filter((item) => !item.why.startsWith('dropped')).length,
        skipped: refused.map((item) => ({ campaign_name: item.concept, why: item.why })),
        error: null,
        duration_ms: durationMs,
        context: prompt(result.output),
      });
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'landing_pages.generated',
        target_type: subject.productId ? 'product' : 'business_profile',
        target_id: subject.productId ?? organizationId,
        metadata: { pages: stored.length, concepts: stored.map((p) => p.concept) },
      });
      return {
        drafts: stored.map((page) => toDraft(page, subject.facts)),
        refused,
      };
    },
  };
}

export type LandingPageService = ReturnType<typeof createLandingPageService>;
