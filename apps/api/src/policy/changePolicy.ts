/**
 * The one policy every change to an ad account passes, whoever proposed it: a member of
 * the organization or the AI. Pure: no I/O. It is checked twice:
 *
 * - when the change is proposed (`checkProposal`), so nothing outside the rules reaches
 *   the approval queue;
 * - again when an owner approves it (`checkApproval`), so a request written before a rule
 *   existed, or altered in the database, is never applied.
 *
 * The AI's own extra rules (keywords it may add, how many suggestions per run) stay in
 * `ai/suggestionPolicy.ts`; that file calls this one for everything both share.
 *
 * Decided by the owner on 2026-11-28: the same ±20% limit for everyone, and the leftover
 * daily cap and monthly budget from the removed Budget page are no longer used.
 */
import { MAX_CHANGE_PCT, RSA_LIMITS, type ApprovalRequest, type Campaign } from '@adnest/shared';
import { adTextLength, personalKnowledgeProblem } from '../ai/adCopyRules';
import { keywordTextProblem, negativeBlocks, normalizeKeywordText } from '../ai/keywords';
import type { TrackingStatus } from '../metrics/accountSignals';

/**
 * Hard ceilings for a campaign AdNest creates. The daily budget limit is a backstop in the
 * account's own currency, far above any small business's plan: a request beyond it is never
 * sent, whatever was approved. A new campaign is always created paused.
 */
export const NEW_CAMPAIGN_LIMITS = {
  maxDailyBudgetMicros: 10_000 * 1_000_000,
  maxAdGroups: 5,
  maxKeywordsPerGroup: 20,
  maxNegatives: 30,
  maxLocations: 20,
} as const;

export const CHANGE_LIMITS = {
  /** How far a new daily budget may be from the current one, in percent. */
  maxBudgetChangePct: MAX_CHANGE_PCT,
  /** How far a new keyword bid may be from the current one, in percent. */
  maxBidChangePct: MAX_CHANGE_PCT,
  /**
   * How old a Google Ads campaign's figures may be when the AI judges it. People see the
   * figures on the page themselves; the AI only has what was last synced.
   */
  maxDataAgeHours: 24,
  /**
   * Clicks a Google Ads campaign needs over the last `minDataDays` complete days before the
   * AI may propose changing its budget: fewer than that says too little to judge from.
   */
  minClicksForAiBudgetChange: 30,
  minDataDays: 14,
} as const;

/** A change to a campaign itself (keyword changes are checked in the AI policy). */
export type CampaignChange =
  | { kind: 'campaign.set_daily_budget'; daily_budget_micros: number }
  | { kind: 'campaign.set_status'; status: 'enabled' | 'paused' }
  /** Deleting the campaign in Google Ads: permanent. */
  | { kind: 'campaign.remove' };

/** Whether `next` is within `pct` percent of `current`. Integers only: no rounding. */
export function withinPct(current: number, next: number, pct: number): boolean {
  return Math.abs(next - current) * 100 <= current * pct;
}

/** Why a daily budget may not go from `current` to `next`, or null when it may. */
export function budgetChangeProblem(current: number | null, next: number): string | null {
  if (current === null || current <= 0) return 'the campaign has no daily budget to adjust';
  if (next <= 0) return 'a daily budget must be more than zero';
  if (next === current) return 'the campaign already has that daily budget';
  if (!withinPct(current, next, CHANGE_LIMITS.maxBudgetChangePct)) {
    return `the change is larger than ${CHANGE_LIMITS.maxBudgetChangePct}% of the current daily budget`;
  }
  return null;
}

/** Why a keyword bid may not go from `current` to `next`, or null when it may. */
export function bidChangeProblem(current: number | null, next: number): string | null {
  if (current === null || current <= 0) return 'this keyword has no bid of its own to change';
  if (next <= 0) return 'a bid must be more than zero';
  if (next === current) return 'the keyword already has that bid';
  if (!withinPct(current, next, CHANGE_LIMITS.maxBidChangePct)) {
    return `the change is larger than ${CHANGE_LIMITS.maxBidChangePct}% of the current bid`;
  }
  return null;
}

/**
 * Why this change to this campaign may not be proposed, or null when it may.
 * `pending`: every request of the organization still waiting for a decision.
 * `source`: who proposes it; the AI and AdNest's rules must also judge from figures synced
 * recently.
 */
