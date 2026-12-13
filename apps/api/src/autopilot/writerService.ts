import type { Logger } from 'pino';
import type { BusinessSummary, Campaign } from '@adnest/shared';
import type { KeywordContext } from '../ai/keywords';
import type { EntitlementService } from '../entitlements/service';
import { unadvertisedBestSellers, unadvertisedProducts } from '../metrics/business';
import { createdByAdNest } from '../policy/changePolicy';
import type { Repositories } from '../repositories/types';
import { findCreativeSignals, RECENT_IDEAS_DAYS } from '../rules/creativeSignals';
import type { AdDraftService } from '../services/adDraftService';
import type { CampaignPlanService } from '../services/campaignPlanService';
import type { WorkCaller } from './caller';
import {
  chooseWork,
  DEFAULT_WRITING,
  FOLLOWUP_MIN_DAYS,
  FOLLOWUP_MIN_IMPRESSIONS,
  PLAN_REPEAT_DAYS,
  type WriterChoice,
} from './writer';

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** After a piece of writing failed, Autopilot leaves that organization alone this long. */
const FAILURE_PAUSE_MS = DAY_MS;

export type AutopilotWriterDeps = {
  adDrafts: Pick<AdDraftService, 'generateFor' | 'proposeFor'>;
  campaignPlans: Pick<CampaignPlanService, 'generateFor'>;
  entitlements: Pick<EntitlementService, 'forOrganization' | 'reserveFor'>;
  business: (organizationId: string) => Promise<BusinessSummary>;
  /** The account's ad groups and keywords; absent, a campaign's ad group cannot be chosen. */
  keywords?: (organizationId: string) => Promise<KeywordContext | null>;
  logger: Pick<Logger, 'info' | 'warn'>;
  now?: () => number;
};

export type AutopilotWriterRepos = Pick<
  Repositories,
  | 'autopilotSettings'
  | 'autopilotWriting'
  | 'connections'
  | 'campaigns'
  | 'approvals'
  | 'adDrafts'
  | 'campaignPlans'
  | 'metricsDaily'
  | 'products'
  | 'businessProfiles'
  | 'accountSignals'
>;

/**
 * Autopilot's writing: after a sync, at most one ad-idea batch or campaign plan, written
 * through the same services and checks an owner's own request goes through, and put in the
 * approval list. It never approves what it writes. Counted against the plan's usage like an
 * owner's request. Never throws: a sync is never failed by it. Logged, not audited.
 */
