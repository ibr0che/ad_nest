import type {
  ApprovalRequest,
  AutopilotStatus,
  Campaign,
  UpdateAutopilotInput,
} from '@adnest/shared';
import type { Logger } from 'pino';
import { APPROVAL_CAPABILITIES } from '../entitlements/plans';
import { resolveEntitlements } from '../entitlements/resolve';
import { notEntitled } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { ApprovalService } from '../services/approvalService';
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
  | 'subscriptions'
  | 'campaigns'
  | 'approvals'
  | 'auditLog'
>;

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
    const [settings, writing, entitlements, campaigns] = await Promise.all([
      repos.autopilotSettings.find(organizationId),
      // Before its migration is applied the table is missing: shown as everything off.
      repos.autopilotWriting.find(organizationId).catch(() => null),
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
      automatic_actions: [...AUTOMATIC_ACTIONS],
      always_need_approval: [...ALWAYS_NEED_APPROVAL],
    };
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
      const { writing, ...limits } = input;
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
          for (const request of decided.data) {
            if (
              request.decided_mode !== 'autopilot' ||
              !request.campaign_id ||
              !request.decided_at
            ) {
              continue;
            }
            const seen = lastAutomatic.get(request.campaign_id);
            if (!seen || request.decided_at > seen) {
              lastAutomatic.set(request.campaign_id, request.decided_at);
            }
          }

          let applied = 0;
          // Oldest first, as an owner would read them.
          for (const request of [...pending.data].reverse()) {
            const campaign = campaigns.find((c) => c.id === request.campaign_id) ?? null;
            const decision = autopilotDecision(settings, request, {
              campaign,
              enabledCampaigns: campaigns.filter((c) => c.status === 'enabled'),
              lastAutomaticChangeAt: request.campaign_id
                ? (lastAutomatic.get(request.campaign_id) ?? null)
                : null,
              now: now(),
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