export function checkProposal(
  campaign: Campaign,
  change: CampaignChange,
  {
    pending,
    source,
    now = Date.now(),
    recentClicks,
    removal,
  }: {
    pending: ApprovalRequest[];
    source: ApprovalRequest['source'];
    now?: number;
    /**
     * The campaign's clicks over the last CHANGE_LIMITS.minDataDays complete days, from the
     * stored daily figures. Needed for an AI budget change; missing counts as none.
     */
    recentClicks?: number;
    /**
     * For a removal the AI or AdNest's rule proposes: why this campaign may not be picked
     * (it does not meet the waste rule in rules/wastefulCampaigns.ts, or the owner's setting
     * leaves it out), or null when it may. Missing counts as "not judged": refused. A person
     * may propose deleting any campaign, so it is not looked at for them.
     */
    removal?: { problem: string | null };
  },
): string | null {
  if (campaign.status === 'removed') return 'the campaign has been removed';
  // One waiting change per campaign: two at once could undo or double each other.
  if (
    pending.some(
      (request) => request.campaign_id === campaign.id && request.kind.startsWith('campaign.'),
    )
  ) {
    return 'this campaign already has a change waiting for a decision';
  }
  if (
    source !== 'person' &&
    campaign.source === 'google_ads' &&
    now - Date.parse(campaign.synced_at) > CHANGE_LIMITS.maxDataAgeHours * 3_600_000
  ) {
    return `its figures are more than ${CHANGE_LIMITS.maxDataAgeHours} hours old; sync Google Ads first`;
  }
  if (change.kind === 'campaign.remove') {
    if (source === 'person') return null;
    if (!removal) return 'AdNest could not judge whether it is wasting money';
    return removal.problem;
  }
  if (change.kind === 'campaign.set_daily_budget') {
    if (
      source === 'ai' &&
      campaign.source === 'google_ads' &&
      (recentClicks ?? 0) < CHANGE_LIMITS.minClicksForAiBudgetChange
    ) {
      return `it had ${recentClicks ?? 0} clicks in the last ${CHANGE_LIMITS.minDataDays} days, too few to judge a budget change from (at least ${CHANGE_LIMITS.minClicksForAiBudgetChange} are needed)`;
    }
    return budgetChangeProblem(campaign.daily_budget_micros, change.daily_budget_micros);
  }
  if (change.status === campaign.status) {
    return change.status === 'enabled'
      ? 'the campaign is already running'
      : 'the campaign is already paused';
  }
  return null;
}

/**
 * Why an ad may not be created, or null when it may: Google's requirements for a responsive
 * search ad (counts, lengths, unique lines, path 2 only with path 1, a final URL), checked
 * again on the copy that is about to be sent. The line-by-line content checks ran when the
 * draft was written (ai/adCopyRules.ts).
 */
export function adProblem(ad: NonNullable<ApprovalRequest['proposed']['ad']>): string | null {
  if (!/^\d{1,20}$/.test(ad.ad_group_id)) return 'it names no valid ad group';
  const lines = rsaProblem(ad);
  if (lines) return lines;
  if (!/^https?:\/\/[^\s]+$/.test(ad.final_url) || ad.final_url.length > 2048) {
    return 'it has no valid final URL';
  }
  return null;
}

/** Google's requirements for a responsive search ad's lines and display paths. */
function rsaProblem(ad: {
  headlines: string[];
  descriptions: string[];
  path1: string | null;
  path2: string | null;
}): string | null {
  const unique = (lines: string[]) => new Set(lines.map((l) => l.trim().toLowerCase())).size;
  if (
    ad.headlines.length < RSA_LIMITS.minHeadlines ||
    ad.headlines.length > RSA_LIMITS.maxHeadlines
  ) {
    return `it needs ${RSA_LIMITS.minHeadlines} to ${RSA_LIMITS.maxHeadlines} headlines`;
  }
  if (
    ad.descriptions.length < RSA_LIMITS.minDescriptions ||
    ad.descriptions.length > RSA_LIMITS.maxDescriptions
  ) {
    return `it needs ${RSA_LIMITS.minDescriptions} to ${RSA_LIMITS.maxDescriptions} descriptions`;
  }
  if (
    ad.headlines.some(
      (line) => line.trim() === '' || adTextLength(line) > RSA_LIMITS.headlineLength,
    )
  ) {
    return `a headline is empty or longer than ${RSA_LIMITS.headlineLength} characters`;
  }
  if (
    ad.descriptions.some(
      (line) => line.trim() === '' || adTextLength(line) > RSA_LIMITS.descriptionLength,
    )
  ) {
    return `a description is empty or longer than ${RSA_LIMITS.descriptionLength} characters`;
  }
  if (
    unique(ad.headlines) < ad.headlines.length ||
    unique(ad.descriptions) < ad.descriptions.length
  ) {
    return 'it repeats a line';
  }
  if (ad.path2 && !ad.path1) return 'it has a second display path without a first';
  for (const path of [ad.path1, ad.path2]) {
    if (path && adTextLength(path) > RSA_LIMITS.pathLength) return 'a display path is too long';
  }
  for (const line of [...ad.headlines, ...ad.descriptions]) {
    if (personalKnowledgeProblem(line)) {
      return `the line "${line.slice(0, 60)}" speaks as if it knew the reader's age, health, money or insurance situation`;
    }
  }
  return null;
}

