import type { Logger } from 'pino';
import type {
  AiAnswerResponse,
  AiConversation,
  AiSkippedSuggestion,
  AiSuggestionStatus,
  AiSuggestionsResponse,
  ApprovalRequest,
} from '@adnest/shared';
import type { KeywordContext } from '../ai/keywords';
import {
  asksToReject,
  outcomeText,
  rejectionText,
  type LeftOut,
  type NumberedRequest,
} from '../ai/outcome';
import { reviewProposals } from '../ai/suggestionPolicy';
import {
  REQUEST_SYSTEM_PROMPT,
  SUGGESTION_SYSTEM_PROMPT,
  buildOwnerRequest,
  buildSuggestionRequest,
  modelAnswerSchema,
  modelSuggestionsSchema,
  type ModelProposal,
} from '../ai/suggestionPrompt';
import { AiError, type AiClient, type AiFailure } from '../lib/ai';
import { conflict, rateLimited } from '../lib/errors';
import { requireOrgOwner, requireOrganizationId } from '../lib/orgScope';
import type { NewAiRun, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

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
};

/** The most rows read per list; also the API's own page limit. */
const PAGE = { limit: 100, offset: 0 };
const REVIEW = 'suggest_changes';
const OWNER_REQUEST = 'owner_request';
const MAX_SUMMARY_LENGTH = 2000;
/** How many past typed requests the Approvals page shows. */
const MAX_EXCHANGES = 10;

const FAILURE_MESSAGES: Record<AiFailure, string> = {
  not_authorized: 'The AI service rejected this server’s key. Nothing was changed.',
  rate_limited: 'The AI service is busy. Try again in a minute.',
  refused: 'The AI declined to review this account. Nothing was changed.',
  cut_off: 'The AI’s answer was cut off. Nothing was changed; try again.',
  invalid_output: 'The AI’s answer could not be read. Nothing was changed; try again.',
  // Says nothing about which model or where it runs: the reason is in the API's log.
  unavailable: 'The AI could not be reached. Nothing was changed. Try again in a little while.',
};

/** A model's answer once our own schema has accepted it. */
type Answer = {
  text: string;
  proposals: ModelProposal[];
  leftOut?: LeftOut[];
  /** Numbers of waiting requests the model says the owner asked to reject. */
  reject?: number[];
};

