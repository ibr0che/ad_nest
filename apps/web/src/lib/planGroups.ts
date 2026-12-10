import type { CampaignPlan } from '@adnest/shared';

/**
 * Where a campaign plan stands, in the three groups the Campaigns page shows:
 * - `made`: created in Google Ads (paused or launched);
 * - `ready`: nothing is missing, so it can be sent for approval, or is waiting for it;
 * - `attention`: something must be fixed or looked at before it is approved.
 */
export type PlanGroup = 'made' | 'ready' | 'attention';

export type PlanStanding = {
  group: PlanGroup;
  /** What stops the plan from being created in Google Ads, in plain words. */
  blockers: string[];
  /** What AdNest's checks say is worth a look; these do not stop anything. */
  warnings: string[];
};

const names = (list: string[]) => list.map((name) => `“${name}”`).join(', ');

/**
 * Sorts one plan into its group. The blockers are the same things the API refuses a plan for
 * when it is sent for approval (no budget, no locations, no page, an ad group without an ad
 * or keywords); the API still decides, this only chooses where the plan is listed.
 */
export function planStanding(record: CampaignPlan): PlanStanding {
  const { plan, checks } = record;
  if (record.status === 'created') return { group: 'made', blockers: [], warnings: [] };
  // Already sent: it passed the API's checks, and only the owner's decision is left.
  if (record.status === 'proposed') {
    return { group: 'ready', blockers: [], warnings: checks.warnings };
  }

  const blockers: string[] = [];
  if (plan.daily_budget_micros === null) blockers.push('It has no daily budget yet.');
  if (plan.locations.length === 0) blockers.push('It does not say where to show the ads.');
  if (!plan.final_url) blockers.push('It has no page for the ads to lead to.');
  if (
    plan.bidding.strategy === 'target_impression_share' &&
    (plan.bidding.cpc_bid_ceiling_micros ?? null) === null
  ) {
    blockers.push('It needs the highest amount to pay for a click.');
  }
  const noAd = plan.ad_groups.filter((group) => group.ad === null).map((group) => group.name);
  if (noAd.length > 0) blockers.push(`No ad is written for ${names(noAd)}.`);
  const noKeywords = plan.ad_groups
    .filter((group) => group.keywords.length === 0)
    .map((group) => group.name);
  if (noKeywords.length > 0) blockers.push(`${names(noKeywords)} has no keywords.`);

  return {
    group: blockers.length > 0 || checks.warnings.length > 0 ? 'attention' : 'ready',
    blockers,
    warnings: checks.warnings,
  };
}

/** A plan's size in plain words: "3 ads", never "ad groups" or match types. */
export function planSize(record: CampaignPlan): string {
  const ads = record.plan.ad_groups.filter((group) => group.ad !== null).length;
  const keywords = record.plan.ad_groups.reduce((sum, group) => sum + group.keywords.length, 0);
  return `${ads} ad${ads === 1 ? '' : 's'}, ${keywords} keyword${keywords === 1 ? '' : 's'}`;
}
