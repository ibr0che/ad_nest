import {
  SAMPLE_CAMPAIGN_SOURCE,
  type Campaign,
  type ApprovalListItem,
  type ApprovalListQuery,
  type ApprovalRequest,
  type CreateApprovalInput,
  type DecideApprovalInput,
  type AutopilotBudgetRecord,
  type AutopilotRecord,
} from '@adnest/shared';
import type { Logger } from 'pino';
import { AppError, conflict, notFound } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import { checkApproval, checkProposal, type CampaignChange } from '../policy/changePolicy';
import type { CampaignPatch, ChangeActionResult, Page, Repositories } from '../repositories/types';
import { APPROVAL_CAPABILITIES } from '../entitlements/plans';
import type { EntitlementService } from '../entitlements/service';
import type { AuthUser } from '../types/auth';
import { launchBlockers } from './launchReadiness';
import { SNAPSHOT_DAYS, decisionSnapshot, shiftDate } from '../metrics/decisionOutcome';

/**
 * What applying an approved change found. A pusher only returns once the change has been
 * read back from the ad platform and shows there; anything else throws, and the request
 * stays waiting. `already_applied`: the platform already had the proposed value (a retry
 * after an unanswered call, or someone made the same change there), so nothing was sent.
 */
export type PushOutcome = {
  already_applied: boolean;
  /** What was created, when the change creates something (an ad's resource name). */
  created?: string | null;
  /** What the platform had just before (ids, statuses, amounts; never a secret). */
  previous_state: Record<string, unknown> | null;
  /** The operations sent; null when nothing was sent. */
  request: unknown[] | null;
};

/**
 * How long an attempt may stay unfinished before the next one may take over. Pushes take
 * seconds; an attempt older than this was cut off (the process stopped).
 */
export const STALE_ATTEMPT_MS = 5 * 60_000;

/** Applies an approved campaign change where the campaign really lives (e.g. Google Ads). */
export type CampaignChangePusher = (
  campaign: Campaign,
  request: ApprovalRequest,
) => Promise<PushOutcome>;
/** Creates an approved ad where the campaign lives. */
export type AdChangePusher = (campaign: Campaign, request: ApprovalRequest) => Promise<PushOutcome>;
/** Creates an approved campaign in the organization's ad account. */
export type CampaignCreatePusher = (
  organizationId: string,
  request: ApprovalRequest,
) => Promise<PushOutcome>;
/** Applies an approved keyword change where the campaign lives. */
export type KeywordChangePusher = (
  campaign: Campaign,
  request: ApprovalRequest,
) => Promise<PushOutcome>;

