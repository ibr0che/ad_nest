import {
  SAMPLE_CAMPAIGN_SOURCE,
  type Campaign,
  type ApprovalListQuery,
  type ApprovalRequest,
  type CreateApprovalInput,
  type DecideApprovalInput,
} from '@adnest/shared';
import { conflict, notFound } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { CampaignPatch, Page, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

/** Applies a change where the campaign really lives (e.g. Google Ads). */
export type CampaignChangePusher = (campaign: Campaign, patch: CampaignPatch) => Promise<void>;
/** Applies an approved keyword change where the campaign lives. */
export type KeywordChangePusher = (campaign: Campaign, request: ApprovalRequest) => Promise<void>;

export function createApprovalService(
  repos: Pick<Repositories, 'approvals' | 'campaigns' | 'auditLog'>,
  /** One per campaign source. Sample campaigns have none: they exist only in AdNest. */
  pushers: Partial<Record<string, CampaignChangePusher>> = {},
  /** One per campaign source that has keywords. Keywords exist only in the ad platform. */
  keywordPushers: Partial<Record<string, KeywordChangePusher>> = {},
) {
  return {
    /** The caller's own organization's requests, newest first. */
    listApprovals(user: AuthUser, query: ApprovalListQuery): Promise<Page<ApprovalRequest>> {
      return repos.approvals.listByOrganization(requireOrganizationId(user), query);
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

      const proposed: ApprovalRequest['proposed'] =
        input.kind === 'campaign.set_daily_budget'
          ? { daily_budget_micros: input.daily_budget_micros }
          : { status: input.status };
      if (
        proposed.daily_budget_micros === campaign.daily_budget_micros ||
        proposed.status === campaign.status
      ) {
        throw conflict('The campaign already has that value');
      }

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

      const approving = input.decision === 'approve';
      // A keyword change touches nothing AdNest stores: the campaign's own record is only
      // patched for a campaign change. (A keyword's `status` is not the campaign's.)
      const isKeywordChange = request.kind.startsWith('keyword.');
      const patch: CampaignPatch = {};
      if (!isKeywordChange) {
        if (request.proposed.daily_budget_micros !== undefined) {
          patch.daily_budget_micros = request.proposed.daily_budget_micros;
        }
        if (request.proposed.status !== undefined) patch.status = request.proposed.status;
      }

      if (approving) {
        const campaign = request.campaign_id
          ? await repos.campaigns.findById(request.campaign_id)
          : null;
        if (!campaign || campaign.status === 'removed') {
          throw conflict('The campaign no longer exists, so this can only be rejected');
        }
        // A campaign that lives in an ad platform is changed there first. If the platform
        // refuses, this throws and the request stays pending, with nothing changed.
        if (isKeywordChange) {
          const pushKeyword = keywordPushers[campaign.source];
          if (!pushKeyword) {
            throw conflict('Keywords cannot be changed from AdNest for this campaign');
          }
          await pushKeyword(campaign, request);
        } else if (campaign.source !== SAMPLE_CAMPAIGN_SOURCE) {
          const push = pushers[campaign.source];
          if (!push) {
            throw conflict('This campaign cannot be changed from AdNest on this server');
          }
          await push(campaign, patch);
        }
      }

      // The repository only updates a request that is still pending, so two
      // owners deciding at the same moment cannot both win.
      const decided = await repos.approvals.decide(request.id, {
        status: approving ? 'approved' : 'rejected',
        decided_by: actor.id,
        decision_note: input.note ?? null,
      });
      if (!decided) throw conflict('This request has already been decided');

      if (approving && request.campaign_id && !isKeywordChange) {
        await repos.campaigns.update(request.campaign_id, patch);
      }

      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: approving ? 'approval.approved' : 'approval.rejected',
        target_type: 'approval',
        target_id: request.id,
        metadata: {
          kind: request.kind,
          campaign: request.campaign_name,
          proposed: request.proposed,
          ...(input.note ? { note: input.note } : {}),
        },
      });
      return decided;
    },
  };
}

export type ApprovalService = ReturnType<typeof createApprovalService>;
