import type { Logger } from 'pino';
import type {
  AccountBrain,
  BusinessSummary,
  MarketResearch,
  Opportunity,
  Campaign,
  CampaignPlan,
  GenerateCampaignPlanInput,
  SearchCampaignPlan,
  UpdateCampaignPlanInput,
  ApprovalCampaignCreate,
  ApprovalRequest,
} from '@adnest/shared';
import { conversionTrackingOn } from '@adnest/shared';
import {
  CAMPAIGN_PLAN_REPAIR_SYSTEM_PROMPT,
  CAMPAIGN_PLAN_SYSTEM_PROMPT,
  adTextLimits,
  buildCampaignPlanRequest,
  buildPlanRepairRequest,
  modelCampaignPlanSchema,
  modelPlanRepairSchema,
} from '../ai/campaignPlanPrompt';
import {
  KNOWLEDGE,
  MAX_ENTRIES_PER_REQUEST,
  selectKnowledge,
  type KnowledgeSignal,
} from '../knowledge';
import { createKnowledgeSearch } from '../knowledge/search';
import { allowedFrom, cleanAd } from '../ai/adCopyRules';
import { AiError, modelFor, type AiClient, type AiTaskType } from '../lib/ai';
import { badRequest, conflict, notFound } from '../lib/errors';
import { adNestPlanFor, checkApproval } from '../policy/changePolicy';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import { conversionTracking } from '../metrics/accountSignals';
import { formatAmount } from '../metrics/attention';
import { checkPlanEdit } from '../planning/editPlan';
import { buildEvidence } from '../planning/flightEvidence';
import { forecastPlan, forecastReasons, HISTORY_DAYS } from '../planning/forecast';
import { storeHomeUrl, storeProductUrl } from '../planning/landingPage';
import {
  applyPlanRepair,
  checkFlightWords,
  checkModelPlan,
  FIGURE,
  decideBidding,
  decideBudget,
  noTrackingBiddingWhy,
  planChecks,
  planGaps,
} from '../planning/searchPlan';
import type { Repositories, StoredCampaignPlan } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import type { WorkCaller } from '../autopilot/caller';
import { emptyProfile, missingAnswers, storeFigures } from './businessProfileService';
import { launchBlockers } from './launchReadiness';

/** A whole new campaign: the complex model (lib/ai/models.ts). */
const AI_TASK: AiTaskType = 'COMPLEX_ANALYSIS';

/** The `purpose` of these runs in `ai_runs`. */
export const CAMPAIGN_PLAN_PURPOSE = 'campaign_plan';
const MAX_LISTED = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * A sync must have started this long after a campaign was created before its absence counts:
 * a sync already reading Google while the campaign was being created would not see it.
 */
const SYNC_MARGIN_MS = 2 * 60 * 1000;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** How much of a product's description the model is shown. */
const DESCRIPTION_CHARS = 800;
/** Best sellers shown to the model when no product is chosen. */
const BEST_SELLERS = 10;
/** Product titles shown to the model when no product is chosen. */
const MAX_CATALOG_TITLES = 40;
/** The account's own searches shown to the model (text only), most clicked first. */
const MAX_ACCOUNT_SEARCHES = 30;

export type CampaignPlanDeps = {
  ai: AiClient | null;
  business?: (organizationId: string) => Promise<BusinessSummary>;
  logger: Pick<Logger, 'warn' | 'error'>;
  now?: () => number;
  /**
   * Google's own locations for place names (read only); absent on a server without Google
   * Ads, where plans cannot be proposed for creation.
   */
  resolveLocations?: (
    organizationId: string,
    names: string[],
  ) => Promise<{ found: Array<{ resource_name: string; name: string }>; unknown: string[] }>;
  /**
   * Rejects a waiting request as the owner, through the approval service (so the decision is
   * recorded and audited like any rejection). Discarding a plan that waits for approval uses
   * it; without it such a plan must be rejected on the Approvals page first.
   */
  rejectRequest?: (actor: AuthUser, approvalId: string, note: string) => Promise<unknown>;
  /**
   * Whether the owner's plan allows creating campaigns in Google Ads (approving checks it
   * again at that moment). With it, a
   * plan that came through every check is sent for approval as soon as it is written; absent
   * or false, plans stay drafts until an owner sends them.
   */
  canCreateCampaigns?: (organizationId: string) => Promise<boolean>;
  /** Flight Plan evidence: the Account Brain (accountBrainService.brainFor). */
  brain?: (organizationId: string) => Promise<AccountBrain>;
  /** Flight Plan evidence: the Opportunity Radar (opportunityService.opportunitiesFor). */
  opportunities?: (organizationId: string) => Promise<Opportunity[]>;
};

/** English (Google's language id 1000; the v26 codes and formats page, read 2026-11-28). */
const ENGLISH = { resource_name: 'languageConstants/1000', name: 'English' };

const toPlan = ({ organization_id: _org, ...plan }: StoredCampaignPlan): CampaignPlan => plan;

/**
 * Campaign plans: a proposed Search campaign for an owner to review. Code gathers the facts and
 * decides the money, bidding and targeting; the AI writes the words; code checks every part.
 * Plans are only stored; nothing is sent to Google Ads.
 */
