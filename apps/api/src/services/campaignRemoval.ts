import {
  conversionTrackingOn,
  DEFAULT_AUTOPILOT_REMOVAL,
  type AutopilotRemoval,
  type Campaign,
} from '@adnest/shared';
import { conversionTracking } from '../metrics/accountSignals';
import { adNestPlanFor } from '../policy/changePolicy';
import type { Repositories } from '../repositories/types';
import { judgeWaste, wasteLookbackStart, type WasteVerdict } from '../rules/wastefulCampaigns';

export type RemovalRepos = Pick<
  Repositories,
  'metricsDaily' | 'accountSignals' | 'campaignPlans' | 'autopilotRemoval'
>;

/** Where one campaign stands for deletion by AdNest AI or Autopilot. */
export type RemovalStanding = {
  /** Why it may not be picked, or null when it may. */
  problem: string | null;
  verdict: WasteVerdict;
  /** AdNest created it from a campaign plan. */
  ours: boolean;
};

/**
 * For each campaign: whether AdNest AI or Autopilot may pick it for deletion, judged by code
 * from the stored daily figures, conversion tracking and the owner's setting. The AI analysis, the
 * Autopilot runner and the policy all use this, so the rule is the same everywhere. An
 * owner's own Delete button does not go through it.
 */
export async function removalStandings(
  repos: RemovalRepos,
  organizationId: string,
  campaigns: readonly Campaign[],
  nowMs: number,
): Promise<{ settings: AutopilotRemoval; standings: Map<string, RemovalStanding> }> {
  const [saved, plans, signals, rows] = await Promise.all([
    // Before its migration is applied the table is missing: the careful defaults apply.
    repos.autopilotRemoval.find(organizationId).catch(() => null),
    repos.campaignPlans.listByOrganization(organizationId, 100),
    repos.accountSignals.list(organizationId),
    repos.metricsDaily.listSince(organizationId, wasteLookbackStart(nowMs)),
  ]);
  const settings = saved ?? DEFAULT_AUTOPILOT_REMOVAL;
  const tracking = signals.conversionActionsSyncedAt
    ? conversionTracking(signals.conversionActions, new Date(nowMs).toISOString().slice(0, 10))
        .status
    : null;

  const standings = new Map<string, RemovalStanding>();
  for (const campaign of campaigns) {
    const plan = adNestPlanFor(campaign, plans);
    const ours = plan !== undefined;
    const verdict = judgeWaste(campaign, { rows, tracking, now: nowMs });
    const problem =
      // Set up without conversion tracking: no conversions is what the owner expects, not waste.
      plan && !conversionTrackingOn(plan.plan)
        ? 'it was set up without conversion tracking, so having no conversions does not mean it wastes money; you can still delete it yourself on the Campaigns page'
        : settings.only_adnest_campaigns && !ours
          ? 'your settings let AdNest pick only campaigns it created for deletion (Settings, AdNest Control); you can still delete this one yourself on the Campaigns page'
          : verdict.wasteful
            ? null
            : `it does not meet AdNest’s rule for a campaign that wastes money: ${verdict.why}`;
    standings.set(campaign.id, { problem, verdict, ours });
  }
  return { settings, standings };
}