export function createAutopilotWriter(
  repos: AutopilotWriterRepos,
  {
    adDrafts,
    campaignPlans,
    entitlements,
    business,
    keywords,
    logger,
    now = Date.now,
  }: AutopilotWriterDeps,
) {
  /** Organizations whose last piece of writing failed, and when (this process only). */
  const failedAt = new Map<string, number>();
  /** Organizations being written for now: both Sync buttons pressed in a row write once. */
  // shortcut: per process, use a database lock if the API and the worker ever overlap often.
  const busy = new Set<string>();

  async function googleCampaigns(organizationId: string): Promise<Campaign[]> {
    const found: Campaign[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await repos.campaigns.listByOrganization(organizationId, { limit: 100, offset });
      found.push(...page.data.filter((c) => c.source === 'google_ads' && c.status !== 'removed'));
      if (page.data.length < 100 || offset + 100 >= page.total) return found;
    }
  }

  /** The ad group a new ad goes into: the only one, or the one people saw most. */
  function adGroupFor(context: KeywordContext | null, campaign: Campaign): string | null {
    if (!context) return null;
    const groups = context.adGroups.filter(
      (group) => group.campaign_external_id === campaign.external_id,
    );
    if (groups.length === 0) return null;
    if (groups.length === 1) return groups[0]!.id;
    const seen = new Map<string, number>();
    for (const keyword of context.keywords) {
      seen.set(keyword.ad_group_id, (seen.get(keyword.ad_group_id) ?? 0) + keyword.impressions);
    }
    return [...groups].sort(
      (a, b) => (seen.get(b.id) ?? 0) - (seen.get(a.id) ?? 0) || a.id.localeCompare(b.id),
    )[0]!.id;
  }

  async function decide(organizationId: string): Promise<{
    choice: WriterChoice;
    campaigns: Campaign[];
    context: KeywordContext | null;
  }> {
    const none = (why: string) => ({
      choice: { kind: 'none', why } as WriterChoice,
      campaigns: [],
      context: null,
    });
    const settings = await repos.autopilotSettings.find(organizationId);
    if (!settings?.enabled) return none('Autopilot is off');
    // A failed read is not "never saved": it stops here, since the owner may have said no.
    const writing = (await repos.autopilotWriting.find(organizationId)) ?? DEFAULT_WRITING;
    if (!writing.write_ad_ideas && !writing.write_campaign_plans && !writing.write_followup_ads) {
      return none('the owner has not asked Autopilot to write anything');
    }
    const plan = await entitlements.forOrganization(organizationId);
    if (!plan.active || !plan.capabilities.has('AUTOPILOT')) return none('not in the plan');

    const today = now();
    const weekAgo = new Date(today - 7 * DAY_MS).toISOString();
    const [connections, campaigns, pending, decided, ownDrafts, ownPlans, drafts, plans] =
      await Promise.all([
        repos.connections.listByOrganization(organizationId),
        googleCampaigns(organizationId),
        repos.approvals.listByOrganization(organizationId, {
          state: 'pending',
          limit: 100,
          offset: 0,
        }),
        repos.approvals.listByOrganization(organizationId, {
          state: 'decided',
          limit: 100,
          offset: 0,
        }),
        repos.adDrafts.listAutopilotSince(
          organizationId,
          new Date(today - RECENT_IDEAS_DAYS * DAY_MS).toISOString(),
        ),
        repos.campaignPlans.listAutopilotSince(
          organizationId,
          new Date(today - PLAN_REPEAT_DAYS * DAY_MS).toISOString(),
        ),
        repos.adDrafts.listByOrganization(organizationId, { limit: 50 }),
        repos.campaignPlans.listByOrganization(organizationId, 20),
      ]);
    const recentFrom = new Date(today - RECENT_IDEAS_DAYS * DAY_MS).toISOString();
    // Campaigns with ideas in the last two weeks, an owner's or Autopilot's (discarded too).
    const recentIdeas = new Set([
      ...drafts.filter((d) => d.created_at >= recentFrom).map((d) => d.campaign_id),
      ...ownDrafts.map((d) => d.campaign_id),
    ]);
    // One batch is every draft written for one campaign at one moment.
    const batches = new Set(
      ownDrafts
        .filter((d) => d.created_at >= weekAgo)
        .map((d) => `${d.campaign_id}|${d.created_at}`),
    );

    const waiting = pending.data.filter((r) => r.source === 'ai' && r.requested_by === null);
    const adWaiting = waiting.some((r) => r.kind === 'ad.create_rsa');
    // A plan that still needs a detail from the owner never became a request, but it waits for
    // them all the same; one whose request they rejected is a draft again and does not.
    const rejectedPlans = new Set(
      decided.data.filter((r) => r.status === 'rejected').map((r) => r.proposed.campaign?.plan_id),
    );
    const planRepeatFrom = new Date(today - PLAN_REPEAT_DAYS * DAY_MS).toISOString();
    const planWaiting =
      waiting.some((r) => r.kind === 'campaign.create') ||
      plans.some(
        (p) =>
          p.created_by === null &&
          p.status === 'draft' &&
          p.created_at >= planRepeatFrom &&
          !rejectedPlans.has(p.id),
      );

    const needsFigures = writing.write_ad_ideas || writing.write_followup_ads;
    const [daily, summary, context, states] = await Promise.all([
      needsFigures
        ? repos.metricsDaily.listSince(organizationId, isoDate(today - 30 * DAY_MS))
        : Promise.resolve([]),
      writing.write_ad_ideas || writing.write_campaign_plans
        ? business(organizationId)
        : Promise.resolve(null),
      needsFigures && !adWaiting && keywords
        ? keywords(organizationId).catch(() => null)
        : Promise.resolve(null),
      needsFigures
        ? repos.accountSignals.list(organizationId).then((signals) => signals.campaignStates)
        : Promise.resolve([]),
    ]);
    // Only a Search campaign with an ad group can take the ads AdNest writes. Choosing another
    // would end in nothing, and hold back everything after it.
    const notSearch = new Set(
      states
        .filter((s) => s.channel_type !== null && s.channel_type !== 'SEARCH')
        .map((s) => s.campaign_id),
    );
    const canTakeAds = campaigns.filter(
      (c) => !notSearch.has(c.id) && adGroupFor(context, c) !== null,
    );

    const freshIdeas =
      writing.write_ad_ideas && summary
        ? findCreativeSignals({
            campaigns: canTakeAds,
            daily,
            today: isoDate(today),
            links: summary.product_links,
            advertised: summary.advertised_products,
            recentIdeas,
          }).sort((a, b) => a.change_pct - b.change_pct)
        : [];
    const planned = [...ownPlans, ...plans].map((p) => p.product_id);
    const bestSellers =
      writing.write_campaign_plans && summary ? unadvertisedBestSellers(summary, planned) : [];
    // shortcut: looks at the first 100 products, page through them if a store runs out of these.
    const otherProducts =
      writing.write_campaign_plans && summary
        ? unadvertisedProducts(
            summary,
            (await repos.products.listByOrganization(organizationId, { limit: 100, offset: 0 }))
              .data,
            planned,
          )
        : [];
    const generalPlanExists =
      ownPlans.some((p) => p.product_id === null) ||
      plans.some((p) => p.product_id === null && p.status !== 'created');
    const offering =
      writing.write_campaign_plans &&
      !generalPlanExists &&
      !campaigns.some((c) => c.status === 'enabled')
        ? ((await repos.businessProfiles.findByOrganization(organizationId))?.offering ?? null)
        : null;
    const named = (c: Campaign) => ({ campaign_id: c.id, campaign_name: c.name });
    const otherCampaigns = canTakeAds
      .filter((c) => c.status === 'enabled' && !recentIdeas.has(c.id))
      .sort((a, b) => b.spend_month_micros - a.spend_month_micros)
      .map(named);
    const followFrom = isoDate(today - FOLLOWUP_MIN_DAYS * DAY_MS);
    const followUps = writing.write_followup_ads
      ? canTakeAds.filter((campaign) => {
          if (campaign.status !== 'enabled' || recentIdeas.has(campaign.id)) return false;
          if (!createdByAdNest(campaign, plans)) return false;
          const own = daily.filter((row) => row.campaign_id === campaign.id);
          return (
            own.some((row) => row.date <= followFrom) &&
            own
              .filter((row) => row.date > followFrom)
              .reduce((sum, row) => sum + row.impressions, 0) >= FOLLOWUP_MIN_IMPRESSIONS
          );
        })
      : [];

    const google = connections.find((c) => c.provider === 'google_ads' && c.status === 'connected');
    // An account with no campaigns has only the sync itself to go by.
    const copiedAt =
      campaigns.length > 0 ? campaigns.map((c) => c.synced_at) : [google?.last_synced_at];
    const newest = Math.max(...copiedAt.map((at) => (at ? Date.parse(at) : 0)));
    const choice = chooseWork({
      autopilotOn: true,
      writing,
      capabilities: plan.capabilities,
      googleAdsConnected: google !== undefined,
      figuresAgeMs: newest === 0 ? null : today - newest,
      ideaBatchesThisWeek: batches.size,
      plansThisWeek: ownPlans.filter((p) => p.created_at >= weekAgo).length,
      adWaiting,
      planWaiting,
      freshIdeas,
      bestSellers,
      followUps: followUps.map(named),
      otherCampaigns,
      otherProducts,
      offering,
    });
    return { choice, campaigns, context };
  }

  async function write(organizationId: string): Promise<WriterChoice['kind']> {
    const failed = failedAt.get(organizationId);
    if (failed !== undefined && now() - failed < FAILURE_PAUSE_MS) return 'none';
    let choice: WriterChoice;
    let campaigns: Campaign[];
    let context: KeywordContext | null;
    try {
      ({ choice, campaigns, context } = await decide(organizationId));
    } catch (error) {
      logger.warn({ err: error, organizationId }, 'Autopilot could not decide what to write');
      return 'none';
    }
    if (choice.kind === 'none') return 'none';

    const caller: WorkCaller = { organizationId, actorId: null, autopilotReason: choice.reason };
    let reservation: Awaited<ReturnType<typeof entitlements.reserveFor>> | null = null;
    try {
      if (choice.kind === 'ad_ideas') {
        const campaign = campaigns.find((c) => c.id === choice.campaign_id);
        const adGroupId = campaign ? adGroupFor(context, campaign) : null;
        if (!campaign || !adGroupId) {
          logger.info(
            { organizationId, campaign: choice.campaign_id },
            'Autopilot wrote no ad ideas: the campaign’s ad group could not be read',
          );
          return 'none';
        }
        reservation = await entitlements.reserveFor(organizationId, 'creative_generation');
        const written = await adDrafts.generateFor(caller, {
          campaign_id: campaign.id,
          ad_group_id: adGroupId,
        });
        reservation.settle(written.drafts.length > 0 ? 'counted' : 'released');
        const first = written.drafts[0];
        // The first idea that passed the checks is put forward; the others stay drafts.
        if (first) await adDrafts.proposeFor(caller, first.id);
        logger.info(
          { organizationId, campaign: campaign.id, drafts: written.drafts.length },
          'Autopilot wrote ad ideas and sent one for approval',
        );
        if (!first) failedAt.set(organizationId, now());
        return first ? 'ad_ideas' : 'none';
      }
      reservation = await entitlements.reserveFor(organizationId, 'campaign_plan_generation');
      const plan = await campaignPlans.generateFor(caller, {
        brief: choice.brief,
        product_id: choice.product_id,
      });
      reservation.settle('counted');
      logger.info(
        { organizationId, plan: plan.id, product: choice.product_id, status: plan.status },
        plan.status === 'proposed'
          ? 'Autopilot wrote a campaign plan and sent it for approval'
          : 'Autopilot wrote a campaign plan; it needs a detail from the owner before it can be sent',
      );
      return 'campaign_plan';
    } catch (error) {
      reservation?.settle('released');
      failedAt.set(organizationId, now());
      logger.warn(
        { err: error, organizationId, kind: choice.kind },
        'Autopilot could not finish its writing; it tries again tomorrow',
      );
      return 'none';
    }
  }

  /** Does the writing that is due for the organization, if any. Says what it did. */
  return async function runWriter(organizationId: string): Promise<WriterChoice['kind']> {
    if (busy.has(organizationId)) return 'none';
    busy.add(organizationId);
    try {
      return await write(organizationId);
    } finally {
      busy.delete(organizationId);
    }
  };
}

export type AutopilotWriter = ReturnType<typeof createAutopilotWriter>;
