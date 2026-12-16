import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type {
  AccountAudit,
  AiSkippedSuggestion,
  AiSuggestionStatus,
  AiSuggestionsResponse,
  ApprovalAiReview,
  ApprovalRequest,
  BusinessSummary,
  ExternalEventSummary,
  PerformanceBucket,
} from '@adnest/shared';
import type { KeywordContext } from '../ai/keywords';
import { groupPerformance } from '../metrics/performance';
import { comparePeriods, comparisonStart, type PeriodComparison } from '../metrics/periods';
import { proposalRisk, reviewWithModel, type ReviewItem } from '../ai/proposalReview';
import {
  reviewProposals,
  type AcceptedProposal,
  type SkippedProposal,
} from '../ai/suggestionPolicy';
import { suggestionTask } from '../ai/taskRouting';
import { selectProductsForAi } from '../ai/productSelection';
import { conversionTracking } from '../metrics/accountSignals';
import { launchBlockers } from './launchReadiness';
import { removalStandings } from './campaignRemoval';
import {
  SUGGESTION_SYSTEM_PROMPT,
  buildSuggestionRequest,
  modelSuggestionsSchema,
  type ModelProposal,
  type PromptContext,
} from '../ai/suggestionPrompt';
import { AiError, modelFor, type AiClient, type AiFailure } from '../lib/ai';
import { conflict, rateLimited } from '../lib/errors';
import { requireOrgOwner, requireOrganizationId } from '../lib/orgScope';
import type { NewAiRun, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { emptyProfile, missingAnswers, storeFigures } from './businessProfileService';

/** `ai` is null when the server has no model configured: the status says so, reviews refuse. */
export type AiSuggestionDeps = {
  ai: AiClient | null;
  logger: Logger;
  now?: () => Date;
  /**
   * Reads an organization's keywords from Google Ads, or null when they cannot be read.
   * Absent on a server without Google Ads: keyword changes are then never proposed.
   */
  keywords?: (organizationId: string) => Promise<KeywordContext | null>;
  /**
   * The organization's store sales, costs, stock and ad spend over 30 days, from AdNest's
   * synced copies. Absent, or failing: the model is shown campaigns and products only.
   */
  business?: (organizationId: string) => Promise<BusinessSummary>;
  /**
   * The account audit (the same one the Overview shows), from AdNest's synced copies.
   * Absent, or failing: the model works from the account data alone.
   */
  audit?: (organizationId: string) => Promise<AccountAudit>;
  /**
   * What other tools sent in through Zapier over the last 30 days, counted by code. Absent,
   * failing or empty: the model is told nothing about them.
   */
  otherEvents?: (organizationId: string) => Promise<ExternalEventSummary>;
  /** After the AI queued changes: Autopilot applies what it may, before the reply is written. */
  onProposed?: (organizationId: string) => Promise<unknown>;
};

/** The most rows read per list; also the API's own page limit. */
const PAGE = { limit: 100, offset: 0 };
/** A second model's look at high-risk suggestions (ai/proposalReview.ts); not metered. */
export const PROPOSAL_REVIEW_PURPOSE = 'proposal_review';
/** The `ai_runs` purpose of a review of every campaign. */
export const REVIEW_PURPOSE = 'suggest_changes';
/**
 * The purpose of the removed chat's typed requests: no longer made, kept so the runs already
 * recorded are still counted (billing/aiMetering.ts).
 */
export const OWNER_REQUEST_PURPOSE = 'owner_request';
const MAX_SUMMARY_LENGTH = 2000;

const FAILURE_MESSAGES: Record<AiFailure, string> = {
  not_authorized: 'The AI service rejected this server’s key. Nothing was changed.',
  rate_limited: 'The AI service is busy. Try again in a minute.',
  refused: 'The AI declined to review this account. Nothing was changed.',
  cut_off: 'The AI’s answer was cut off. Nothing was changed; try again.',
  invalid_output: 'The AI’s answer could not be read. Nothing was changed; try again.',
  unavailable: 'The AI could not be reached. Nothing was changed. Try again in a little while.',
  out_of_credit: 'The AI service account has run out of credit. Nothing was changed.',
  // The privacy and routing settings are never loosened to make a request succeed.
  no_eligible_provider:
    'No AI host allowed by this server’s privacy and routing settings could answer. Nothing was changed.',
};

/**
 * The kinds of failure an owner is told about, each recognized in the provider's message
 * and said again in words of ours. The provider's own text is never shown: it can name the
 * model, the server's address or what the service answered, and that stays in the API's log
 * (the owner's choice, 2026-11-27: say what went wrong, but limited).
 */
const FAILURE_DETAILS: Array<[RegExp, (match: RegExpExecArray) => string]> = [
  [/did not answer within (\d+)s/, (m) => `it did not answer within ${m[1]} seconds`],
  [/could not be reached/, () => 'the AI server is not running or cannot be reached'],
  [/\berror (\d{3})\b/, (m) => `the AI service answered with error ${m[1]}`],
  // An error reported inside a reply that otherwise arrived (OpenRouter does this): there
  // is no status number, only the service's own text, which is not shown.
  [/\berror: /, () => 'the AI service reported an error while answering'],
  [/not valid JSON/, () => 'the answer was not in a form AdNest can read'],
  [
    /not in the (expected|requested) (shape|format)/,
    () => 'the answer was not in the expected form',
  ],
];

/**
 * What the owner is told when the model gave nothing usable: what that means for them,
 * then which kind of failure it was, when it is one of the kinds above.
 */
function failureMessage(failure: AiFailure, detail: string): string {
  for (const [pattern, say] of FAILURE_DETAILS) {
    const match = pattern.exec(detail);
    if (match) return `${FAILURE_MESSAGES[failure]} What went wrong: ${say(match)}.`;
  }
  return FAILURE_MESSAGES[failure];
}

/** Where a model's answer departs from the shape asked for, as one line. */
function shapeProblem(error: z.ZodError): string {
  const [issue] = error.issues;
  const where = issue?.path.join('.') ?? '';
  return `the answer was not in the expected shape${issue ? ` (${where ? `${where}: ` : ''}${issue.message})` : ''}`;
}

/** A model's answer once our own schema has accepted it. */
type Answer = { text: string; proposals: ModelProposal[] };

type Outcome = { text: string; created: ApprovalRequest[]; skipped: AiSkippedSuggestion[] };

export function createAiSuggestionService(
  repos: Pick<
    Repositories,
    | 'campaigns'
    | 'products'
    | 'approvals'
    | 'auditLog'
    | 'aiRuns'
    | 'metricsDaily'
    | 'businessProfiles'
    | 'accountSignals'
    | 'campaignPlans'
    | 'autopilotRemoval'
    | 'decisionOutcomes'
  >,
  {
    ai,
    logger,
    now = () => new Date(),
    keywords: loadKeywords,
    business: loadBusiness,
    audit: loadAudit,
    otherEvents: loadOtherEvents,
    onProposed,
  }: AiSuggestionDeps,
) {
  /** A failed record must never hide the real outcome from the caller. */
  async function record(run: NewAiRun): Promise<void> {
    try {
      await repos.aiRuns.insert(run);
    } catch (error) {
      logger.error({ err: error }, 'Could not record the AI run');
    }
  }

  /**
   * One review of every campaign of the caller's organization. Owners only. The model only
   * proposes; what passes `reviewProposals` joins the approval queue and nothing is applied.
   */
  async function run(actor: AuthUser): Promise<Outcome> {
    // The organization comes from the caller's profile. The model never names one.
    const organizationId = requireOrgOwner(actor);
    if (!ai) throw conflict('AI suggestions are not set up on this server');

    const [campaignPage, allProducts, pendingPage, decidedPage] = await Promise.all([
      repos.campaigns.listByOrganization(organizationId, PAGE),
      // Every product: which ones the model sees is chosen below, by code.
      repos.products.listAll(organizationId),
      repos.approvals.listByOrganization(organizationId, { ...PAGE, state: 'pending' }),
      // Newest first: what the owner did with earlier suggestions.
      repos.approvals.listByOrganization(organizationId, { ...PAGE, state: 'decided' }),
    ]);
    const campaigns = campaignPage.data.filter((campaign) => campaign.status !== 'removed');
    if (campaigns.length === 0) {
      throw conflict('There are no campaigns to review yet. Sync Google Ads first.');
    }
    // The duplicate check needs every waiting request, not just the first page.
    if (pendingPage.total > pendingPage.data.length) {
      throw conflict('Too many changes are already waiting. Decide some of them first.');
    }

    const today = now();
    const isoToday = today.toISOString().slice(0, 10);
    const hasGoogle = campaigns.some((campaign) => campaign.source === 'google_ads');

    // Each load below is optional: one that fails is logged and the AI answers without it.
    const optional = async <T>(load: () => Promise<T>, fallback: T, failure: string) => {
      try {
        return await load();
      } catch (error) {
        logger.warn({ err: error }, failure);
        return fallback;
      }
    };

    // The loads are independent, so they run at once rather than one after another.
    const [
      keywords,
      daily,
      business,
      savedProfile,
      signals,
      audit,
      otherEvents,
      removal,
      outcomes,
    ] = await Promise.all([
      // Keywords come straight from Google, so a keyword change is judged on what is true
      // now. Sample campaigns have none. Not optional: a failure stops the request.
      loadKeywords && hasGoogle ? loadKeywords(organizationId) : null,
      // The last seven complete days against the seven before, from the figures the
      // background sync stored: read from AdNest, never from Google, so this is quick.
      hasGoogle
        ? optional(
            () => repos.metricsDaily.listSince(organizationId, comparisonStart(isoToday)),
            null,
            'Could not read the daily figures for the AI',
          )
        : null,
      // The business side: computed by code from AdNest's copies, never by the model.
      loadBusiness
        ? optional<BusinessSummary | null>(
            () => loadBusiness(organizationId),
            null,
            'Could not work out the business figures for the AI',
          )
        : null,
      // What the owner told AdNest about the business; `undefined` when it could not be read.
      optional(
        async () =>
          (await repos.businessProfiles.findByOrganization(organizationId)) ??
          emptyProfile(organizationId),
        undefined,
        'Could not read the business profile for the AI',
      ),
      // What Google says about the account beyond figures, from the last sync's copy.
      hasGoogle
        ? optional<PromptContext['signals']>(
            () => repos.accountSignals.list(organizationId),
            null,
            'Could not read the Google Ads account checks for the AI',
          )
        : null,
      // AdNest's own audit of the account: the same findings the Overview shows.
      loadAudit && hasGoogle
        ? optional<AccountAudit | null>(
            () => loadAudit(organizationId),
            null,
            'Could not work out the account audit for the AI',
          )
        : null,
      // Leads, sales and the like that other tools sent in through Zapier: counts only.
      loadOtherEvents
        ? optional<ExternalEventSummary | null>(
            () => loadOtherEvents(organizationId),
            null,
            'Could not read the events from other tools for the AI',
          )
        : null,
      // Which campaigns may be picked for deletion: AdNest's own rule and the owner's
      // setting, worked out by code. If it cannot be worked out, none may.
      optional(
        async () =>
          (await removalStandings(repos, organizationId, campaigns, today.getTime())).standings,
        undefined,
        'Could not judge which campaigns waste money for the AI',
      ),
      // Decision memory: performance measured after the decided changes.
      optional(
        () =>
          repos.decisionOutcomes.listByRequests(
            organizationId,
            decidedPage.data.map((request) => request.id),
          ),
        [],
        'Could not read decision outcomes for the AI',
      ),
    ]);

    // Without daily figures (none synced yet) the model gets month totals only.
    let periods: PeriodComparison | null = null;
    // The same days one by one (account totals), so the AI can say how a single day went.
    let days: PerformanceBucket[] = [];
    if (daily) {
      periods = daily.length > 0 ? comparePeriods(daily, isoToday) : null;
      const googleIds = new Set(
        campaigns.filter((c) => c.source === 'google_ads').map((c) => c.id),
      );
      days = groupPerformance(
        daily.filter((row) => googleIds.has(row.campaign_id) && row.date <= isoToday),
        isoToday,
        'day',
      ).buckets;
    }

    // What is still unknown about the business needs the store figures, so it comes after.
    const profile: PromptContext['profile'] = savedProfile
      ? { profile: savedProfile, missing: missingAnswers(savedProfile, storeFigures(business)) }
      : null;

    const context = {
      campaigns,
      keywords,
      // The leftover daily cap and monthly budget are not used (owner's decision, 2026-11-28).
      budget: null,
      // The ones the request names, advertised ones, best sellers, ones running out, then by title.
      products: selectProductsForAi({ products: allProducts, request: null, business }),
      productTotal: allProducts.length,
      pending: pendingPage.data,
      decided: decidedPage.data,
      outcomes,
      periods,
      removal,
      days,
      business,
      profile,
      signals,
      audit,
      otherEvents,
      today,
    };
    const system = SUGGESTION_SYSTEM_PROMPT;
    const user = buildSuggestionRequest(context);
    /** Trusts the answer only once our own schema accepts it; otherwise says why not. */
    const read = (output: unknown): Answer | string => {
      const parsed = modelSuggestionsSchema.safeParse(output);
      return parsed.success
        ? { text: parsed.data.summary, proposals: parsed.data.proposals }
        : shapeProblem(parsed.error);
    };

    // Chosen now, so the proposals this call makes can name the run that made them.
    const runId = randomUUID();
    const base = {
      id: runId,
      organization_id: organizationId,
      requested_by: actor.id,
      purpose: REVIEW_PURPOSE,
    };
    const nothing = { proposals_created: 0, proposals_skipped: 0, summary: null, skipped: [] };
    let result;
    // How long the model took, kept with the run for the admin's usage page.
    const started = Date.now();
    const timed = () => ({ duration_ms: Date.now() - started });
    // Most requests run on the routine model; strategy questions and large accounts on the
    // complex one. Decided by code (ai/taskRouting.ts), never by a model.
    const task = suggestionTask(campaigns.length);
    // What the model was given, kept with the run when context recording is on.
    const prompt = (output: unknown) => ({ system, user, output });
    try {
      result = await ai.generate<unknown>({
        task,
        system,
        user,
        schema: modelSuggestionsSchema,
      });
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      logger.warn({ failure: error.failure }, `AI suggestions failed: ${error.message}`);
      await record({
        ...base,
        task_type: task,
        ...nothing,
        ...timed(),
        model: modelFor(ai, task),
        status: 'failed',
        input_tokens: 0,
        output_tokens: 0,
        error: error.failure,
        context: prompt(null),
      });
      const message = failureMessage(error.failure, error.message);
      throw error.failure === 'rate_limited' ? rateLimited(message) : conflict(message);
    }

    // Taken now: what follows (rejections, saving proposals) is AdNest's time, not the model's.
    const modelTime = timed();
    const answer = read(result.output);
    if (typeof answer === 'string') {
      logger.warn(`AI suggestions failed: ${answer}`);
      await record({
        ...base,
        task_type: task,
        ...nothing,
        ...modelTime,
        model: result.model,
        status: 'failed',
        ...result.usage,
        error: 'invalid_output',
        context: prompt(result.output),
      });
      throw conflict(failureMessage('invalid_output', answer));
    }

    // Campaigns AdNest created that may not be switched on yet. If this cannot be read, the
    // approval refuses such a resume anyway.
    let launchBlocked = new Map<string, string>();
    try {
      launchBlocked = await launchBlockers(repos, organizationId, campaigns, today.getTime());
    } catch (error) {
      logger.warn({ err: error }, 'Could not check which campaigns may be switched on');
    }

    const recentClicks = recentClicksFrom(periods);
    // Ads are rewritten only through the ad writer, never from a review's own lines.
    const rewriteSkipped: SkippedProposal[] = answer.proposals
      .filter((proposal) => proposal.action === 'rewrite_ad')
      .map(() => ({ campaign_name: null, why: 'ads are not rewritten from a review' }));
    const reviewed = reviewProposals(
      answer.proposals.filter((proposal) => proposal.action !== 'rewrite_ad'),
      {
        launchBlocked,
        campaigns,
        pending: pendingPage.data,
        keywords,
        now: today.getTime(),
        recentClicks,
        removal,
      },
    );
    const accepted = reviewed.accepted;
    const skipped = [...rewriteSkipped, ...reviewed.skipped];

    // High-risk suggestions (by AdNest's rules) get one second look, all in one call. Low and
    // medium ones cost no extra call. The review only labels: every suggestion still waits
    // for an owner, and one the review could not clear is never applied by Autopilot.
    const trackingStatus = signals
      ? conversionTracking(signals.conversionActions, isoToday).status
      : null;
    const toReview: ReviewItem[] = accepted.flatMap((proposal) => {
      const risk = proposalRisk(proposal, { recentClicks, trackingStatus });
      return risk.level === 'HIGH' ? [{ proposal, risk }] : [];
    });
    const reviews = new Map<AcceptedProposal, ApprovalAiReview>();
    if (toReview.length > 0) {
      const { reviews: found, run: reviewRun } = await reviewWithModel(ai, toReview, {
        profile: profile?.profile ?? null,
        trackingStatus,
        figures: new Map((periods?.campaigns ?? []).map((entry) => [entry.campaign_id, entry])),
      });
      toReview.forEach((item, index) => reviews.set(item.proposal, found[index]!));
      if (reviewRun) {
        if (reviewRun.error) {
          logger.warn({ failure: reviewRun.error }, 'The second AI check could not run');
        }
        await record({
          organization_id: organizationId,
          requested_by: actor.id,
          purpose: PROPOSAL_REVIEW_PURPOSE,
          task_type: 'HIGH_RISK_REVIEW',
          model: reviewRun.model,
          status: reviewRun.status,
          ...reviewRun.usage,
          duration_ms: reviewRun.duration_ms,
          proposals_created: 0,
          proposals_skipped: 0,
          summary: null,
          skipped: [],
          error: reviewRun.error,
          context: reviewRun.context,
        });
      }
    }

    let created: ApprovalRequest[] = [];
    for (const proposal of accepted) {
      const aiReview = reviews.get(proposal);
      // One proposal that cannot be saved (for example a kind the database does not accept
      // yet, before its migration is applied) must not lose the answer and the others.
      try {
        created.push(
          await repos.approvals.create({
            organization_id: organizationId,
            campaign_id: proposal.campaign.id,
            campaign_name: proposal.campaign.name,
            kind: proposal.kind,
            proposed: proposal.proposed,
            previous: {
              daily_budget_micros: proposal.campaign.daily_budget_micros,
              status: proposal.campaign.status,
              currency: proposal.campaign.currency,
              ...proposal.previousKeyword,
            },
            note: null,
            source: 'ai',
            reason: proposal.reason,
            evidence: proposal.evidence,
            ...(aiReview ? { ai_review: aiReview } : {}),
            requested_by: null,
            ai_run_id: runId,
          }),
        );
      } catch (error) {
        logger.error({ err: error, kind: proposal.kind }, 'Could not save an AI proposal');
        skipped.push({ campaign_name: proposal.campaign.name, why: 'it could not be saved' });
      }
    }

    // Waited for, then read again: the reply must not say a change waits when Autopilot has
    // just applied it.
    if (created.length > 0 && onProposed) {
      try {
        await onProposed(organizationId);
        created = await Promise.all(
          created.map(async (item) => (await repos.approvals.findById(item.id)) ?? item),
        );
      } catch (error) {
        logger.warn({ err: error }, 'Could not read what Autopilot did with the AI proposals');
      }
    }

    const text = answer.text.trim().slice(0, MAX_SUMMARY_LENGTH);
    await record({
      ...base,
      task_type: task,
      ...modelTime,
      model: result.model,
      status: 'succeeded',
      ...result.usage,
      proposals_created: created.length,
      proposals_skipped: skipped.length,
      // Kept so the last review can be shown again later.
      summary: text,
      skipped,
      error: null,
      context: prompt(result.output),
    });
    await repos.auditLog.insert({
      organization_id: organizationId,
      actor_id: actor.id,
      action: 'ai.suggestions_requested',
      target_type: 'organization',
      target_id: organizationId,
      metadata: {
        model: result.model,
        task,
        ...(toReview.length > 0
          ? {
              reviewed: toReview.length,
              review_needs_person: [...reviews.values()].filter((r) => r.requires_human_review)
                .length,
            }
          : {}),
        created: created.length,
        skipped: skipped.length,
      },
    });

    return { text, created, skipped };
  }

  return {
    /**
     * Whether AI suggestions can be asked for here, and which model answers. Any member may
     * read it.
     */
    async status(user: AuthUser): Promise<AiSuggestionStatus> {
      requireOrganizationId(user);
      return {
        enabled: ai !== null,
        provider: ai?.provider ?? null,
        local: ai?.local ?? false,
        model: ai?.model ?? null,
      };
    },

    /** "Run AdNest analysis": the AI reviews every campaign. Owners only. */
    async suggest(actor: AuthUser): Promise<AiSuggestionsResponse> {
      const { text, created, skipped } = await run(actor);
      return { summary: text, created, skipped };
    },
  };
}

export type AiSuggestionService = ReturnType<typeof createAiSuggestionService>;

/**
 * Each campaign's clicks over the 14 complete days the comparison covers (the last 7 and
 * the 7 before), for the minimum-data rule. No figures: every campaign counts as none.
 */
function recentClicksFrom(periods: PeriodComparison | null): Map<string, number> {
  return new Map(
    (periods?.campaigns ?? []).map((entry) => [
      entry.campaign_id,
      entry.current.clicks + entry.previous.clicks,
    ]),
  );
}