/**
 * Why a campaign may not be created, or null when it may: AdNest's ceilings and Google's
 * requirements, checked when it is proposed and again on the copy that is about to be sent.
 */
export function campaignCreateProblem(
  campaign: NonNullable<ApprovalRequest['proposed']['campaign']>,
): string | null {
  const L = NEW_CAMPAIGN_LIMITS;
  if (!campaign.name.trim() || campaign.name.length > 255 || /[\r\n]/.test(campaign.name)) {
    return 'it has no valid campaign name';
  }
  const budget = campaign.daily_budget_micros;
  if (!Number.isInteger(budget) || budget <= 0 || budget % 10_000 !== 0) {
    return 'it has no valid daily budget';
  }
  if (budget > L.maxDailyBudgetMicros) {
    return `its daily budget is above AdNest's ceiling of ${L.maxDailyBudgetMicros / 1_000_000} for a new campaign`;
  }
  const { strategy, target_cpa_micros: target } = campaign.bidding;
  if (strategy === 'target_cpa' ? !(target !== null && target > 0) : target !== null) {
    return 'its target cost per conversion does not fit its bid strategy';
  }
  // Google requires a ceiling for Target impression share; nothing else carries one. It may
  // not be above the daily budget.
  const ceiling = campaign.bidding.cpc_bid_ceiling_micros ?? null;
  if (
    strategy === 'target_impression_share'
      ? !(
          ceiling !== null &&
          Number.isInteger(ceiling) &&
          ceiling > 0 &&
          ceiling % 10_000 === 0 &&
          ceiling <= budget
        )
      : ceiling !== null
  ) {
    return 'its highest amount to pay for a click does not fit its bid strategy';
  }
  // Set up without conversion tracking: bidding may only aim for clicks or being seen.
  if (
    campaign.conversion_tracking_enabled === false &&
    strategy !== 'maximize_clicks' &&
    strategy !== 'target_impression_share'
  ) {
    return 'it bids for conversions, but it was set up without conversion tracking';
  }
  if (
    campaign.geo_targets.length === 0 ||
    campaign.geo_targets.length > L.maxLocations ||
    campaign.geo_targets.some((g) => !/^geoTargetConstants\/\d{1,20}$/.test(g.resource_name))
  ) {
    return 'it has no valid locations';
  }
  if (!/^languageConstants\/\d{1,20}$/.test(campaign.language.resource_name)) {
    return 'it has no valid language';
  }
  if (!/^https?:\/\/[^\s]+$/.test(campaign.final_url) || campaign.final_url.length > 2048) {
    return 'it has no valid page for the ads';
  }
  if (campaign.ad_groups.length === 0 || campaign.ad_groups.length > L.maxAdGroups) {
    return `it needs 1 to ${L.maxAdGroups} ad groups`;
  }
  const names = new Set<string>();
  const keywords = new Set<string>();
  const allKeywords: string[] = [];
  for (const group of campaign.ad_groups) {
    const name = group.name.trim().toLowerCase();
    if (!name || group.name.length > 255 || names.has(name)) {
      return 'an ad group has no name, or two share one';
    }
    names.add(name);
    if (group.keywords.length === 0 || group.keywords.length > L.maxKeywordsPerGroup) {
      return `ad group "${group.name}" needs 1 to ${L.maxKeywordsPerGroup} keywords`;
    }
    for (const keyword of [...group.keywords, ...group.negative_keywords]) {
      if (keywordTextProblem(keyword.text) || !['exact', 'phrase'].includes(keyword.match_type)) {
        return `ad group "${group.name}" has a keyword AdNest does not allow`;
      }
    }
    for (const keyword of group.keywords) {
      const key = `${keyword.match_type}|${normalizeKeywordText(keyword.text)}`;
      if (keywords.has(key)) return `the keyword "${keyword.text}" is in two ad groups`;
      keywords.add(key);
      allKeywords.push(keyword.text);
    }
    for (const negative of group.negative_keywords) {
      if (group.keywords.some((k) => negativeBlocks(negative, k.text))) {
        return `in "${group.name}", a negative keyword would block one of its keywords`;
      }
    }
    const ad = rsaProblem(group.ad);
    if (ad) return `the ad for "${group.name}": ${ad}`;
  }
  if (campaign.negative_keywords.length > L.maxNegatives)
    return 'it has too many negative keywords';
  for (const negative of campaign.negative_keywords) {
    if (keywordTextProblem(negative.text) || !['exact', 'phrase'].includes(negative.match_type)) {
      return 'it has a negative keyword AdNest does not allow';
    }
    if (allKeywords.some((text) => negativeBlocks(negative, text))) {
      return `the negative keyword "${negative.text}" would block one of its keywords`;
    }
  }
  if (campaign.eu_political_advertising !== 'does_not_contain') {
    return 'it has no EU political advertising declaration';
  }
  return null;
}

