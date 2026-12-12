import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type {
  AccountAudit,
  AiAnswerResponse,
  AiChatClearedResponse,
  AiChatSavedResponse,
  AiConversation,
  AiSavedChatsDeletedResponse,
  AiSkippedSuggestion,
  AiSuggestionStatus,
  AiSuggestionsResponse,
  ApprovalAiReview,
  ApprovalRequest,
  BusinessSummary,
  ExternalEventSummary,
  PerformanceBucket,
} from '@adnest/shared';
import { AI_SAVED_CHATS_REMEMBERED, mentionsCreatingAds } from '@adnest/shared';
import type { KeywordContext } from '../ai/keywords';
import { groupPerformance } from '../metrics/performance';
import { comparePeriods, comparisonStart, type PeriodComparison } from '../metrics/periods';
import {
  asksToReject,
  outcomeText,
  rejectionText,
  type LeftOut,
  type NumberedRequest,
} from '../ai/outcome';
import { proposalRisk, reviewWithModel, type ReviewItem } from '../ai/proposalReview';
import { reviewProposals, type AcceptedProposal } from '../ai/suggestionPolicy';
import { suggestionTask } from '../ai/taskRouting';
import { selectProductsForAi } from '../ai/productSelection';
import { conversionTracking } from '../metrics/accountSignals';
import { launchBlockers } from './launchReadiness';
import { removalStandings } from './campaignRemoval';
import {
  REQUEST_SYSTEM_PROMPT,
  SUGGESTION_SYSTEM_PROMPT,
  buildOwnerRequest,
  buildSuggestionRequest,
  modelAnswerSchema,
  modelSuggestionsSchema,
  type ModelProposal,
  type PromptContext,
} from '../ai/suggestionPrompt';
import { AiError, modelFor, type AiClient, type AiFailure } from '../lib/ai';
import { conflict, rateLimited } from '../lib/errors';
import { requireOrgOwner, requireOrganizationId } from '../lib/orgScope';
import type { AiSavedChat, NewAiRun, Repositories } from '../repositories/types';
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
   * Rejects one waiting request as the owner who asked, through the same path as the Reject
   * button (owners only, recorded in the activity log). Absent: the chat cannot reject.
   */
  rejectApproval?: (actor: AuthUser, approvalId: string) => Promise<ApprovalRequest>;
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
export const REVIEW_PURPOSE = 'suggest_changes';
export const OWNER_REQUEST_PURPOSE = 'owner_request';
/** A second model's look at high-risk suggestions (ai/proposalReview.ts); not metered. */
export const PROPOSAL_REVIEW_PURPOSE = 'proposal_review';
const REVIEW = REVIEW_PURPOSE;
const OWNER_REQUEST = OWNER_REQUEST_PURPOSE;
const MAX_SUMMARY_LENGTH = 2000;
/** How many past typed requests the chat shows. */
const MAX_EXCHANGES = 10;
/** The runs the chat is made of: typed requests and reviews of every campaign. */
const CHAT_PURPOSES = [OWNER_REQUEST_PURPOSE, REVIEW_PURPOSE] as const;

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

/** The reply when the model answered a typed request with no words and no proposals. */
const NO_ANSWER =
  'The AI gave no answer to that, and nothing was changed. Try saying it another way, naming the campaign, for example “resume Summer sale”.';

/** Where a model's answer departs from the shape asked for, as one line. */
function shapeProblem(error: z.ZodError): string {
  const [issue] = error.issues;
  const where = issue?.path.join('.') ?? '';
  return `the answer was not in the expected shape${issue ? ` (${where ? `${where}: ` : ''}${issue.message})` : ''}`;
}

/** What the chat says when it hands a request to the campaign planner; written by code. */
const HANDOFF_ANSWER =
  'AdNest can build that as a new campaign, with its ad groups, keywords and ads. Building the plan now.';