export function createCampaignPlanService(
  repos: Pick<
    Repositories,
    | 'campaignPlans'
    | 'campaigns'
    | 'connections'
    | 'products'
    | 'productVariants'
    | 'campaignLandingPages'
    | 'metricsDaily'
    | 'accountSignals'
    | 'businessProfiles'
    | 'aiRuns'
    | 'auditLog'
    | 'approvals'
    | 'knowledgeEmbeddings'
    | 'marketResearch'
    | 'keywordData'
  >,
  {
    ai,
    business,
    logger,
    now = Date.now,
    resolveLocations,
    rejectRequest,
    canCreateCampaigns,
    brain,
    opportunities,
  }: CampaignPlanDeps,
) {
  const searchKnowledge = createKnowledgeSearch(repos.knowledgeEmbeddings, { ai, logger });

  async function record(run: Parameters<typeof repos.aiRuns.insert>[0]) {
    try {
      await repos.aiRuns.insert({ task_type: AI_TASK, ...run });
    } catch (error) {
      logger.error({ err: error }, 'Could not record the AI run');
    }
  }

  /**
   * What a plan is built and checked against, from AdNest's synced copies: the business
   * profile, connections, Google Ads campaigns and pages, the store summary, conversion
   * tracking and the last 30 days' conversions and cost.
   */
  async function accountFacts(organizationId: string) {
    const nowMs = now();
    const [profileRow, connections, campaignsPage, signals, daily, pages] = await Promise.all([
      repos.businessProfiles.findByOrganization(organizationId),
      repos.connections.listByOrganization(organizationId),
      repos.campaigns.listByOrganization(organizationId, { limit: 100, offset: 0 }),
      repos.accountSignals.list(organizationId),
      repos.metricsDaily.listSince(organizationId, isoDate(nowMs - 30 * DAY_MS)),
      repos.campaignLandingPages.listByOrganization(organizationId),
    ]);
    const profile = profileRow ?? emptyProfile(organizationId);
    const campaigns = campaignsPage.data.filter(
      (c) => c.source === 'google_ads' && c.status !== 'removed',
    );
    const googleAds = connections.find(
      (c) => c.provider === 'google_ads' && c.status === 'connected',
    );
    let summary: BusinessSummary | null = null;
    if (business) {
      try {
        summary = await business(organizationId);
      } catch (error) {
        logger.warn({ err: error }, 'Could not read the business summary for a campaign plan');
      }
    }
    const tracking = signals.conversionActionsSyncedAt
      ? conversionTracking(signals.conversionActions, isoDate(nowMs)).status
      : null;
    const ids = new Set(campaigns.map((c) => c.id));
    const recent = daily.filter((d) => ids.has(d.campaign_id));
    return {
      profile,
      connections,
      campaigns,
      pages,
      summary,
      missing: missingAnswers(profile, storeFigures(summary)),
      googleAds,
      tracking,
      conversions30d: Math.round(recent.reduce((s, d) => s + d.conversions, 0) * 100) / 100,
      cost30d: recent.reduce((s, d) => s + d.cost_micros, 0),
    };
  }

  /** A Flight Plan input that could not be read is logged and left out; the plan is still written. */
  async function optional<T>(what: string, load: () => Promise<T>): Promise<T | null> {
    try {
      return await load();
    } catch (error) {
      logger.warn({ err: error }, `Could not read ${what} for a Flight Plan`);
      return null;
    }
  }

  /** The account's searches over the forecast's days; none when they cannot be read. */
  async function recentSearchTerms(organizationId: string) {
    const from = isoDate(now() - HISTORY_DAYS * DAY_MS);
    return (
      (await optional('search terms', () =>
        repos.keywordData.listSearchTermDaysSince(organizationId, from),
      )) ?? []
    );
  }

  /** What a Flight Plan's evidence is built from, each read on its own. */
  async function flightInputs(organizationId: string) {
    const [brainFacts, research, found, terms] = await Promise.all([
      brain ? optional('the Account Brain', () => brain(organizationId)) : null,
      optional('Niche Intelligence', () => repos.marketResearch.latest(organizationId)),
      opportunities ? optional('opportunities', () => opportunities(organizationId)) : null,
      recentSearchTerms(organizationId),
    ]);
    const finished: MarketResearch | null = research?.status === 'done' ? research : null;
    return { brain: brainFacts, research: finished, opportunities: found ?? [], terms };
  }

  /** The forecast for a plan's keywords and budget, and its reasons added to the checks. */
  function withForecast(
    plan: SearchCampaignPlan,
    checks: ReturnType<typeof planChecks>,
    input: {
      terms: Parameters<typeof forecastPlan>[0]['terms'];
      campaigns: Campaign[];
      tracking: string | null;
    },
  ) {
    const result = forecastPlan({
      keywords: plan.ad_groups.flatMap((g) => g.keywords),
      dailyBudgetMicros: plan.daily_budget_micros,
      terms: input.terms,
      campaignNames: new Map(input.campaigns.map((c) => [c.id, c.name])),
      trackingRecording: input.tracking === 'recording',
    });
    const reasons = forecastReasons(result.forecast);
    checks.risk_reasons = [...checks.risk_reasons, ...reasons.risk];
    checks.confidence_reasons = [...checks.confidence_reasons, ...reasons.confidence];
    return result;
  }

  const service = {
    /** The caller's organization's plans that are not discarded, newest first. Any member. */
    /**
     * Whether a campaign counts conversions: false only when AdNest created it from a plan the
     * owner set up without conversion tracking. Any member; the campaign is already the
     * caller's organization's.
     */
    async conversionTrackingFor(
      user: AuthUser,
      campaign: Pick<Campaign, 'source' | 'external_id'>,
    ): Promise<boolean> {
      if (campaign.source !== 'google_ads') return true;
      const organizationId = requireOrganizationId(user);
      const stored = await repos.campaignPlans.listByOrganization(organizationId, 100);
      const plan = adNestPlanFor(campaign, stored);
      return plan ? conversionTrackingOn(plan.plan) : true;
    },

    async list(user: AuthUser): Promise<CampaignPlan[]> {
      const organizationId = requireOrganizationId(user);
      const stored = await repos.campaignPlans.listByOrganization(organizationId, MAX_LISTED);
      const plans = stored.map(toPlan);
      if (!plans.some((plan) => plan.status === 'created')) return plans;
      // Whether each created campaign can be launched. The list still loads if this fails.
      try {
        const [campaignsPage, pending] = await Promise.all([
          repos.campaigns.listByOrganization(organizationId, { limit: 100, offset: 0 }),
          repos.approvals.listByOrganization(organizationId, {
            state: 'pending',
            limit: 100,
            offset: 0,
          }),
        ]);
        const google = campaignsPage.data.filter(
          (c) => c.source === 'google_ads' && c.status !== 'removed',
        );
        const blocked = await launchBlockers(repos, organizationId, google, now(), stored);
        const madeIt = (plan: CampaignPlan, c: { external_id: string }) =>
          plan.google_resource_name?.endsWith(`/campaigns/${c.external_id}`) ?? false;

        // Created plans no listed campaign belongs to: not copied yet, or gone from Google Ads.
        // Gone when AdNest removed the campaign itself, or when a sync that started well after
        // the campaign was created did not find it (every sync drops what Google no longer has).
        const unmatched = plans.filter(
          (plan) => plan.status === 'created' && !google.some((c) => madeIt(plan, c)),
        );
        const gone = new Set<string>();
        if (unmatched.length > 0) {
          const [connection, copied, requests] = await Promise.all([
            repos.connections.findByProvider(organizationId, 'google_ads'),
            // Every copied campaign, not only the first page.
            repos.campaigns.listExternalIds(organizationId, 'google_ads'),
            Promise.all(
              unmatched.map((plan) =>
                plan.approval_request_id
                  ? repos.approvals.findById(plan.approval_request_id)
                  : null,
              ),
            ),
          ]);
          const syncedAt = connection?.last_synced_at
            ? Date.parse(connection.last_synced_at)
            : null;
          unmatched.forEach((plan, index) => {
            const removedHere = campaignsPage.data.some(
              (c) => c.source === 'google_ads' && c.status === 'removed' && madeIt(plan, c),
            );
            const createdAt = requests[index]?.decided_at ?? null;
            const missedBySync =
              syncedAt !== null &&
              createdAt !== null &&
              syncedAt > Date.parse(createdAt) + SYNC_MARGIN_MS &&
              !copied.some((c) => madeIt(plan, c));
            if (removedHere || missedBySync) gone.add(plan.id);
          });
        }

        return plans.map((plan) => {
          if (plan.status !== 'created') return plan;
          const campaign = google.find((c) => madeIt(plan, c)) ?? null;
          const waiting = campaign
            ? pending.data.find(
                (r) =>
                  r.campaign_id === campaign.id &&
                  r.kind === 'campaign.set_status' &&
                  r.proposed.status === 'enabled',
              )
            : undefined;
          return {
            ...plan,
            launch: {
              campaign_id: campaign?.id ?? null,
              campaign_status: campaign?.status ?? null,
              blocked_because: campaign ? (blocked.get(campaign.id) ?? null) : null,
              waiting_approval_id: waiting?.id ?? null,
              gone: gone.has(plan.id),
            },
          };
        });
      } catch (error) {
        logger.warn({ err: error }, 'Could not work out whether created campaigns can launch');
        return plans;
      }
    },

    /**
     * Owners only. Proposes creating a draft plan in Google Ads, paused: a request waiting for
     * an owner's approval like any change, carrying a copy of the campaign with its places
     * resolved to Google's own locations. Nothing is sent to Google here except that read.
     */
    async propose(actor: AuthUser, id: string): Promise<CampaignPlan> {
      return service.proposeFor({ organizationId: requireOrgOwner(actor), actorId: actor.id }, id);
    },

    /**
     * The same for a caller already resolved: an owner, or Autopilot proposing a plan it
     * wrote (the request then comes from AdNest's AI, says why, and is not audited). Either
     * way it only waits for an owner's approval.
     */
    async proposeFor(caller: WorkCaller, id: string): Promise<CampaignPlan> {
      const { organizationId } = caller;
      const found = await repos.campaignPlans.findById(id);
      if (!found || found.organization_id !== organizationId) throw notFound('Plan not found');
      if (found.status !== 'draft') {
        throw conflict(
          found.status === 'proposed'
            ? 'This plan is already waiting for approval'
            : `This plan is already ${found.status}`,
        );
      }
      if (!resolveLocations) throw conflict('Google Ads is not set up on this server');
      const facts = await accountFacts(organizationId);
      if (!facts.googleAds) throw conflict('Connect Google Ads before creating a campaign.');
      const { plan } = found;
      const daily = plan.daily_budget_micros;
      const finalUrl = plan.final_url;
      if (daily === null) throw conflict('Set a daily budget first: press Edit plan.');
      if (plan.locations.length === 0) {
        throw conflict('Say where to show the ads first: press Edit plan.');
      }
      if (!finalUrl) throw conflict('Set the page the ads lead to first: press Edit plan.');
      const withoutAd = plan.ad_groups.filter((g) => g.ad === null).map((g) => g.name);
      if (withoutAd.length > 0) {
        throw conflict(`Write an ad for ${withoutAd.join(', ')} first: press Edit plan.`);
      }
      const trackingOn = conversionTrackingOn(plan);
      const ceiling = plan.bidding.cpc_bid_ceiling_micros ?? null;
      if (plan.bidding.strategy === 'target_impression_share' && ceiling === null) {
        throw conflict('Set the highest amount to pay for a click first: press Edit plan.');
      }

      const places = await resolveLocations(organizationId, plan.locations);
      if (places.unknown.length > 0) {
        throw conflict(
          `Google Ads does not recognise ${places.unknown.map((p) => `"${p}"`).join(', ')}. Edit the plan's locations, e.g. "San Diego, California" or "United States".`,
        );
      }
      const campaign: ApprovalCampaignCreate = {
        plan_id: found.id,
        name: plan.name,
        currency: plan.currency,
        daily_budget_micros: daily,
        // Only when off: requests for plans with tracking keep their earlier shape.
        ...(trackingOn ? {} : { conversion_tracking_enabled: false }),
        bidding: {
          strategy: plan.bidding.strategy,
          target_cpa_micros: plan.bidding.target_cpa_micros,
          ...(ceiling === null ? {} : { cpc_bid_ceiling_micros: ceiling }),
        },
        geo_targets: places.found,
        language: ENGLISH,
        final_url: finalUrl,
        ad_groups: plan.ad_groups.map((g) => ({
          name: g.name,
          keywords: g.keywords,
          negative_keywords: g.negative_keywords,
          ad: cleanAd(g.ad!),
        })),
        negative_keywords: plan.negative_keywords,
        eu_political_advertising: 'does_not_contain',
      };
      const problem = checkApproval({
        kind: 'campaign.create',
        proposed: { campaign },
      } as ApprovalRequest);
      if (problem) throw conflict(`This plan cannot be proposed: ${problem}.`);

      const keywordCount = campaign.ad_groups.reduce((sum, g) => sum + g.keywords.length, 0);
      const request = await repos.approvals.create({
        organization_id: organizationId,
        campaign_id: null,
        campaign_name: plan.name,
        kind: 'campaign.create',
        proposed: { campaign },
        // There is no campaign yet: these say "nothing before".
        previous: { daily_budget_micros: null, status: 'paused', currency: plan.currency },
        note: null,
        source: caller.actorId ? 'person' : 'ai',
        reason: `${caller.actorId ? '' : `${caller.autopilotReason ?? 'Written by Autopilot.'} `}Creates a Search campaign in Google Ads, paused, so it spends nothing until it is launched: ${campaign.ad_groups.length} ad group${campaign.ad_groups.length === 1 ? '' : 's'}, ${keywordCount} keywords, ${formatAmount(daily, plan.currency)} a day, in ${places.found.map((p) => p.name).join('; ')}. Approving also declares to Google that the campaign contains no political advertising aimed at the EU.`,
        evidence: null,
        requested_by: caller.actorId,
      });
      const moved = await repos.campaignPlans.setState(
        id,
        { status: 'proposed', approval_request_id: request.id },
        ['draft'],
      );
      if (!moved) throw conflict('This plan changed while it was being proposed. Look again.');
      // Automatic work is logged, not audited.
      if (caller.actorId) {
        await repos.auditLog.insert({
          organization_id: organizationId,
          actor_id: caller.actorId,
          action: 'approval.requested',
          target_type: 'approval',
          target_id: request.id,
          metadata: { kind: request.kind, campaign: plan.name, campaign_plan_id: id },
        });
      }
      return toPlan(moved);
    },

    /**
     * Owners only. Discards a plan that is not in Google Ads: a draft, or one waiting for
     * approval, whose request is rejected first (the plan then is a draft again). A plan
     * already created in Google Ads cannot be discarded: the campaign exists there.
     */
    async discard(actor: AuthUser, id: string): Promise<{ id: string; status: 'discarded' }> {
      const organizationId = requireOrgOwner(actor);
      const found = await repos.campaignPlans.findById(id);
      if (!found || found.organization_id !== organizationId) throw notFound('Plan not found');
      if (found.status === 'created') {
        throw conflict(
          'This plan is already created in Google Ads, so it cannot be discarded here. Remove the campaign in Google Ads if you no longer want it.',
        );
      }
      if (found.status === 'proposed') {
        if (!found.approval_request_id || !rejectRequest) {
          throw conflict('Reject its request on the Campaigns page first, then discard it.');
        }
        // Throws when the request is being applied right now or was approved meanwhile.
        await rejectRequest(actor, found.approval_request_id, 'The plan was discarded.');
      }
      if (!(await repos.campaignPlans.discard(id, new Date(now()).toISOString()))) {
        throw conflict(
          found.status === 'discarded'
            ? 'This plan was already discarded'
            : 'This plan changed while it was being discarded. Look again.',
        );
      }
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'campaign_plan.discarded',
        target_type: 'campaign_plan',
        target_id: id,
        metadata: { name: found.plan.name },
      });
      return { id, status: 'discarded' };
    },

    /**
     * Owners only. Saves an owner's changes to a draft plan after the same checks: Google's
     * limits, keyword rules and what the account's evidence allows for bidding refuse the
     * change; AdNest's stricter fact rules on ad text are kept as warnings on the plan. The
     * plan as AdNest wrote it is kept on the first edit, for comparison later.
     */
    async edit(actor: AuthUser, id: string, input: UpdateCampaignPlanInput): Promise<CampaignPlan> {
      const organizationId = requireOrgOwner(actor);
      const found = await repos.campaignPlans.findById(id);
      if (!found || found.organization_id !== organizationId) throw notFound('Plan not found');
      // A plan waiting for approval can still be changed: its request is withdrawn (rejected
      // as this owner) once the changes pass the checks, and the plan is a draft again.
      const waitingRequest =
        found.status === 'proposed' && rejectRequest ? found.approval_request_id : null;
      if (found.status !== 'draft' && !waitingRequest) {
        throw conflict(
          found.status === 'proposed'
            ? 'Reject its request on the Campaigns page first, then change it.'
            : 'Only a draft plan can be changed',
        );
      }
      input = {
        ...input,
        // Left out of the request: the plan keeps its conversion tracking choice.
        conversion_tracking_enabled:
          input.conversion_tracking_enabled ?? conversionTrackingOn(found.plan),
        objective: input.objective !== undefined ? input.objective : (found.plan.objective ?? null),
        ad_groups: input.ad_groups.map((g) => ({ ...g, ad: g.ad ? cleanAd(g.ad) : null })),
      };

      const facts = await accountFacts(organizationId);
      const { profile } = facts;
      const product = found.product_id
        ? await repos.products.findDetails(organizationId, found.product_id)
        : null;
      // The store's product titles are facts here as they were when the plan was written, so
      // a line the AI was allowed to write does not turn into a warning on the first edit.
      const titles = found.product_id
        ? []
        : (await repos.products.listCatalog(organizationId, 'shopify').catch(() => []))
            .map((p) => p.title)
            .slice(0, MAX_CATALOG_TITLES);
      const checked = checkPlanEdit(input, {
        tracking: facts.tracking,
        conversions30d: facts.conversions30d,
        facts: [
          found.brief,
          profile.offering,
          profile.industry,
          profile.target_customer,
          profile.conversion_definition,
          ...profile.locations_served,
          product?.title,
          product?.description,
          ...titles,
        ],
      });
      if (!checked.ok) throw badRequest(checked.errors.slice(0, 8).join(' '));

      // Why the money and bidding are what they are, now that the owner may have chosen.
      const decidedBudget = decideBudget(profile, facts.campaigns);
      const currency = found.plan.currency;
      const daily = checked.changes.daily_budget_micros;
      let budgetWhy = found.plan.budget_why;
      const warnings = [...checked.warnings];
      if (daily !== found.plan.daily_budget_micros) {
        budgetWhy =
          daily === null
            ? 'No daily budget set yet.'
            : `Set by you: ${formatAmount(daily, currency)} a day.`;
        const monthly = profile.monthly_ad_budget_micros;
        if (daily !== null && monthly !== null) {
          const room = decidedBudget.daily_budget_micros ?? 0;
          if (daily > room) {
            warnings.push(
              `The daily budget of ${formatAmount(daily, currency)} is more than the ${formatAmount(room, currency)} a day left of your ${formatAmount(monthly, currency)} monthly budget after your other campaigns.`,
            );
          }
        }
      }
      const advised = decideBidding({
        tracking: facts.tracking,
        conversions30d: facts.conversions30d,
        cost30dMicros: facts.cost30d,
        currency,
      });
      const chosen = checked.changes.bidding;
      const objective = checked.changes.objective ?? null;
      const biddingWhy =
        checked.changes.conversion_tracking_enabled === false && objective
          ? noTrackingBiddingWhy(objective, chosen.cpc_bid_ceiling_micros ?? null, currency)
          : chosen.strategy === found.plan.bidding.strategy &&
              chosen.target_cpa_micros === found.plan.bidding.target_cpa_micros &&
              conversionTrackingOn(found.plan)
            ? found.plan.bidding.why
            : chosen.strategy === advised.strategy
              ? advised.why
              : `Chosen by you. AdNest's advice was different: ${advised.why}`;

      const plan: SearchCampaignPlan = {
        ...found.plan,
        ...checked.changes,
        budget_why: budgetWhy,
        bidding: { ...chosen, why: biddingWhy },
      };
      const sameUrl = plan.final_url === found.plan.final_url;
      const checks = planChecks({
        googleAdsConnected: Boolean(facts.googleAds),
        tracking: facts.tracking,
        conversions30d: facts.conversions30d,
        locations: plan.locations,
        budget: { daily_budget_micros: plan.daily_budget_micros, currency, why: budgetWhy },
        monthlyBudgetMicros: profile.monthly_ad_budget_micros,
        finalUrl: plan.final_url,
        finalUrlBuilt:
          sameUrl &&
          found.checks.launch_requirements.some((r) => r.why.includes('built by AdNest')),
        adGroups: plan.ad_groups,
        missing: facts.missing,
        dropped: found.checks.dropped,
        assumptions: found.checks.assumptions,
        noTracking: conversionTrackingOn(plan)
          ? null
          : {
              objective: plan.objective ?? null,
              ceilingMissing:
                plan.bidding.strategy === 'target_impression_share' &&
                (plan.bidding.cpc_bid_ceiling_micros ?? null) === null,
            },
      });
      checks.warnings = [...checks.warnings, ...warnings];
      // Keyword themes name only ad groups the edited plan still has.
      if (plan.keyword_themes) {
        const names = new Set(plan.ad_groups.map((g) => g.name));
        const themes = plan.keyword_themes
          .map((t) => ({ ...t, ad_groups: t.ad_groups.filter((g) => names.has(g)) }))
          .filter((t) => t.ad_groups.length > 0);
        plan.keyword_themes = themes.length > 0 ? themes : undefined;
      }
      // A Flight Plan's forecast follows the edited keywords and budget; older plans have none.
      if (found.plan.forecast) {
        plan.forecast = withForecast(plan, checks, {
          terms: await recentSearchTerms(organizationId),
          campaigns: facts.campaigns,
          tracking: facts.tracking,
        }).forecast;
      }

      const editedAt = new Date(now()).toISOString();
      if (waitingRequest && rejectRequest) {
        // Throws when the request is being applied right now or was approved meanwhile.
        await rejectRequest(actor, waitingRequest, 'The plan was changed.');
      }
      const saved = await repos.campaignPlans.saveEdit(id, {
        plan,
        checks,
        // The plan as AdNest wrote it; the repository keeps only the first one.
        originalPlan: found.plan,
        editedAt,
        editedBy: actor.id,
      });
      if (!saved) throw conflict('Only a draft plan can be changed');
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'campaign_plan.edited',
        target_type: 'campaign_plan',
        target_id: id,
        metadata: {
          name: plan.name,
          ad_groups: plan.ad_groups.length,
          keywords: plan.ad_groups.reduce((sum, g) => sum + g.keywords.length, 0),
          warnings: warnings.length,
          // Switching tracking off lifts the launch gate for this campaign: always recorded.
          conversion_tracking_enabled: conversionTrackingOn(plan),
          ...(plan.objective ? { objective: plan.objective } : {}),
        },
      });
      return toPlan(saved);
    },

    /** Owners only. Builds one Search campaign plan from the owner's brief. */
    async generate(actor: AuthUser, input: GenerateCampaignPlanInput): Promise<CampaignPlan> {
      return service.generateFor(
        { organizationId: requireOrgOwner(actor), actorId: actor.id },
        input,
      );
    },

    /**
     * The same for a caller already resolved: an owner, or Autopilot writing a plan for the
     * organization (no author, not audited). Code decides the same things and runs the same
     * checks either way.
     */
    async generateFor(caller: WorkCaller, input: GenerateCampaignPlanInput): Promise<CampaignPlan> {
      const { organizationId } = caller;
      if (!ai) throw conflict('The AI is not set up on this server');

      // ------------------------------------------------------------ facts, from AdNest's copies
      const {
        profile,
        connections,
        campaigns,
        pages,
        summary,
        missing,
        googleAds,
        tracking,
        conversions30d,
        cost30d,
      } = await accountFacts(organizationId);
      const flight = await flightInputs(organizationId);
      // Evidence ids the model may cite; the account's searches join once the keywords exist.
      const givenEvidence = buildEvidence({ ...flight, matchedTerms: [] });
      const clicksByTerm = new Map<string, number>();
      for (const row of flight.terms) {
        clicksByTerm.set(row.search_term, (clicksByTerm.get(row.search_term) ?? 0) + row.clicks);
      }
      const accountSearches = [...clicksByTerm]
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_ACCOUNT_SEARCHES)
        .map(([t]) => t);
      const catalogTitles = input.product_id
        ? []
        : (await repos.products.listCatalog(organizationId, 'shopify').catch(() => []))
            .map((p) => p.title)
            .slice(0, MAX_CATALOG_TITLES);

      let product: {
        id: string;
        title: string;
        description: string | null;
        price: string | null;
        url: string | null;
        urlBuilt: boolean;
      } | null = null;
      if (input.product_id) {
        const details = await repos.products.findDetails(organizationId, input.product_id);
        if (!details) throw notFound('Product not found');
        const variants = await repos.productVariants.listByProducts(organizationId, [details.id]);
        const lowest = variants
          .filter((v) => v.price_micros !== null && v.currency)
          .sort((a, b) => a.price_micros! - b.price_micros!)[0];
        let url = details.online_store_url;
        let urlBuilt = false;
        if (!url) {
          const shop = connections.find((c) => c.provider === 'shopify')?.external_account_id;
          url = storeProductUrl(shop, details.handle);
          urlBuilt = url !== null;
        }
        product = {
          id: details.id,
          title: details.title,
          description: details.description?.slice(0, DESCRIPTION_CHARS) ?? null,
          price: lowest ? formatAmount(lowest.price_micros!, lowest.currency!) : null,
          url,
          urlBuilt,
        };
      }

      // ------------------------------------------------------------ decided by code
      const budget = decideBudget(profile, campaigns);
      const bidding = decideBidding({
        tracking,
        conversions30d,
        cost30dMicros: cost30d,
        currency: budget.currency,
      });
      // Where the ads lead: the product's page, the owner's website, or a page the account's
      // ads already use. Never a page the AI makes up.
      const usedPages = new Map<string, number>();
      for (const page of pages) usedPages.set(page.url, (usedPages.get(page.url) ?? 0) + 1);
      const mostUsed = [...usedPages].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      // The store's own home page, built from its address, comes before a page some ad
      // happens to use (seen 2026-11-28: a test ad's page was not the business's site).
      const shop = connections.find((c) => c.provider === 'shopify')?.external_account_id;
      const storeHome = storeHomeUrl(shop);
      const finalUrl = product?.url ?? profile.website ?? storeHome ?? mostUsed;
      const finalUrlBuilt =
        (finalUrl === product?.url && Boolean(product?.urlBuilt)) ||
        (finalUrl === storeHome && finalUrl !== null);
      const locations = profile.locations_served;
      const assumptions = ['Ads in English, the language the plan is written in.'];

      const decided = {
        daily_budget:
          budget.daily_budget_micros === null ? null : budget.daily_budget_micros / 1_000_000,
        currency: budget.currency,
        budget_reason: budget.why,
        bid_strategy: bidding.strategy,
        target_cost_per_conversion:
          bidding.target_cpa_micros === null ? null : bidding.target_cpa_micros / 1_000_000,
        bidding_reason: bidding.why,
        locations,
        networks: 'Google Search only (no search partners, no Display Network)',
        landing_page: finalUrl,
      };
      const bestSellers = product
        ? []
        : (summary?.products ?? []).slice(0, BEST_SELLERS).map((p) => p.title);
      // AdNest's facts for the ad text: a number or a word in capitals may be used only when
      // it is in one of these. The store's own product titles are among them, since the model
      // is told to write about those products.
      const factTexts = [
        input.brief,
        profile.offering,
        profile.industry,
        profile.target_customer,
        profile.conversion_definition,
        ...profile.locations_served,
        product?.title,
        product?.description,
        product?.price,
        ...catalogTitles,
        ...bestSellers,
      ];
      const limits = adTextLimits(allowedFrom(factTexts));
      const businessForModel = {
        type: profile.business_type,
        industry: profile.industry,
        what_they_sell: profile.offering,
        target_customer: profile.target_customer,
        main_goal: profile.primary_goal,
        what_counts_as_a_result: profile.conversion_definition,
        seasonality: profile.seasonality,
      };
      const productForModel = product
        ? { title: product.title, description: product.description, price: product.price }
        : null;
      const data = {
        decided_by_adnest: decided,
        business: businessForModel,
        product: productForModel,
        // What the checks on ad text allow, so the model writes lines that pass them.
        ad_text_limits: limits,
        store_best_sellers: bestSellers,
        // What the store really sells, so the plan never invents a product line.
        store_products: product ? [] : catalogTitles,
        existing_campaigns: campaigns.map((c) => c.name),
        conversion_tracking: tracking,
        // Words only: a detail with a figure in it is withheld, and the searches carry none.
        evidence: givenEvidence.map((e) => ({
          id: e.id,
          about: e.label,
          says: FIGURE.test(e.detail) ? null : e.detail,
          basis: e.kind === 'estimated' ? 'inference' : 'fact',
          speaks_to: e.supports,
        })),
        account_searches: accountSearches,
      };
      const signalsForKnowledge = new Set<KnowledgeSignal>(['always']);
      if (tracking !== 'recording') signalsForKnowledge.add('no_conversions');
      if (summary?.has_store) signalsForKnowledge.add('store');
      // How AdNest builds a new Search campaign always comes first; the rest by relevance.
      const pinned = KNOWLEDGE.filter(
        (entry) => entry.id === 'strategy.campaigns.new_search_campaign',
      );
      const knowledge = [
        ...pinned,
        ...selectKnowledge({
          request: `${input.brief} keywords negative ads bidding`,
          signals: signalsForKnowledge,
          similarity: await searchKnowledge(input.brief),
        }).filter((entry) => !pinned.includes(entry)),
      ].slice(0, MAX_ENTRIES_PER_REQUEST);

      // ------------------------------------------------------------ the words, from the AI
      const base = {
        organization_id: organizationId,
        requested_by: caller.actorId,
        purpose: CAMPAIGN_PLAN_PURPOSE,
        request: input.brief,
        summary: null,
      };
      const user = buildCampaignPlanRequest({ brief: input.brief, data, knowledge });
      // What the model was given, kept with the run when context recording is on.
      const prompt = (output: unknown) => ({ system: CAMPAIGN_PLAN_SYSTEM_PROMPT, user, output });
      const started = Date.now();
      let result;
      try {
        result = await ai.generate({
          task: AI_TASK,
          system: CAMPAIGN_PLAN_SYSTEM_PROMPT,
          user,
          schema: modelCampaignPlanSchema,
        });
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        logger.warn({ failure: error.failure }, `Campaign plan failed: ${error.message}`);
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
        throw conflict('The AI could not write a plan just now. Try again in a minute.');
      }
      const durationMs = Date.now() - started;
      const parsed = modelCampaignPlanSchema.parse(result.output);

      // ------------------------------------------------------------ checked by code
      let checked = checkModelPlan(parsed, factTexts);

      // ------------------------------------------------------------ completed once, if short
      // An ad group the checks left without an ad, with a thin ad or with too few keywords is
      // sent back once for the missing words only, which pass the same checks. So a plan can
      // be approved as it is instead of being fixed by hand. A plan that came through whole
      // makes no second call; a second call that fails leaves the plan as it was.
      const gaps = planGaps(checked);
      if (gaps.length > 0) {
        const repairUser = buildPlanRepairRequest({
          brief: input.brief,
          business: businessForModel,
          product: productForModel,
          adTextLimits: limits,
          gaps,
          campaignKeywords: checked.adGroups.flatMap((g) => g.keywords.map((k) => k.text)),
          campaignNegatives: [
            ...checked.negatives,
            ...checked.adGroups.flatMap((g) => g.negative_keywords),
          ].map((k) => k.text),
          removed: checked.dropped.slice(0, 40),
        });
        const repairRun = {
          ...base,
          proposals_created: 0,
          proposals_skipped: 0,
          skipped: [],
        };
        const repairStarted = Date.now();
        try {
          const repair = await ai.generate({
            task: AI_TASK,
            system: CAMPAIGN_PLAN_REPAIR_SYSTEM_PROMPT,
            user: repairUser,
            schema: modelPlanRepairSchema,
          });
          checked = applyPlanRepair(checked, modelPlanRepairSchema.parse(repair.output), factTexts);
          await record({
            ...repairRun,
            model: repair.model,
            status: 'succeeded',
            ...repair.usage,
            error: null,
            duration_ms: Date.now() - repairStarted,
            context: {
              system: CAMPAIGN_PLAN_REPAIR_SYSTEM_PROMPT,
              user: repairUser,
              output: repair.output,
            },
          });
        } catch (error) {
          // A wrong-shaped answer is treated like a failed call: the plan stays as checked.
          const failure = error instanceof AiError ? error.failure : 'invalid_output';
          logger.warn({ failure }, 'Completing a campaign plan failed; kept it as checked');
          await record({
            ...repairRun,
            model: modelFor(ai, AI_TASK),
            status: 'failed',
            input_tokens: 0,
            output_tokens: 0,
            error: failure,
            duration_ms: Date.now() - repairStarted,
            context: {
              system: CAMPAIGN_PLAN_REPAIR_SYSTEM_PROMPT,
              user: repairUser,
              output: null,
            },
          });
        }
      }
      const modelAssumptions = parsed.assumptions
        .map((a) => a.replace(/\s+/g, ' ').trim().slice(0, 300))
        .filter(Boolean)
        .slice(0, 8);
      const plan: SearchCampaignPlan = {
        campaign_type: 'search',
        name: checked.name,
        goal: profile.primary_goal,
        currency: budget.currency,
        daily_budget_micros: budget.daily_budget_micros,
        budget_why: budget.why,
        bidding: {
          strategy: bidding.strategy,
          target_cpa_micros: bidding.target_cpa_micros,
          why: bidding.why,
        },
        locations,
        languages: ['English'],
        networks: { google_search: true, search_partners: false, display: false },
        final_url: finalUrl,
        ad_groups: checked.adGroups,
        negative_keywords: checked.negatives,
        summary: parsed.summary.replace(/\s+/g, ' ').trim().slice(0, 2000),
      };
      const checks = planChecks({
        googleAdsConnected: Boolean(googleAds),
        tracking,
        conversions30d,
        locations,
        budget,
        monthlyBudgetMicros: profile.monthly_ad_budget_micros,
        finalUrl,
        finalUrlBuilt,
        adGroups: checked.adGroups,
        missing,
        dropped: checked.dropped,
        assumptions: [...assumptions, ...modelAssumptions],
      });
      // Flight Plan: forecast and evidence by code, the model's words checked against them.
      const { forecast, matchedTerms } = withForecast(plan, checks, {
        terms: flight.terms,
        campaigns,
        tracking,
      });
      const evidence = buildEvidence({ ...flight, matchedTerms });
      Object.assign(
        plan,
        checkFlightWords(parsed, {
          evidenceIds: new Set(evidence.map((e) => e.id)),
          adGroupNames: new Set(plan.ad_groups.map((g) => g.name)),
        }),
        { evidence, forecast },
      );
      if (checked.adGroups.length === 0) {
        await record({
          ...base,
          model: result.model,
          status: 'failed',
          ...result.usage,
          proposals_created: 0,
          proposals_skipped: checked.dropped.length,
          skipped: checked.dropped.slice(0, 20).map((why) => ({ campaign_name: null, why })),
          error: 'no_ad_groups',
          duration_ms: durationMs,
          context: prompt(result.output),
        });
        throw conflict(
          'None of the ad groups the AI wrote passed AdNest’s checks. Try again, or describe the campaign in more detail.',
        );
      }

      const stored = await repos.campaignPlans.create({
        organization_id: organizationId,
        brief: input.brief,
        product_id: product?.id ?? null,
        plan,
        checks,
        model: result.model,
        created_by: caller.actorId,
      });
      await record({
        ...base,
        model: result.model,
        status: 'succeeded',
        ...result.usage,
        proposals_created: 1,
        proposals_skipped: checked.dropped.length,
        skipped: checked.dropped.slice(0, 20).map((why) => ({ campaign_name: null, why })),
        error: null,
        duration_ms: durationMs,
        context: prompt(result.output),
      });
      if (caller.actorId) {
        await repos.auditLog.insert({
          organization_id: organizationId,
          actor_id: caller.actorId,
          action: 'campaign_plan.generated',
          target_type: 'campaign_plan',
          target_id: stored.id,
          metadata: { name: plan.name, ad_groups: plan.ad_groups.length },
        });
      }
      // ------------------------------------------------------------ sent for approval
      // A plan with everything creation needs goes straight to the owner's approval list, so
      // approving is the only step left. Anything missing, a plan that does not allow creating
      // campaigns, or Google not knowing a place leaves it a draft with its buttons; a failure
      // here never fails the plan that was just written.
      const ready =
        Boolean(googleAds) &&
        Boolean(resolveLocations) &&
        plan.daily_budget_micros !== null &&
        plan.locations.length > 0 &&
        plan.final_url !== null &&
        plan.ad_groups.every((group) => group.ad !== null) &&
        checks.warnings.length === 0;
      if (ready && canCreateCampaigns) {
        try {
          if (await canCreateCampaigns(organizationId)) {
            return await service.proposeFor(caller, stored.id);
          }
        } catch (error) {
          logger.warn({ err: error }, 'Could not send the new campaign plan for approval');
        }
      }
      return toPlan(stored);
    },
  };
  return service;
}

export type CampaignPlanService = ReturnType<typeof createCampaignPlanService>;