/** The campaign plan AdNest created this campaign from in Google Ads, if any. */
export function adNestPlanFor<P extends { status: string; google_resource_name: string | null }>(
  campaign: Pick<Campaign, 'source' | 'external_id'>,
  plans: ReadonlyArray<P>,
): P | undefined {
  if (campaign.source !== 'google_ads') return undefined;
  const suffix = `/campaigns/${campaign.external_id}`;
  return plans.find(
    (plan) => plan.status === 'created' && !!plan.google_resource_name?.endsWith(suffix),
  );
}

/** Whether AdNest created this campaign in Google Ads from one of its campaign plans. */
export function createdByAdNest(
  campaign: Pick<Campaign, 'source' | 'external_id'>,
  plans: ReadonlyArray<{ status: string; google_resource_name: string | null }>,
): boolean {
  return adNestPlanFor(campaign, plans) !== undefined;
}

const TRACKING_NOT_READY: Record<Exclude<TrackingStatus, 'recording'> | 'unknown', string> = {
  unknown: 'AdNest has not read the account’s conversion tracking yet; sync Google Ads first',
  not_set_up: 'no conversion action counts towards Conversions in this account',
  no_conversions_recorded: 'the account’s conversion actions have never recorded a conversion',
  no_recent_conversions: 'no conversion was recorded in the last 30 days',
};

/**
 * Why a campaign AdNest created may not be switched on (launched, or resumed later), or null
 * when it may. AdNest only lets its own campaigns spend once conversion tracking records
 * results, so what they spend can be judged. Other campaigns are the owner's own: null. A
 * campaign the owner set up without conversion tracking (`trackingRequired` false; the
 * owner's own choice on the plan, 2026-12-10) is judged by views and clicks instead, so the
 * gate does not apply; launching it is still an owner's approval, dry run and read-back.
 */
export function launchProblem(
  change: CampaignChange,
  {
    createdByAdNest: ours,
    tracking,
    trackingRequired = true,
  }: { createdByAdNest: boolean; tracking: TrackingStatus | null; trackingRequired?: boolean },
): string | null {
  if (change.kind !== 'campaign.set_status' || change.status !== 'enabled' || !ours) return null;
  if (!trackingRequired || tracking === 'recording') return null;
  return `AdNest created this campaign and switches it on only once conversion tracking records results (${TRACKING_NOT_READY[tracking ?? 'unknown']})`;
}

/**
 * Why an approved request may not be applied, or null when it may. Checked against the
 * values it was proposed from (`previous`); the push then checks those against the live
 * account, so together the change is within the rules of what is really there.
 */
export function checkApproval(request: ApprovalRequest): string | null {
  const { proposed, previous } = request;
  if (request.kind === 'ad.create_rsa') {
    return proposed.ad ? adProblem(proposed.ad) : 'it has no ad';
  }
  if (request.kind === 'campaign.create') {
    return proposed.campaign ? campaignCreateProblem(proposed.campaign) : 'it has no campaign';
  }
  if (request.kind === 'campaign.set_daily_budget') {
    if (proposed.daily_budget_micros === undefined) return 'it has no new daily budget';
    return budgetChangeProblem(previous.daily_budget_micros, proposed.daily_budget_micros);
  }
  if (request.kind === 'keyword.set_bid') {
    if (proposed.cpc_bid_micros === undefined) return 'it has no new bid';
    return bidChangeProblem(previous.cpc_bid_micros ?? null, proposed.cpc_bid_micros);
  }
  if (request.kind === 'ad_group.set_status') {
    return proposed.ad_group && proposed.status
      ? null
      : 'it does not say which ad group, or to what';
  }
  if (request.kind === 'ad.set_status') {
    return proposed.existing_ad && proposed.status ? null : 'it does not say which ad, or to what';
  }
  if (request.kind === 'campaign.set_status' && proposed.status === undefined) {
    return 'it has no new status';
  }
  if (request.kind === 'campaign.remove' && proposed.remove !== true) {
    return 'it does not say to delete the campaign';
  }
  return null;
}