export function createApprovalService(
  repos: Pick<
    Repositories,
    | 'approvals'
    | 'campaigns'
    | 'auditLog'
    | 'changeActions'
    | 'adDrafts'
    | 'campaignPlans'
    | 'accountSignals'
    | 'metricsDaily'
    | 'decisionOutcomes'
  >,
  /** One per campaign source. Sample campaigns have none: they exist only in AdNest. */
  pushers: Partial<Record<string, CampaignChangePusher>> = {},
  /** One per campaign source that has keywords. Keywords exist only in the ad platform. */
  keywordPushers: Partial<Record<string, KeywordChangePusher>> = {},
  {
    logger,
    now = Date.now,
    adPushers = {},
    createCampaign,
    entitlements,
  }: {
    logger?: Pick<Logger, 'error'>;
    now?: () => number;
    /** One per campaign source that can hold ads made in AdNest. */
    adPushers?: Partial<Record<string, AdChangePusher>>;
    /** Creates campaigns in Google Ads; absent on a server without Google Ads. */
    createCampaign?: CampaignCreatePusher;
    /**
     * The plan check. Approving needs the capabilities `APPROVAL_CAPABILITIES` names for the
     * kind of change; rejecting needs none.
     */
    entitlements?: Pick<EntitlementService, 'requireCapabilities'>;
  } = {},
) {
  /**
   * Applies an approved change in the ad platform as one recorded attempt (`change_actions`).
   * The attempt is written before anything is sent, and only one attempt per request can
   * run at a time, so two owners approving together (or a double click) cannot send it
   * twice. Its outcome is recorded either way; a failure throws on.
   */
  async function applyRecorded(
    /** The owner who approved it; null when Autopilot applied it. */
    actorId: string | null,
    request: ApprovalRequest,
    /** The campaign changed; null for a campaign being created. */
    campaign: Campaign | null,
    push: () => Promise<PushOutcome>,
  ): Promise<PushOutcome> {
    const started = now();
    let attemptId: string | null;
    try {
      attemptId = await repos.changeActions.begin(
        {
          organization_id: request.organization_id,
          approval_request_id: request.id,
          campaign_id: campaign?.id ?? null,
          kind: request.kind,
          provider: 'google_ads',
          executed_by: actorId,
          started_at: new Date(started).toISOString(),
        },
        new Date(started - STALE_ATTEMPT_MS).toISOString(),
      );
    } catch (error) {
      // Without the record there is no lock: refuse rather than risk sending it twice.
      logger?.error(
        { err: error, approval: request.id },
        'Could not record a change before applying it',
      );
      throw conflict(
        'AdNest could not record this change before applying it, so nothing was changed. Try again in a moment.',
      );
    }
    if (attemptId === null) {
      throw conflict('This change is being applied right now. Wait a moment and look again.');
    }
    const id = attemptId;

    const finish = async (result: Omit<ChangeActionResult, 'finished_at'>) => {
      try {
        await repos.changeActions.finish(id, {
          ...result,
          finished_at: new Date(now()).toISOString(),
        });
      } catch (error) {
        // The change itself is done or refused; the next attempt will find this one stale.
        logger?.error({ err: error, approval: request.id }, 'Could not record how a change ended');
      }
    };
    const failed = (error: string) =>
      finish({
        status: 'failed',
        already_applied: null,
        verified: false,
        previous_state: null,
        request: null,
        error: error.slice(0, 600),
      });

    // Someone may have decided the request between our first read and taking the lock.
    const current = await repos.approvals.findById(request.id);
    if (current?.status !== 'pending') {
      await failed('The request was decided by someone else first.');
      throw conflict(`This request has already been ${current?.status ?? 'removed'}`);
    }

    let outcome: PushOutcome;
    try {
      outcome = await push();
    } catch (error) {
      await failed(
        error instanceof AppError
          ? error.message
          : 'Something went wrong while applying the change. The details are in the server log.',
      );
      throw error;
    }
    await finish({
      status: 'succeeded',
      already_applied: outcome.already_applied,
      verified: true,
      previous_state: outcome.previous_state,
      request: outcome.request,
      error: null,
    });
    return outcome;
  }

  const service = {
    /** The caller's own organization's requests, newest first. */
    /** The organization's requests, each with its attempts to apply it (newest first). */
    async listApprovals(user: AuthUser, query: ApprovalListQuery): Promise<Page<ApprovalListItem>> {
      const organizationId = requireOrganizationId(user);
      const page = await repos.approvals.listByOrganization(organizationId, query);
      const ids = page.data.map((request) => request.id);
      const [attempts, outcomes] = await Promise.all([
        repos.changeActions.listByRequests(organizationId, ids),
        repos.decisionOutcomes.listByRequests(organizationId, ids),
      ]);
      return {
        total: page.total,
        data: page.data.map((request) => ({
          ...request,
          // What approving it needs; the web shows an upgrade note instead of Approve.
          required_capabilities: [...APPROVAL_CAPABILITIES[request.kind]],
          attempts: attempts
            .filter((attempt) => attempt.approval_request_id === request.id)
            .map(({ approval_request_id: _id, ...attempt }) => attempt),
          outcomes: outcomes.filter((outcome) => outcome.approval_request_id === request.id),
        })),
      };
    },

    /** Proposes a change to a campaign. Any member may propose; nothing changes until approved. */
    async createApproval(actor: AuthUser, input: CreateApprovalInput): Promise<ApprovalRequest> {
      const organizationId = requireOrganizationId(actor);
      const campaign = await repos.campaigns.findById(input.campaign_id);
      if (!campaign || campaign.organization_id !== organizationId) {
        throw notFound('Campaign not found');
      }
      if (campaign.status === 'removed') {
        throw conflict('This campaign has been removed and cannot be changed');
      }

      const change: CampaignChange =
        input.kind === 'campaign.set_daily_budget'
          ? { kind: input.kind, daily_budget_micros: input.daily_budget_micros }
          : input.kind === 'campaign.remove'
            ? { kind: input.kind }
            : { kind: input.kind, status: input.status };
      // The one policy every proposal passes, the AI's included.
      const pending = await repos.approvals.listByOrganization(organizationId, {
        state: 'pending',
        limit: 100,
        offset: 0,
      });
      const problem = checkProposal(campaign, change, { pending: pending.data, source: 'person' });
      if (problem) throw conflict(`This change cannot be proposed: ${problem}.`);
      if (change.kind === 'campaign.set_status' && change.status === 'enabled') {
        const launch = (await launchBlockers(repos, organizationId, [campaign], now())).get(
          campaign.id,
        );
        if (launch) throw conflict(`This campaign cannot be switched on yet: ${launch}.`);
      }
      const proposed: ApprovalRequest['proposed'] =
        change.kind === 'campaign.set_daily_budget'
          ? { daily_budget_micros: change.daily_budget_micros }
          : change.kind === 'campaign.remove'
            ? { remove: true }
            : { status: change.status };

      const request = await repos.approvals.create({
        organization_id: organizationId,
        campaign_id: campaign.id,
        campaign_name: campaign.name,
        kind: input.kind,
        proposed,
        previous: {
          daily_budget_micros: campaign.daily_budget_micros,
          status: campaign.status,
          currency: campaign.currency,
        },
        note: input.note ?? null,
        source: 'person',
        reason: null,
        evidence: null,
        requested_by: actor.id,
      });
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'approval.requested',
        target_type: 'approval',
        target_id: request.id,
        metadata: { kind: request.kind, campaign: campaign.name, proposed },
      });
      return request;
    },

    /**
     * Approves or rejects a pending request. Owners only. Approving applies the
     * change to the campaign; either way the decision is recorded.
     */
    async decideApproval(
      actor: AuthUser,
      approvalId: string,
      input: DecideApprovalInput,
    ): Promise<ApprovalRequest> {
      const organizationId = requireOrgOwner(actor);
      const request = await repos.approvals.findById(approvalId);
      if (!request || request.organization_id !== organizationId) {
        throw notFound('Approval request not found');
      }
      if (request.status !== 'pending') {
        throw conflict(`This request has already been ${request.status}`);
      }
      return decide(organizationId, request, {
        approving: input.decision === 'approve',
        note: input.note ?? null,
        actorId: actor.id,
        mode: 'person',
        autopilot: null,
        // Judged now, not when it was proposed: a change queued before a downgrade is not
        // applied after it.
        requireCapabilities: async () => {
          await entitlements?.requireCapabilities(actor, APPROVAL_CAPABILITIES[request.kind]);
        },
      });
    },

    /**
     * Autopilot applies a pending request itself (autopilot/service.ts decided it is within
     * the owner's limits). The same path as an owner's approval: the plan check, the change
     * policy, one recorded attempt, the live value, a dry run, the change and a read-back.
     * Recorded as decided by Autopilot, with what it checked; not audited (no person acted).
     */
    async approveAutomatically(
      organizationId: string,
      approvalId: string,
      record: AutopilotBudgetRecord,
      requireCapabilities: (request: ApprovalRequest) => Promise<void>,
    ): Promise<ApprovalRequest> {
      const request = await repos.approvals.findById(approvalId);
      if (!request || request.organization_id !== organizationId) {
        throw notFound('Approval request not found');
      }
      if (request.status !== 'pending') {
        throw conflict(`This request has already been ${request.status}`);
      }
      // Second guard after the Autopilot policy: removal is permanent, so only an owner approves it.
      if (request.kind === 'campaign.remove') {
        throw conflict('An owner must approve every campaign removal');
      }
      return decide(organizationId, request, {
        approving: true,
        note: `Applied by Autopilot: a ${Math.abs(record.change_pct)}% budget ${record.direction}, within your ${record.limit_pct}% limit.`,
        actorId: null,
        mode: 'autopilot',
        autopilot: record,
        requireCapabilities: () => requireCapabilities(request),
      });
    },
  };

  /** The decision itself, for an owner or for Autopilot. */
  async function decide(
    organizationId: string,
    request: ApprovalRequest,
    decider: {
      approving: boolean;
      note: string | null;
      actorId: string | null;
      mode: 'person' | 'autopilot';
      autopilot: AutopilotRecord | null;
      requireCapabilities: () => Promise<void>;
    },
  ): Promise<ApprovalRequest> {
    const approving = decider.approving;
    // A rejection waits while the change is being applied: it may already be made in the
    // ad platform.
    if (!approving) {
      let running = false;
      try {
        running = await repos.changeActions.hasRunning(
          request.id,
          new Date(now() - STALE_ATTEMPT_MS).toISOString(),
        );
      } catch (error) {
        // Rejecting sends nothing to the ad platform, so it is not blocked by a record
        // that cannot be read.
        logger?.error({ err: error, approval: request.id }, 'Could not check for a running change');
      }
      if (running) {
        throw conflict('This change is being applied right now. Wait a moment and look again.');
      }
    }
    // A keyword change touches nothing AdNest stores: the campaign's own record is only
    // patched for a campaign change. (A keyword's `status` is not the campaign's.)
    const isKeywordChange = request.kind.startsWith('keyword.');
    // Ads and ad groups go to the same pusher (googleAdsSyncService.pushAdCreate).
    const isAdChange = request.kind.startsWith('ad.') || request.kind.startsWith('ad_group.');
    const isCreate = request.kind === 'campaign.create';
    const patch: CampaignPatch = {};
    // Only a campaign change patches the campaign: an ad's or keyword's status is its own.
    if (!isKeywordChange && !isAdChange && !isCreate) {
      if (request.proposed.daily_budget_micros !== undefined) {
        patch.daily_budget_micros = request.proposed.daily_budget_micros;
      }
      if (request.proposed.status !== undefined) patch.status = request.proposed.status;
      // Deleted in Google Ads: AdNest's copy says so until the next sync drops it.
      if (request.kind === 'campaign.remove') patch.status = 'removed';
    }

    let outcome: PushOutcome | null = null;
    if (approving) {
      await decider.requireCapabilities();
      // The policy again, on what is about to be applied: a request written before a rule,
      // or altered since, is never applied.
      const problem = checkApproval(request);
      if (problem) {
        throw conflict(
          `This change is outside the rules (${problem}), so it can only be rejected.`,
        );
      }
      const campaign =
        !isCreate && request.campaign_id
          ? await repos.campaigns.findById(request.campaign_id)
          : null;
      // A campaign AdNest created is switched on only once tracking records, judged now.
      if (
        campaign &&
        request.kind === 'campaign.set_status' &&
        request.proposed.status === 'enabled'
      ) {
        const launch = (await launchBlockers(repos, organizationId, [campaign], now())).get(
          campaign.id,
        );
        if (launch) throw conflict(`This campaign cannot be switched on yet: ${launch}.`);
      }
      // A campaign that lives in an ad platform is changed there first, checked against
      // the values the proposal was made from and read back afterwards. If anything
      // fails, this throws and the request stays pending.
      if (isCreate) {
        // A new campaign: there is nothing in AdNest yet; the next sync copies it.
        if (!createCampaign) {
          throw conflict('Campaigns cannot be created from AdNest on this server');
        }
        outcome = await applyRecorded(decider.actorId, request, null, () =>
          createCampaign(organizationId, request),
        );
      } else if (!campaign || campaign.status === 'removed') {
        throw conflict('The campaign no longer exists, so this can only be rejected');
      } else if (isAdChange) {
        const pushAd = adPushers[campaign.source];
        if (!pushAd) throw conflict('Ads cannot be created from AdNest for this campaign');
        outcome = await applyRecorded(decider.actorId, request, campaign, () =>
          pushAd(campaign, request),
        );
      } else if (isKeywordChange) {
        const pushKeyword = keywordPushers[campaign.source];
        if (!pushKeyword) {
          throw conflict('Keywords cannot be changed from AdNest for this campaign');
        }
        outcome = await applyRecorded(decider.actorId, request, campaign, () =>
          pushKeyword(campaign, request),
        );
      } else if (campaign.source !== SAMPLE_CAMPAIGN_SOURCE) {
        const push = pushers[campaign.source];
        if (!push) {
          throw conflict('This campaign cannot be changed from AdNest on this server');
        }
        outcome = await applyRecorded(decider.actorId, request, campaign, () =>
          push(campaign, request),
        );
      }
    }

    // Decision memory: the campaign's figures as they stood. Never blocks the decision.
    let snapshot = null;
    if (request.campaign_id) {
      const today = new Date(now()).toISOString().slice(0, 10);
      try {
        const rows = await repos.metricsDaily.listSince(
          organizationId,
          shiftDate(today, -SNAPSHOT_DAYS),
        );
        snapshot = decisionSnapshot(rows, request.campaign_id, today);
      } catch (error) {
        logger?.error(
          { err: error, approval: request.id },
          'Could not read figures for a decision',
        );
      }
    }

    // The repository only updates a request that is still pending, so two
    // owners deciding at the same moment cannot both win.
    const decided = await repos.approvals.decide(request.id, {
      decision_snapshot: snapshot,
      status: approving ? 'approved' : 'rejected',
      decided_by: decider.actorId,
      decision_note: decider.note,
      decided_mode: decider.mode,
      autopilot: decider.autopilot,
    });
    if (!decided) {
      if (outcome) {
        // Only possible if someone decided it in the instant between our check and the
        // change: the change is made in the ad platform, but the request says otherwise.
        logger?.error(
          { approval: request.id },
          'A change was applied but the request was decided by someone else',
        );
        throw conflict(
          'The change was made in Google Ads, but someone else decided this request at the same moment. Check History and the campaign in Google Ads.',
        );
      }
      throw conflict('This request has already been decided');
    }

    if (approving && request.campaign_id && !isKeywordChange && !isAdChange && !isCreate) {
      await repos.campaigns.update(request.campaign_id, patch);
    }
    // The draft follows its request: live with its ad once created, a draft again if rejected.
    const draftId = request.proposed.ad?.ad_draft_id;
    if (isAdChange && draftId) {
      try {
        await repos.adDrafts.setState(
          draftId,
          approving
            ? { status: 'live', google_resource_name: outcome?.created ?? null }
            : { status: 'draft', approval_request_id: null },
          ['proposed'],
        );
      } catch (error) {
        logger?.error({ err: error, approval: request.id }, 'Could not update the ad draft');
      }
    }

    const planId = request.proposed.campaign?.plan_id;
    if (isCreate && planId) {
      try {
        await repos.campaignPlans.setState(
          planId,
          approving
            ? { status: 'created', google_resource_name: outcome?.created ?? null }
            : { status: 'draft', approval_request_id: null },
          ['proposed'],
        );
      } catch (error) {
        logger?.error({ err: error, approval: request.id }, 'Could not update the campaign plan');
      }
    }

    // Automatic work is logged, not audited: the request itself shows Autopilot decided it.
    if (decider.mode === 'person' && decider.actorId)
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: decider.actorId,
        action: approving ? 'approval.approved' : 'approval.rejected',
        target_type: 'approval',
        target_id: request.id,
        metadata: {
          kind: request.kind,
          campaign: request.campaign_name,
          proposed: request.proposed,
          ...(decider.note ? { note: decider.note } : {}),
          // Present when the change was applied in an ad platform: it was read back and
          // shows there. `already_applied`: nothing had to be sent.
          ...(outcome ? { verified: true, already_applied: outcome.already_applied } : {}),
          ...(outcome?.created ? { created: outcome.created } : {}),
        },
      });
    return decided;
  }

  return service;
}

export type ApprovalService = ReturnType<typeof createApprovalService>;
