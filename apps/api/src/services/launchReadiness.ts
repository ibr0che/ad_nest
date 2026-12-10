import { conversionTrackingOn, type Campaign } from '@adnest/shared';
import { conversionTracking } from '../metrics/accountSignals';
import { adNestPlanFor, launchProblem } from '../policy/changePolicy';
import type { Repositories, StoredCampaignPlan } from '../repositories/types';

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * For each of `campaigns` that AdNest created and that may not be switched on yet, why not
 * (AdNest id → reason). Campaigns the owner made themselves are never in it. The approval
 * service, the AI's review and the plans list all use this, so the rule is the same everywhere.
 */
export async function launchBlockers(
  repos: Pick<Repositories, 'campaignPlans' | 'accountSignals'>,
  organizationId: string,
  campaigns: Array<Pick<Campaign, 'id' | 'source' | 'external_id'>>,
  nowMs: number,
  /** The organization's plans, when the caller already has them. */
  knownPlans?: StoredCampaignPlan[],
): Promise<Map<string, string>> {
  const blocked = new Map<string, string>();
  if (!campaigns.some((c) => c.source === 'google_ads')) return blocked;
  const plans = knownPlans ?? (await repos.campaignPlans.listByOrganization(organizationId, 100));
  const ours = campaigns.flatMap((campaign) => {
    const plan = adNestPlanFor(campaign, plans);
    return plan ? [{ campaign, plan }] : [];
  });
  if (ours.length === 0) return blocked;
  const signals = await repos.accountSignals.list(organizationId);
  const tracking = signals.conversionActionsSyncedAt
    ? conversionTracking(signals.conversionActions, isoDate(nowMs)).status
    : null;
  for (const { campaign, plan } of ours) {
    const problem = launchProblem(
      { kind: 'campaign.set_status', status: 'enabled' },
      { createdByAdNest: true, tracking, trackingRequired: conversionTrackingOn(plan.plan) },
    );
    if (problem) blocked.set(campaign.id, problem);
  }
  return blocked;
}
