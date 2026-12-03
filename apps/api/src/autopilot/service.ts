import {
  DEFAULT_AUTOPILOT_REMOVAL,
  type ApprovalRequest,
  type AutopilotStatus,
  type Campaign,
  type UpdateAutopilotInput,
} from '@adnest/shared';
import type { Logger } from 'pino';
import { APPROVAL_CAPABILITIES } from '../entitlements/plans';
import { resolveEntitlements } from '../entitlements/resolve';
import { notEntitled } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { ApprovalService } from '../services/approvalService';
import { removalStandings, type RemovalStanding } from '../services/campaignRemoval';
import { checkProposal } from '../policy/changePolicy';
import { WASTE_RULE, wasteEvidence, wasteReason } from '../rules/wastefulCampaigns';
import type { AuthUser } from '../types/auth';
import { DEFAULT_WRITING } from './writer';
import {
  ALWAYS_NEED_APPROVAL,
  AUTOMATIC_ACTIONS,
  DEFAULT_SETTINGS,
  autopilotDecision,
} from './policy';

export type AutopilotRepos = Pick<
  Repositories,
  | 'autopilotSettings'
  | 'autopilotWriting'
  | 'autopilotRemoval'
  | 'metricsDaily'
  | 'accountSignals'
  | 'campaignPlans'
  | 'subscriptions'
  | 'campaigns'
  | 'approvals'
  | 'auditLog'
>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** After an owner rejects a deletion, AdNest's rule leaves that campaign alone this long. */
export const REMOVAL_COOLDOWN_DAYS = 7;

async function allCampaigns(repos: AutopilotRepos, organizationId: string): Promise<Campaign[]> {
  const found: Campaign[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await repos.campaigns.listByOrganization(organizationId, { limit: 100, offset });
    found.push(...page.data);
    if (page.data.length < 100 || offset + 100 >= page.total) return found;
  }
}

/**
 * Autopilot: the owner's limits (GET/PUT /org/autopilot) and the runner that applies
 * pending budget changes within them. Plans are read fresh from the database on every run
 * (also in the worker, which has no entitlement cache), so a downgrade or an admin's
 * "revoke Autopilot" exception stops it at once. Turning it off always works.
 */