type Outcome = {
  text: string;
  created: ApprovalRequest[];
  skipped: AiSkippedSuggestion[];
  rejected: ApprovalRequest[];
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
    'campaigns' | 'budgets' | 'products' | 'approvals' | 'auditLog' | 'aiRuns'
  >,
  { ai, logger, now = () => new Date(), keywords: loadKeywords, rejectApproval }: AiSuggestionDeps,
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

    const [campaignPage, budget, productPage, pendingPage, decidedPage] = await Promise.all([
      repos.campaigns.listByOrganization(organizationId, PAGE),
      repos.budgets.findByOrganization(organizationId),
      repos.products.listByOrganization(organizationId, PAGE),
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

    // Only a typed request can name waiting changes by number; a review never rejects.
    const waiting = request === null ? undefined : numberWaiting(pendingPage.data, listed);

    const context = {
      campaigns,
      keywords,
      waiting,
      budget,
      products: productPage.data,
      productTotal: productPage.total,
      pending: pendingPage.data,
      decided: decidedPage.data,
      today: now(),
    };
    /** `read` trusts the answer only once our own schema accepts it. */
    const mode =
      request === null
        ? {
            system: SUGGESTION_SYSTEM_PROMPT,
            user: buildSuggestionRequest(context),
            schema: modelSuggestionsSchema,
            read(output: unknown): Answer | null {
              const parsed = modelSuggestionsSchema.safeParse(output);
              return parsed.success
                ? { text: parsed.data.summary, proposals: parsed.data.proposals }
                : null;
            },
          }
        : {
            system: REQUEST_SYSTEM_PROMPT,
            user: buildOwnerRequest(context, request),
            schema: modelAnswerSchema,
            read(output: unknown): Answer | null {
              const parsed = modelAnswerSchema.safeParse(output);
              return parsed.success
                ? {
                    text: parsed.data.answer,
                    proposals: parsed.data.proposals,
                    leftOut: parsed.data.left_out,
                    reject: parsed.data.reject,
                  }
                : null;
            },
          };

    const base = {
      organization_id: organizationId,
      requested_by: actor.id,
      purpose: request === null ? REVIEW : OWNER_REQUEST,
      // The owner's own words, kept so the page can show the conversation again.
      ...(request === null ? {} : { request }),
    };
    const nothing = { proposals_created: 0, proposals_skipped: 0, summary: null, skipped: [] };
    let result;
    try {
      result = await ai.generate<unknown>({
        system: mode.system,
        user: mode.user,
        schema: mode.schema,
      });
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      logger.warn({ failure: error.failure }, `AI suggestions failed: ${error.message}`);
      await record({
        ...base,
        ...nothing,
        model: ai.model,
        status: 'failed',
        input_tokens: 0,
        output_tokens: 0,
        error: error.failure,
      });
      const message = FAILURE_MESSAGES[error.failure];
      throw error.failure === 'rate_limited' ? rateLimited(message) : conflict(message);
    }

    const answer = mode.read(result.output);
    if (!answer) {
      logger.warn('AI suggestions failed: the answer did not match the expected shape');
      await record({
        ...base,
        ...nothing,
        model: result.model,
        status: 'failed',
        ...result.usage,
        error: 'invalid_output',
      });
      throw conflict(FAILURE_MESSAGES.invalid_output);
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

    // A typed request passes exactly the same checks as a review: asking does not widen them.
    const { accepted, skipped } = reviewProposals(answer.proposals, {
      campaigns,
      budget,
      pending: stillPending,
      keywords,
    });

    const created: ApprovalRequest[] = [];
    for (const proposal of accepted) {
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
            requested_by: null,
          }),
        );
      } catch (error) {
        logger.error({ err: error, kind: proposal.kind }, 'Could not save an AI proposal');
        skipped.push({ campaign_name: proposal.campaign.name, why: 'it could not be saved' });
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
    const text = (
      decisions || proposals
        ? [decisions, proposals].filter(Boolean).join('\n')
        : answer.text.trim()
    ).slice(0, MAX_SUMMARY_LENGTH);
    await record({
      ...base,
      model: result.model,
      status: 'succeeded',
      ...result.usage,
      proposals_created: created.length,
      proposals_skipped: skipped.length,
      // Kept so the page can show the last review, or the conversation, again later.
      summary: text,
      skipped,
      error: null,
    });
    await repos.auditLog.insert({
      organization_id: organizationId,
      actor_id: actor.id,
      action: request === null ? 'ai.suggestions_requested' : 'ai.request_sent',
      target_type: 'organization',
      target_id: organizationId,
      metadata: {
        model: result.model,
        created: created.length,
        skipped: skipped.length,
        ...(rejected.length > 0 ? { rejected: rejected.length } : {}),
      },
    });

    return { text, created, skipped, rejected: rejected.map((item) => item.request) };
  }

  return {
    /**
     * Whether AI suggestions can be asked for here, which model answers, and what the
     * organization's last review said. Any member may read it.
     */
    async status(user: AuthUser): Promise<AiSuggestionStatus> {
      const organizationId = requireOrganizationId(user);
      const last = await repos.aiRuns.findLatestReview(organizationId, REVIEW);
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
      const { text, created, skipped, rejected } = await run(actor, message, listed);
      return { answer: text, created, skipped, rejected };
    },

    /** The organization's most recent typed requests and their answers, newest first. */
    async conversation(user: AuthUser): Promise<AiConversation> {
      const organizationId = requireOrgOwner(user);
      return {
        data: await repos.aiRuns.listRequests(organizationId, OWNER_REQUEST, MAX_EXCHANGES),
      };
    },
  };
}

export type AiSuggestionService = ReturnType<typeof createAiSuggestionService>;