/** Said instead of the model's "building it" when code did not hand the request over. */
const HOW_TO_ASK_FOR_A_CAMPAIGN =
  'AdNest can build a new Google Ads campaign for you, with its ad groups, keywords and ads. Type "Create a campaign for …" with what it should advertise, and it is built and sent for your approval.';

/** A model's answer once our own schema has accepted it. */
type Answer = {
  text: string;
  proposals: ModelProposal[];
  leftOut?: LeftOut[];
  /** Numbers of waiting requests the model says the owner asked to reject. */
  reject?: number[];
  /** The model says the owner asked for a new campaign, ad group or ads. */
  asksForNewCampaign?: boolean;
};

type Outcome = {
  text: string;
  created: ApprovalRequest[];
  skipped: AiSkippedSuggestion[];
  rejected: ApprovalRequest[];
  /** Set when the request should go to the campaign planner instead (see `run`). */
  handoff: 'campaign_plan' | null;
};

/**
 * The waiting requests with the numbers the owner sees. Their page sends the ids in the
 * order it lists them, and a request keeps that position as its number even when others
 * have been decided since. Requests the page did not list come after, and ids that are
 * not waiting (or not this organization's) are ignored: only `pending` is ever numbered.
 */
function numberWaiting(
  pending: ApprovalRequest[],
  listed: string[] | undefined,
): NumberedRequest[] {
  if (!listed || listed.length === 0) {
    return pending.map((request, index) => ({ number: index + 1, request }));
  }
  const byId = new Map(pending.map((request) => [request.id, request]));
  const numbered: NumberedRequest[] = [];
  const seen = new Set<string>();
  listed.forEach((id, index) => {
    const request = byId.get(id);
    if (request && !seen.has(id)) {
      seen.add(id);
      numbered.push({ number: index + 1, request });
    }
  });
  let next = listed.length;
  for (const request of pending) {
    if (!seen.has(request.id)) numbered.push({ number: (next += 1), request });
  }
  return numbered;
}