export function createAutopilotService(
  repos: AutopilotRepos,
  { now = Date.now }: { now?: () => number } = {},
) {
  async function plan(organizationId: string) {
    const [subscription, overrides] = await Promise.all([
      repos.subscriptions.findByOrganization(organizationId),
      repos.subscriptions.listOverrides(organizationId),
    ]);
    return resolveEntitlements(subscription, overrides, now());
  }

  async function status(organizationId: string): Promise<AutopilotStatus> {
    const [settings, writing, removal, entitlements, campaigns] = await Promise.all([
      repos.autopilotSettings.find(organizationId),
      // Before its migration is applied the table is missing: shown as everything off.
      repos.autopilotWriting.find(organizationId).catch(() => null),
      repos.autopilotRemoval.find(organizationId).catch(() => null),
      plan(organizationId),
      repos.campaigns.listByOrganization(organizationId, { limit: 100, offset: 0 }),
    ]);
    const current = settings ?? DEFAULT_SETTINGS;
    const available = entitlements.capabilities.has('AUTOPILOT');
    return {
      settings: current,
      available,
      active: available && current.enabled,
      currency:
        campaigns.data.find((c) => c.source === 'google_ads')?.currency ??
        campaigns.data[0]?.currency ??
        null,
      writing: writing ?? DEFAULT_WRITING,
      removal: removal ?? DEFAULT_AUTOPILOT_REMOVAL,
      removal_rule: { days: WASTE_RULE.days, min_clicks: WASTE_RULE.minClicks },
      automatic_actions: [...AUTOMATIC_ACTIONS],
      always_need_approval: [...ALWAYS_NEED_APPROVAL],
    };
  }

  /**
   * AdNest's own proposal to delete one campaign that meets the waste rule (source 'rule'):
   * the one that spent most. At most one, and none while Autopilot deleted a campaign in the
   * last day or the owner rejected a deletion of that campaign in the last week. It passes
   * the change policy like any proposal; Autopilot then decides it like any other request.
   */
  async function proposeRemoval(
    organizationId: string,
    campaigns: readonly Campaign[],
    standings: ReadonlyMap<string, RemovalStanding>,
    {
      waiting,
      decided,
      lastRemovalAt,
    }: { waiting: ApprovalRequest[]; decided: ApprovalRequest[]; lastRemovalAt: string | null },
  ): Promise<ApprovalRequest | null> {
    const at = now();
    if (lastRemovalAt && at - Date.parse(lastRemovalAt) < DAY_MS) return null;
    const cooldownFrom = new Date(at - REMOVAL_COOLDOWN_DAYS * DAY_MS).toISOString();
    const turnedDown = new Set(
      decided
        .filter(
          (request) =>
            request.kind === 'campaign.remove' &&
            request.status === 'rejected' &&
            (request.decided_at ?? request.created_at) >= cooldownFrom,
        )
        .map((request) => request.campaign_id),
    );
    const candidates = campaigns
      .flatMap((campaign) => {
        const standing = standings.get(campaign.id);
        return standing && standing.problem === null && standing.verdict.wasteful
          ? [{ campaign, figures: standing.verdict.figures, standing }]
          : [];
      })
      .filter(({ campaign }) => !turnedDown.has(campaign.id))
      .sort((a, b) => b.figures.cost_micros - a.figures.cost_micros);
    for (const { campaign, figures, standing } of candidates) {
      const problem = checkProposal(
        campaign,
        { kind: 'campaign.remove' },
        { pending: waiting, source: 'rule', now: at, removal: standing },
      );
      if (problem) continue;
      return repos.approvals.create({
        organization_id: organizationId,
        campaign_id: campaign.id,
        campaign_name: campaign.name,
        kind: 'campaign.remove',
        proposed: { remove: true },
        previous: {
          daily_budget_micros: campaign.daily_budget_micros,
          status: campaign.status,
          currency: campaign.currency,
        },
        note: null,
        source: 'rule',
        reason: wasteReason(campaign, figures),
        evidence: wasteEvidence(campaign, figures),
        requested_by: null,
      });
    }
    return null;
  }

  return {
    async status(user: AuthUser): Promise<AutopilotStatus> {
      return status(requireOrganizationId(user));
    },

    /**
     * Owners save their limits. Turning Autopilot on needs a plan that includes it; turning
     * it off, or changing limits while it is off, is always allowed. Audited.
     */
    async update(user: AuthUser, input: UpdateAutopilotInput): Promise<AutopilotStatus> {
      const organizationId = requireOrgOwner(user);
      if (input.enabled) {
        const entitlements = await plan(organizationId);
        if (!entitlements.capabilities.has('AUTOPILOT')) {
          throw notEntitled(
            entitlements.active
              ? `Your plan (${entitlements.planName}) does not include Autopilot.`
              : 'Your subscription is not active, so Autopilot is not available.',
          );
        }
      }
      const { writing, removal, ...limits } = input;
      const before = (await repos.autopilotSettings.find(organizationId)) ?? DEFAULT_SETTINGS;
      await repos.autopilotSettings.upsert(organizationId, { ...limits, updated_by: user.id });
      const changed: string[] = (Object.keys(limits) as Array<keyof typeof limits>).filter(
        (key) => limits[key] !== before[key],
      );
      if (writing) {
        const writingBefore =
          (await repos.autopilotWriting.find(organizationId).catch(() => null)) ?? DEFAULT_WRITING;
        await repos.autopilotWriting.upsert(organizationId, writing, user.id);
        changed.push(
          ...(Object.keys(writing) as Array<keyof typeof writing>).filter(
            (key) => writing[key] !== writingBefore[key],
          ),
        );
      }
      if (removal) {
        const removalBefore =
          (await repos.autopilotRemoval.find(organizationId).catch(() => null)) ??
          DEFAULT_AUTOPILOT_REMOVAL;
        await repos.autopilotRemoval.upsert(organizationId, removal, user.id);
        changed.push(
          ...(Object.keys(removal) as Array<keyof typeof removal>).filter(
            (key) => removal[key] !== removalBefore[key],
          ),
        );
      }
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: user.id,
        action: 'autopilot.updated',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { enabled: input.enabled, changed },
      });
      return status(organizationId);
    },

    /**
     * Applies every pending request Autopilot may apply for the organization. Never throws:
     * a request it cannot apply stays waiting for an owner, and the reason is logged.
     */
    createRunner(
      approvals: Pick<ApprovalService, 'approveAutomatically'>,
      logger: Pick<Logger, 'info' | 'warn'>,
    ) {
      return async function runAutopilot(organizationId: string): Promise<number> {
        try {
          const entitlements = await plan(organizationId);
          if (!entitlements.capabilities.has('AUTOPILOT')) return 0;
          const settings = await repos.autopilotSettings.find(organizationId);
          if (!settings?.enabled) return 0;

          const [pending, decided, campaigns] = await Promise.all([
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
            allCampaigns(repos, organizationId),
          ]);
          const lastAutomatic = new Map<string, string>();
          let lastRemovalAt: string | null = null;
          for (const request of decided.data) {
            if (request.decided_mode !== 'autopilot' || !request.decided_at) continue;
            // The campaign's row is gone after the next sync, so this one is kept apart.
            if (
              request.kind === 'campaign.remove' &&
              request.status === 'approved' &&
              (!lastRemovalAt || request.decided_at > lastRemovalAt)
            ) {
              lastRemovalAt = request.decided_at;
            }
            if (!request.campaign_id) continue;
            const seen = lastAutomatic.get(request.campaign_id);
            if (!seen || request.decided_at > seen) {
              lastAutomatic.set(request.campaign_id, request.decided_at);
            }
          }

          // Deleting wasteful campaigns: judged by code on the stored figures. If that cannot
          // be worked out, nothing is deleted and the rest of Autopilot carries on.
          let removal: Awaited<ReturnType<typeof removalStandings>> | null = null;
          try {
            removal = await removalStandings(repos, organizationId, campaigns, now());
          } catch (error) {
            logger.warn({ err: error, organizationId }, 'Autopilot could not judge wasted money');
          }
          const waiting = [...pending.data];
          if (removal?.settings.remove_wasteful_campaigns) {
            const queued = await proposeRemoval(organizationId, campaigns, removal.standings, {
              waiting,
              decided: decided.data,
              lastRemovalAt,
            });
            if (queued) waiting.unshift(queued);
          }

          let applied = 0;
          // Oldest first, as an owner would read them.
          for (const request of [...waiting].reverse()) {
            const campaign = campaigns.find((c) => c.id === request.campaign_id) ?? null;
            const decision = autopilotDecision(settings, request, {
              campaign,
              enabledCampaigns: campaigns.filter((c) => c.status === 'enabled'),
              lastAutomaticChangeAt: request.campaign_id
                ? (lastAutomatic.get(request.campaign_id) ?? null)
                : null,
              now: now(),
              removal: removal
                ? {
                    settings: removal.settings,
                    standing: request.campaign_id
                      ? (removal.standings.get(request.campaign_id) ?? null)
                      : null,
                    lastAutomaticRemovalAt: lastRemovalAt,
                  }
                : undefined,
            });
            if (!decision.automatic) continue;
            try {
              await approvals.approveAutomatically(
                organizationId,
                request.id,
                decision.record,
                // The plan again, at the moment of applying.
                async (current: ApprovalRequest) => {
                  const fresh = await plan(organizationId);
                  const needed = ['AUTOPILOT', ...APPROVAL_CAPABILITIES[current.kind]] as const;
                  const missing = needed.find((c) => !fresh.capabilities.has(c));
                  if (missing) throw notEntitled('The plan no longer includes Autopilot');
                },
              );
              applied += 1;
              if (request.kind === 'campaign.remove') {
                lastRemovalAt = new Date(now()).toISOString();
              }
              if (request.campaign_id) {
                lastAutomatic.set(request.campaign_id, new Date(now()).toISOString());
              }
              logger.info(
                { organizationId, approval: request.id, ...decision.record },
                'Autopilot applied a change',
              );
            } catch (error) {
              logger.warn(
                { err: error, organizationId, approval: request.id },
                'Autopilot could not apply a change; it waits for an owner',
              );
            }
          }
          return applied;
        } catch (error) {
          logger.warn({ err: error, organizationId }, 'Autopilot could not run');
          return 0;
        }
      };
    },
  };
}

export type AutopilotService = ReturnType<typeof createAutopilotService>;
export type AutopilotRunner = ReturnType<AutopilotService['createRunner']>;
