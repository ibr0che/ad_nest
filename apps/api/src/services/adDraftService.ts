import type { Logger } from 'pino';
import type {
  AdDraft,
  ApprovalRequest,
  BusinessSummary,
  GenerateAdDraftsInput,
  GenerateAdDraftsResponse,
} from '@adnest/shared';
import { allowedFrom, checkAd, cleanAd } from '../ai/adCopyRules';
import { conceptName, pickConcepts } from '../ai/adConcepts';
import {
  AD_DRAFT_SYSTEM_PROMPT,
  buildAdDraftRequest,
  modelAdDraftsSchema,
} from '../ai/adConceptPrompt';
import type { KeywordContext } from '../ai/keywords';
import type { EntitlementService } from '../entitlements/service';
import { AiError, modelFor, type AiClient, type AiTaskType } from '../lib/ai';
import { conflict, notFound } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import { checkApproval } from '../policy/changePolicy';
import { formatAmount } from '../metrics/attention';
import { productHandleFromUrl } from '../metrics/productMapping';
import { fallbackLandingPage } from '../planning/landingPage';
import type { NewAdDraft, Repositories, StoredAdDraft } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { AUTOPILOT_REASON, type WorkCaller } from '../autopilot/caller';

/** Ordinary writing work: the routine model (lib/ai/models.ts). */
const AI_TASK: AiTaskType = 'ROUTINE_ANALYSIS';

/** The `purpose` of these runs in `ai_runs`. */
export const AD_DRAFTS_PURPOSE = 'ad_drafts';
const MAX_KEYWORDS = 20;
const MAX_LISTED = 50;
/** Concepts of this many recent drafts of a campaign are left out next time, while others remain. */
const RECENT_CONCEPTS = 6;

/** Said when ad ideas are asked for a campaign that has no ad group to put an ad in. */
export const NO_AD_GROUP =
  'This campaign has no ad group yet, so a new ad has nowhere to go. Use “Plan campaign” on the Campaigns page instead: it writes the ad groups, keywords and ads.';

export type AdDraftDeps = {
  ai: AiClient | null;
  /** The account's keywords and ad groups, read live from Google; null when unavailable. */
  keywords?: (organizationId: string) => Promise<KeywordContext | null>;
  /** The business summary, to know whether a product is a best seller. */
  business?: (organizationId: string) => Promise<BusinessSummary>;
  logger: Pick<Logger, 'warn' | 'error'>;
  now?: () => number;
  /** Plan checks and metering for `rewrite`, which no route guards. Absent: it refuses. */
  entitlements?: Pick<EntitlementService, 'requireCapabilities' | 'reserve'>;
};

const withName = ({ organization_id: _org, ...draft }: StoredAdDraft): AdDraft => ({
  ...draft,
  concept_name: conceptName(draft.concept),
});

/**
 * Ad drafts: the AI writes responsive search ads for a Google Ads campaign, one per concept
 * from AdNest's library, and code checks every line before an owner sees it. Drafts are
 * only stored for review; nothing is sent to Google Ads.
 */