export function createAiSuggestionService(
  repos: Pick<
    Repositories,
    | 'campaigns'
    | 'products'
    | 'approvals'
    | 'auditLog'
    | 'aiRuns'
    | 'aiChat'
    | 'metricsDaily'
    | 'businessProfiles'
    | 'accountSignals'
    | 'campaignPlans'
    | 'autopilotRemoval'
  >,
  {
    ai,
    logger,
    now = () => new Date(),
    keywords: loadKeywords,
    rejectApproval,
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
   * One call to the model for the caller's organization: a full review when `request` is
   * null, otherwise an answer to what the owner typed. Owners only. Either way the model
   * only proposes; what passes `reviewProposals` joins the approval queue and nothing is
   * applied.
   */
  async function run(actor: AuthUser, request: string | null, listed?: string[]): Promise<Outcome> {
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

    // Keywords come straight from Google, so a keyword change is judged on what is true
    // now. Sample campaigns have none.
    const keywords =
      loadKeywords && campaigns.some((campaign) => campaign.source === 'google_ads')
        ? await loadKeywords(organizationId)
        : null;

    // The last seven complete days against the seven before, from the figures the
    // background sync stored: read from AdNest, never from Google, so this is quick.
    // Without them (none synced yet) the model gets month totals only.
    const today = now();
    const isoToday = today.toISOString().slice(0, 10);
    let periods: PeriodComparison | null = null;
    // The same days one by one (account totals), so the AI can say how a single day went.
    let days: PerformanceBucket[] = [];
    if (campaigns.some((campaign) => campaign.source === 'google_ads')) {
      try {
        const daily = await repos.metricsDaily.listSince(organizationId, comparisonStart(isoToday));
        periods = daily.length > 0 ? comparePeriods(daily, isoToday) : null;
        const googleIds = new Set(
          campaigns.filter((c) => c.source === 'google_ads').map((c) => c.id),
        );
        days = groupPerformance(
          daily.filter((row) => googleIds.has(row.campaign_id) && row.date <= isoToday),
          isoToday,
          'day',
        ).buckets;
      } catch (error) {
        logger.warn({ err: error }, 'Could not read the daily figures for the AI');
      }
    }

    // The business side: computed by code from AdNest's copies, never by the model.
    let business: BusinessSummary | null = null;
    if (loadBusiness) {
      try {
        business = await loadBusiness(organizationId);
      } catch (error) {
        logger.warn({ err: error }, 'Could not work out the business figures for the AI');
      }
    }

    // What the owner told AdNest about the business, and what is still unknown.
    let profile: PromptContext['profile'] = null;
    try {
      const saved =
        (await repos.businessProfiles.findByOrganization(organizationId)) ??
        emptyProfile(organizationId);
      profile = { profile: saved, missing: missingAnswers(saved, storeFigures(business)) };
    } catch (error) {
      logger.warn({ err: error }, 'Could not read the business profile for the AI');
    }

    // What Google says about the account beyond figures, from the last sync's copy.
    let signals: PromptContext['signals'] = null;
    if (campaigns.some((campaign) => campaign.source === 'google_ads')) {
      try {
        signals = await repos.accountSignals.list(organizationId);
      } catch (error) {
        logger.warn({ err: error }, 'Could not read the Google Ads account checks for the AI');
      }
    }

    // AdNest's own audit of the account: the same findings the Overview shows.
    let audit: AccountAudit | null = null;
    if (loadAudit && campaigns.some((campaign) => campaign.source === 'google_ads')) {
      try {
        audit = await loadAudit(organizationId);
      } catch (error) {
        logger.warn({ err: error }, 'Could not work out the account audit for the AI');
      }
    }

    // Leads, sales and the like that other tools sent in through Zapier: counts only.
    let otherEvents: ExternalEventSummary | null = null;
    if (loadOtherEvents) {
      try {
        otherEvents = await loadOtherEvents(organizationId);
      } catch (error) {
        logger.warn({ err: error }, 'Could not read the events from other tools for the AI');
      }
    }

    // Which campaigns may be picked for deletion: AdNest's own rule and the owner's setting,
    // worked out by code. If it cannot be worked out, none may.
    let removal: Awaited<ReturnType<typeof removalStandings>>['standings'] | undefined;
    try {
      removal = (await removalStandings(repos, organizationId, campaigns, today.getTime()))
        .standings;
    } catch (error) {
      logger.warn({ err: error }, 'Could not judge which campaigns waste money for the AI');
    }

    // Conversations the owners saved, so the AI remembers them. Without them it still answers.
    let savedChats: AiSavedChat[] = [];
    try {
      savedChats = await repos.aiChat.listSaved(organizationId, AI_SAVED_CHATS_REMEMBERED);
    } catch (error) {
      logger.warn({ err: error }, 'Could not read the saved chats for the AI');
    }

    // Only a typed request can name waiting changes by number; a review never rejects.
    const waiting = request === null ? undefined : numberWaiting(pendingPage.data, listed);

    const context = {
      campaigns,
      keywords,
      waiting,
      // The leftover daily cap and monthly budget are not used (owner's decision, 2026-11-28).
      budget: null,
      // The ones the request names, advertised ones, best sellers, ones running out, then by title.
      products: selectProductsForAi({ products: allProducts, request, business }),
      productTotal: allProducts.length,
      pending: pendingPage.data,
      decided: decidedPage.data,
      periods,
      removal,
      days,
      business,
      profile,
      signals,
      audit,
      otherEvents,
      savedChats,
      today,
    };
    /** `read` trusts the answer only once our own schema accepts it; otherwise it says why not. */
    const mode =
      request === null
        ? {
            system: SUGGESTION_SYSTEM_PROMPT,
            user: buildSuggestionRequest(context),
            schema: modelSuggestionsSchema,
            read(output: unknown): Answer | string {
              const parsed = modelSuggestionsSchema.safeParse(output);
              return parsed.success
                ? { text: parsed.data.summary, proposals: parsed.data.proposals }
                : shapeProblem(parsed.error);
            },
          }
        : {
            system: REQUEST_SYSTEM_PROMPT,
            user: buildOwnerRequest(context, request),
            schema: modelAnswerSchema,
            read(output: unknown): Answer | string {
              const parsed = modelAnswerSchema.safeParse(output);
              return parsed.success
                ? {
                    text: parsed.data.answer,
                    proposals: parsed.data.proposals,
                    leftOut: parsed.data.left_out,
                    reject: parsed.data.reject,
                    asksForNewCampaign: parsed.data.asks_for_new_campaign,
                  }
                : shapeProblem(parsed.error);
            },
          };

    // Chosen now, so the proposals this call makes can name the run that made them.
    const runId = randomUUID();
    const base = {
      id: runId,
      organization_id: organizationId,
      requested_by: actor.id,
      purpose: request === null ? REVIEW : OWNER_REQUEST,
      // The owner's own words, kept so the page can show the conversation again.
      ...(request === null ? {} : { request }),
    };
    const nothing = { proposals_created: 0, proposals_skipped: 0, summary: null, skipped: [] };
    let result;
    // How long the model took, kept with the run for the admin's usage page.
    const started = Date.now();
    const timed = () => ({ duration_ms: Date.now() - started });
    // Most requests run on the routine model; strategy questions and large accounts on the
    // complex one. Decided by code (ai/taskRouting.ts), never by a model.
    const task = suggestionTask(request, campaigns.length);
    // What the model was given, kept with the run when context recording is on.
    const prompt = (output: unknown) => ({ system: mode.system, user: mode.user, output });
    try {
      result = await ai.generate<unknown>({
        task,
        system: mode.system,
        user: mode.user,
        schema: mode.schema,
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
    const answer = mode.read(result.output);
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

    // Rejections first, so "reject number 2 and propose 5% instead" is judged against a
    // queue that no longer holds number 2. The model only names numbers: whether to act,
    // and on what, is decided here.
    const rejected: NumberedRequest[] = [];
    const notRejected: string[] = [];
    const wanted = [...new Set((answer.reject ?? []).filter(Number.isInteger))];
    if (request !== null && waiting && wanted.length > 0) {
      if (!asksToReject(request)) {
        // The model wanted to reject, but the owner's own words did not ask for it.
        // Said in our words, so the model's own sentence cannot claim a rejection.
        logger.warn('AI named waiting changes to reject although the request did not ask to');
        notRejected.push(
          'nothing was rejected, because your message did not ask for that. To reject, say so, for example “reject 2”',
        );
      } else if (!rejectApproval) {
        notRejected.push('waiting changes cannot be rejected from the chat on this server');
      } else {
        for (const number of wanted) {
          const found = waiting.find((item) => item.number === number);
          if (!found) {
            notRejected.push(`number ${number} is not in the waiting list`);
            continue;
          }
          try {
            await rejectApproval(actor, found.request.id);
            rejected.push(found);
          } catch (error) {
            // Decided by someone else in the meantime, most likely.
            logger.warn({ err: error }, 'Could not reject a waiting change from the chat');
            notRejected.push(`number ${number} could not be rejected; it may already be decided`);
          }
        }
      }
    }
    const rejectedIds = new Set(rejected.map((item) => item.request.id));
    const stillPending = pendingPage.data.filter((item) => !rejectedIds.has(item.id));

    // Campaigns AdNest created that may not be switched on yet. If this cannot be read, the
    // approval refuses such a resume anyway.
    let launchBlocked = new Map<string, string>();
    try {
      launchBlocked = await launchBlockers(repos, organizationId, campaigns, today.getTime());
    } catch (error) {
      logger.warn({ err: error }, 'Could not check which campaigns may be switched on');
    }

    const recentClicks = recentClicksFrom(periods);
    // A typed request passes exactly the same checks as a review: asking does not widen them.
    const { accepted, skipped } = reviewProposals(answer.proposals, {
      launchBlocked,
      campaigns,
      pending: stillPending,
      keywords,
      now: today.getTime(),
      recentClicks,
      removal,
    });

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
            // What the owner typed, when this came from a typed request.
            note: request,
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

    // An owner who asked for changes is told what really happened, in words written here:
    // a model that was asked to change something tends to answer "done" even when the change
    // was refused or only waits for approval. Its own sentence is kept for a question, and
    // for a review, where it describes the account.
    // The same goes for rejections: what was rejected is listed from what really was.
    const decisions = rejectionText(rejected, notRejected);
    const proposals =
      request !== null && answer.proposals.length > 0
        ? outcomeText(created, skipped.length, answer.leftOut)
        : '';
    // A request for a new campaign, ad group or ads that the web's word patterns missed: the
    // web hands it to the campaign planner. Two keys: the model says the owner asked for one,
    // and the owner's own words are about advertising something. Never beside a change.
    const handoff =
      request !== null &&
      answer.asksForNewCampaign === true &&
      created.length === 0 &&
      rejected.length === 0 &&
      mentionsCreatingAds(request)
        ? ('campaign_plan' as const)
        : null;
    // The model said it is building a campaign, but the owner's words did not pass the check:
    // nothing is being built, so its sentence must not say so. The owner is told how to ask.
    const notHandedOff =
      request !== null && answer.asksForNewCampaign === true && handoff === null && !decisions;
    const text = (
      handoff
        ? HANDOFF_ANSWER
        : notHandedOff && created.length === 0
          ? HOW_TO_ASK_FOR_A_CAMPAIGN
          : decisions || proposals
            ? [decisions, proposals].filter(Boolean).join('\n')
            : // A typed request always gets a reply, even when the model sent no words at all.
              answer.text.trim() || (request === null ? '' : NO_ANSWER)
    ).slice(0, MAX_SUMMARY_LENGTH);
    await record({
      ...base,
      task_type: task,
      ...modelTime,
      model: result.model,
      status: 'succeeded',
      ...result.usage,
      proposals_created: created.length,
      proposals_skipped: skipped.length,
      // Kept so the page can show the last review, or the conversation, again later.
      summary: text,
      skipped,
      error: null,
      context: prompt(result.output),
    });
    await repos.auditLog.insert({
      organization_id: organizationId,
      actor_id: actor.id,
      action: request === null ? 'ai.suggestions_requested' : 'ai.request_sent',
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
        ...(rejected.length > 0 ? { rejected: rejected.length } : {}),
      },
    });

    return { text, created, skipped, rejected: rejected.map((item) => item.request), handoff };
  }

  /**
   * When the chat counts as cleared: now, or the newest run's own time when the database's
   * clock is ahead of this server's, so that run is never shown again.
   */
  function clearTime(newest: string | undefined): string {
    const at = now();
    if (newest && Date.parse(newest) > at.getTime()) return newest;
    return at.toISOString();
  }

  return {
    /**
     * Whether AI suggestions can be asked for here, which model answers, and what the
     * organization's last review said. Any member may read it.
     */
    async status(user: AuthUser): Promise<AiSuggestionStatus> {
      const organizationId = requireOrganizationId(user);
      // A review from before the chat was last cleared is no longer shown.
      const cleared = await repos.aiChat.clearedAt(organizationId);
      const last = await repos.aiRuns.findLatestReview(organizationId, REVIEW, cleared);
      return {
        enabled: ai !== null,
        provider: ai?.provider ?? null,
        local: ai?.local ?? false,
        model: ai?.model ?? null,
        last_review: last,
      };
    },

    /** The "Get AI suggestions" button: the AI reviews every campaign. Owners only. */
    async suggest(actor: AuthUser): Promise<AiSuggestionsResponse> {
      const { text, created, skipped } = await run(actor, null);
      return { summary: text, created, skipped };
    },

    /** "Ask the AI": the owner typed a request or a question. Owners only. */
    async ask(actor: AuthUser, message: string, listed?: string[]): Promise<AiAnswerResponse> {
      const { text, created, skipped, rejected, handoff } = await run(actor, message, listed);
      return { answer: text, created, skipped, rejected, handoff };
    },

    /**
     * The organization's most recent typed requests and their answers since the chat was last
     * cleared, newest first, and how many saved chats the AI remembers.
     */
    async conversation(user: AuthUser): Promise<AiConversation> {
      const organizationId = requireOrgOwner(user);
      const cleared = await repos.aiChat.clearedAt(organizationId);
      const [data, savedChats] = await Promise.all([
        repos.aiRuns.listRequests(organizationId, OWNER_REQUEST, MAX_EXCHANGES, cleared),
        repos.aiChat.countSaved(organizationId),
      ]);
      return { data, cleared_at: cleared, saved_chats: savedChats };
    },

    /**
     * "Save context": copies what the chat shows (the newest MAX_EXCHANGES typed requests and
     * the latest review of every campaign, since the chat was last cleared) into a saved chat
     * the AI reads with later requests, then clears the chat for every owner, older runs
     * included. Owners only. The words are read from AdNest's own record of the runs, never
     * from what the page sends.
     */
    async saveChat(actor: AuthUser): Promise<AiChatSavedResponse> {
      const organizationId = requireOrgOwner(actor);
      const cleared = await repos.aiChat.clearedAt(organizationId);
      const [requests, reviews] = await Promise.all([
        repos.aiRuns.listChat(organizationId, [OWNER_REQUEST], cleared, MAX_EXCHANGES),
        repos.aiRuns.listChat(organizationId, [REVIEW], cleared, 1),
      ]);
      const newestFirst = [...requests, ...reviews].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
      );
      if (newestFirst.length === 0) {
        throw conflict('There is nothing in the chat to save yet. Ask AdNest AI something first.');
      }
      await repos.aiChat.saveChat({
        organization_id: organizationId,
        saved_by: actor.id,
        exchanges: [...newestFirst].reverse(),
      });
      const clearedAt = clearTime(newestFirst[0]?.created_at);
      await repos.aiChat.setClearedAt(organizationId, clearedAt, actor.id);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'ai.chat_saved',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { exchanges: newestFirst.length },
      });
      return {
        saved_exchanges: newestFirst.length,
        cleared_at: clearedAt,
        saved_chats: await repos.aiChat.countSaved(organizationId),
      };
    },

    /**
     * "Clear chat": the chat starts empty for every owner, and nothing is saved for the AI.
     * Owners only. AdNest's record of each run (ai_runs) is kept.
     */
    async clearChat(actor: AuthUser): Promise<AiChatClearedResponse> {
      const organizationId = requireOrgOwner(actor);
      const cleared = await repos.aiChat.clearedAt(organizationId);
      const [newest] = await repos.aiRuns.listChat(organizationId, CHAT_PURPOSES, cleared, 1);
      const clearedAt = clearTime(newest?.created_at);
      await repos.aiChat.setClearedAt(organizationId, clearedAt, actor.id);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'ai.chat_cleared',
        target_type: 'organization',
        target_id: organizationId,
        metadata: {},
      });
      return { cleared_at: clearedAt };
    },

    /** "Forget": deletes every saved chat, so the AI no longer remembers them. Owners only. */
    async forgetSavedChats(actor: AuthUser): Promise<AiSavedChatsDeletedResponse> {
      const organizationId = requireOrgOwner(actor);
      const deleted = await repos.aiChat.deleteSaved(organizationId);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'ai.saved_chats_deleted',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { deleted },
      });
      return { deleted };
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