export function createAdDraftService(
  repos: Pick<
    Repositories,
    | 'adDrafts'
    | 'campaigns'
    | 'products'
    | 'productVariants'
    | 'campaignLandingPages'
    | 'businessProfiles'
    | 'connections'
    | 'aiRuns'
    | 'auditLog'
    | 'approvals'
  >,
  { ai, keywords: loadKeywords, business, logger, now = Date.now, entitlements }: AdDraftDeps,
) {
  async function record(run: Parameters<typeof repos.aiRuns.insert>[0]) {
    try {
      await repos.aiRuns.insert({ task_type: AI_TASK, ...run });
    } catch (error) {
      logger.error({ err: error }, 'Could not record the AI run');
    }
  }

  const service = {
    /** The caller's organization's drafts that are not discarded, newest first. Any member. */
    async list(user: AuthUser, campaignId?: string): Promise<AdDraft[]> {
      const organizationId = requireOrganizationId(user);
      const drafts = await repos.adDrafts.listByOrganization(organizationId, {
        campaignId,
        limit: MAX_LISTED,
      });
      return drafts.map(withName);
    },

    /**
     * Owners only. Proposes putting a draft live: a request to create the ad in Google Ads,
     * paused, waiting for an owner's approval like any change. The request carries a copy of
     * the ad, so what is approved is exactly this. Nothing is sent to Google here.
     */
    async propose(actor: AuthUser, id: string): Promise<AdDraft> {
      return service.proposeFor({ organizationId: requireOrgOwner(actor), actorId: actor.id }, id);
    },

    /**
     * The same for a caller already resolved: an owner, or Autopilot proposing an ad it wrote
     * (the request then comes from AdNest's AI, with the reason, and is not audited). Either
     * way it only waits for an owner's approval.
     */
    async proposeFor(caller: WorkCaller, id: string): Promise<AdDraft> {
      const { organizationId } = caller;
      const draft = await repos.adDrafts.findById(id);
      if (!draft || draft.organization_id !== organizationId) throw notFound('Ad draft not found');
      if (draft.status !== 'draft') {
        throw conflict(
          draft.status === 'proposed'
            ? 'This ad is already waiting for approval'
            : `This ad is already ${draft.status}`,
        );
      }
      if (!draft.ad_group_id) {
        throw conflict(
          'This draft has no ad group, so Google Ads would not know where to put it. Write new ideas with an ad group chosen.',
        );
      }
      const campaign = await repos.campaigns.findById(draft.campaign_id);
      if (!campaign || campaign.source !== 'google_ads' || campaign.status === 'removed') {
        throw conflict('The campaign no longer exists in Google Ads, so this ad cannot go live');
      }
      const proposed: ApprovalRequest['proposed'] = {
        ad: cleanAd({
          ad_draft_id: draft.id,
          ad_group_id: draft.ad_group_id,
          ad_group_name: draft.ad_group_name,
          headlines: draft.headlines,
          descriptions: draft.descriptions,
          path1: draft.path1,
          path2: draft.path2,
          final_url: draft.final_url,
        }),
      };
      const problem = checkApproval({ kind: 'ad.create_rsa', proposed } as ApprovalRequest);
      if (problem) throw conflict(`This ad cannot be proposed: ${problem}.`);

      const request = await repos.approvals.create({
        organization_id: organizationId,
        campaign_id: campaign.id,
        campaign_name: campaign.name,
        kind: 'ad.create_rsa',
        proposed,
        previous: {
          daily_budget_micros: campaign.daily_budget_micros,
          status: campaign.status,
          currency: campaign.currency,
        },
        note: null,
        source: caller.actorId ? 'person' : 'ai',
        reason: caller.actorId ? null : (caller.autopilotReason ?? AUTOPILOT_REASON),
        evidence: null,
        requested_by: caller.actorId,
      });
      const moved = await repos.adDrafts.setState(
        id,
        { status: 'proposed', approval_request_id: request.id },
        ['draft'],
      );
      if (!moved) throw conflict('This draft changed while it was being proposed. Look again.');
      // Automatic work is logged, not audited.
      if (caller.actorId) {
        await repos.auditLog.insert({
          organization_id: organizationId,
          actor_id: caller.actorId,
          action: 'approval.requested',
          target_type: 'approval',
          target_id: request.id,
          metadata: { kind: request.kind, campaign: campaign.name, ad_draft_id: id },
        });
      }
      return withName(moved);
    },

    /** Owners only. Marks a draft as discarded; it stays in the record. */
    async discard(actor: AuthUser, id: string): Promise<AdDraft> {
      const organizationId = requireOrgOwner(actor);
      const found = await repos.adDrafts.findById(id);
      // Another organization's draft is reported exactly like a missing one.
      if (!found || found.organization_id !== organizationId) throw notFound('Ad draft not found');
      const discarded = await repos.adDrafts.discard(id, new Date(now()).toISOString());
      if (!discarded) {
        throw conflict(
          found.status === 'draft'
            ? 'This draft was already discarded'
            : 'Only a draft can be discarded; this one is waiting for approval or already live',
        );
      }
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'ad_draft.discarded',
        target_type: 'ad_draft',
        target_id: id,
        metadata: { campaign_id: found.campaign_id, concept: found.concept },
      });
      return withName(discarded);
    },

    /**
     * Owners only. Writes new versions of an existing ad and proposes the first that passes
     * AdNest's checks: created paused, like every new ad. The old ad keeps running until the
     * owner approves pausing it. Checked and metered as the ad ideas route is.
     */
    async rewrite(
      actor: AuthUser,
      input: GenerateAdDraftsInput & { rewrite_ad_id: string },
    ): Promise<AdDraft> {
      if (!entitlements) throw conflict('Ads cannot be rewritten on this server');
      await entitlements.requireCapabilities(actor, ['CREATIVE_STUDIO', 'GOOGLE_ADS_WRITE']);
      const reservation = await entitlements.reserve(actor, 'creative_generation');
      let written: GenerateAdDraftsResponse;
      try {
        written = await service.generate(actor, input);
      } catch (error) {
        reservation.settle('released');
        throw error;
      }
      reservation.settle(written.drafts.length > 0 ? 'counted' : 'released');
      const first = written.drafts[0];
      if (!first) {
        throw conflict(
          `None of the new versions passed AdNest's checks (${written.refused[0]?.why ?? 'no ad was written'}).`,
        );
      }
      return service.propose(actor, first.id);
    },

    /** Owners only. Writes up to three drafts, each on a different concept. */
    async generate(
      actor: AuthUser,
      input: GenerateAdDraftsInput,
    ): Promise<GenerateAdDraftsResponse> {
      return service.generateFor(
        { organizationId: requireOrgOwner(actor), actorId: actor.id },
        input,
      );
    },

    /**
     * The same for a caller already resolved: an owner, or Autopilot writing for the
     * organization (drafts without an author, not audited). The checks are the same.
     */
    async generateFor(
      caller: WorkCaller,
      input: GenerateAdDraftsInput,
    ): Promise<GenerateAdDraftsResponse> {
      const { organizationId } = caller;
      if (!ai) throw conflict('The AI is not set up on this server');

      const campaign = await repos.campaigns.findById(input.campaign_id);
      if (!campaign || campaign.organization_id !== organizationId) {
        throw notFound('Campaign not found');
      }
      if (campaign.source !== 'google_ads' || campaign.status === 'removed') {
        throw conflict('Ad ideas can only be written for Google Ads campaigns that still exist');
      }

      // The product, from the store copy: its address, price and stock.
      let product: { id: string; title: string; handle: string | null } | null = null;
      let price: string | null = null;
      let inStock: boolean | null = null;
      if (input.product_id) {
        const catalog = await repos.products.listCatalog(organizationId, 'shopify');
        product = catalog.find((p) => p.id === input.product_id) ?? null;
        if (!product) throw notFound('Product not found');
        const variants = await repos.productVariants.listByProducts(organizationId, [product.id]);
        const priced = variants.filter((v) => v.price_micros !== null && v.currency);
        const lowest = priced.sort((a, b) => a.price_micros! - b.price_micros!)[0];
        price = lowest ? formatAmount(lowest.price_micros!, lowest.currency!) : null;
        const tracked = variants.filter(
          (v) => v.inventory_tracked && v.inventory_quantity !== null,
        );
        inStock =
          tracked.length === 0 ? null : tracked.some((v) => (v.inventory_quantity ?? 0) > 0);
      }

      // Ad groups and keywords, live from Google. Without them, ads are still written.
      const context = loadKeywords ? await loadKeywords(organizationId).catch(() => null) : null;
      const adGroups = (context?.adGroups ?? []).filter(
        (group) => group.campaign_external_id === campaign.external_id,
      );
      let adGroup: { id: string; name: string } | null = null;
      // Rewriting an ad: its own ad group and page, and its text to guide the topic.
      const replacing = input.rewrite_ad_id
        ? (context?.ads ?? []).find(
            (ad) =>
              ad.id === input.rewrite_ad_id && ad.campaign_external_id === campaign.external_id,
          )
        : undefined;
      if (input.rewrite_ad_id && !replacing) {
        throw notFound('Ad not found in this campaign');
      }
      if (replacing) {
        adGroup = { id: replacing.ad_group_id, name: replacing.ad_group_name };
      } else if (input.ad_group_id) {
        adGroup = adGroups.find((group) => group.id === input.ad_group_id) ?? null;
        if (!adGroup) throw notFound('Ad group not found in this campaign');
      } else if (adGroups.length === 1) {
        adGroup = adGroups[0]!;
      } else if (adGroups.length > 1) {
        throw conflict('This campaign has several ad groups: choose one');
      } else if (context) {
        // Google was read and the campaign has no ad group: an ad would have nowhere to go,
        // and AdNest cannot add an ad group to a campaign. Said before the AI is asked.
        throw conflict(NO_AD_GROUP);
      }
      const keywordTexts = [
        ...new Set(
          (context?.keywords ?? [])
            .filter((k) =>
              adGroup
                ? k.ad_group_id === adGroup.id
                : k.campaign_external_id === campaign.external_id,
            )
            .filter((k) => k.status === 'enabled')
            .map((k) => k.text),
        ),
      ].slice(0, MAX_KEYWORDS);

      // Where the ad leads: a page this campaign's ads already use.
      const pages = (await repos.campaignLandingPages.listByOrganization(organizationId))
        .filter((page) => page.campaign_id === campaign.id)
        .map((page) => page.url);
      let finalUrl: string | null;
      if (replacing?.final_url) {
        finalUrl = replacing.final_url;
      } else if (product?.handle) {
        const handle = product.handle.toLowerCase();
        finalUrl =
          pages.find((url) => productHandleFromUrl(url) === handle) ??
          (pages[0]
            ? `${new URL(pages[0]).origin}/products/${encodeURIComponent(product.handle)}`
            : null);
      } else {
        const counts = new Map<string, number>();
        for (const url of pages) counts.set(url, (counts.get(url) ?? 0) + 1);
        finalUrl =
          [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
      }
      if (!finalUrl) {
        // No ad of this campaign shows a page (a campaign without ads yet): the business's
        // own addresses, never a made-up one.
        const [profile, connections] = await Promise.all([
          repos.businessProfiles.findByOrganization(organizationId),
          repos.connections.listByOrganization(organizationId),
        ]);
        finalUrl = fallbackLandingPage({
          productHandle: product?.handle,
          website: profile?.website ?? null,
          shop: connections.find((c) => c.provider === 'shopify')?.external_account_id,
        }).url;
      }
      if (!finalUrl) {
        throw conflict(
          'AdNest does not know which page these ads should lead to. Add your website in Settings, under Business.',
        );
      }

      let bestSeller = false;
      if (product && business) {
        try {
          const summary = await business(organizationId);
          bestSeller = summary.products.some(
            (p) => p.product_id === product!.id && p.units_sold > 0,
          );
        } catch (error) {
          logger.warn({ err: error }, 'Could not read the business summary for ad ideas');
        }
      }

      const concepts = pickConcepts(
        {
          hasProduct: product !== null,
          hasPrice: price !== null,
          isBestSeller: bestSeller,
          hasKeywords: keywordTexts.length > 0,
        },
        { recentlyUsed: await repos.adDrafts.recentConcepts(campaign.id, RECENT_CONCEPTS) },
      );
      const note = input.note?.trim() || null;

      const base = {
        organization_id: organizationId,
        requested_by: caller.actorId,
        purpose: AD_DRAFTS_PURPOSE,
        summary: null,
      };
      const user = buildAdDraftRequest({
        concepts,
        campaign: campaign.name,
        adGroup: adGroup?.name ?? null,
        keywords: keywordTexts,
        product: product
          ? { title: product.title, price, in_stock: inStock, best_seller: bestSeller }
          : null,
        note,
        replacing: replacing
          ? { headlines: replacing.headlines, descriptions: replacing.descriptions }
          : null,
      });
      // What the model was given, kept with the run when context recording is on.
      const prompt = (output: unknown) => ({ system: AD_DRAFT_SYSTEM_PROMPT, user, output });
      const started = Date.now();
      let result;
      try {
        result = await ai.generate({
          task: AI_TASK,
          system: AD_DRAFT_SYSTEM_PROMPT,
          user,
          schema: modelAdDraftsSchema,
        });
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        logger.warn({ failure: error.failure }, `Ad ideas failed: ${error.message}`);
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
        throw conflict('The AI could not write ad ideas just now. Try again in a minute.');
      }
      const durationMs = Date.now() - started;

      // Every number and capitalised word the ads may use comes from these.
      const allowed = allowedFrom([
        campaign.name,
        adGroup?.name,
        product?.title,
        price,
        note,
        ...keywordTexts,
      ]);
      const wanted = new Map(concepts.map((concept) => [concept.key, concept]));
      const used = new Set<string>();
      const refused: GenerateAdDraftsResponse['refused'] = [];
      const accepted: NewAdDraft[] = [];
      for (const draft of result.output.drafts) {
        const name = conceptName(draft.concept);
        if (!wanted.has(draft.concept) || used.has(draft.concept)) {
          refused.push({ concept: null, why: 'it did not follow one of the concepts given' });
          continue;
        }
        used.add(draft.concept);
        const checked = checkAd(draft, allowed);
        if ('refused' in checked) {
          refused.push({ concept: name, why: checked.refused });
          continue;
        }
        for (const why of checked.dropped) refused.push({ concept: name, why: `dropped ${why}` });
        accepted.push({
          organization_id: organizationId,
          campaign_id: campaign.id,
          ad_group_id: adGroup?.id ?? null,
          ad_group_name: adGroup?.name ?? null,
          product_id: product?.id ?? null,
          concept: draft.concept,
          headlines: checked.headlines,
          descriptions: checked.descriptions,
          path1: checked.path1,
          path2: checked.path2,
          final_url: finalUrl,
          model: result.model,
          created_by: caller.actorId,
        });
      }

      const stored = await repos.adDrafts.createMany(accepted);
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
      if (caller.actorId) {
        await repos.auditLog.insert({
          organization_id: organizationId,
          actor_id: caller.actorId,
          action: 'ad_drafts.generated',
          target_type: 'campaign',
          target_id: campaign.id,
          metadata: { drafts: stored.length, concepts: stored.map((d) => d.concept) },
        });
      }
      return { drafts: stored.map(withName), refused };
    },
  };
  return service;
}

export type AdDraftService = ReturnType<typeof createAdDraftService>;
