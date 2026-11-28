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
import { adTextLength } from '../ai/adCopyRules';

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
  | { kind: 'campaign.set_status'; status: 'enabled' | 'paused' };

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
  }: {
    pending: ApprovalRequest[];
    source: ApprovalRequest['source'];
    now?: number;
    /**
     * The campaign's clicks over the last CHANGE_LIMITS.minDataDays complete days, from the
     * stored daily figures. Needed for an AI budget change; missing counts as none.
     */
    recentClicks?: number;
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
  const unique = (lines: string[]) => new Set(lines.map((l) => l.trim().toLowerCase())).size;
  if (!/^\d{1,20}$/.test(ad.ad_group_id)) return 'it names no valid ad group';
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
  if (!/^https?:\/\/[^\s]+$/.test(ad.final_url) || ad.final_url.length > 2048) {
    return 'it has no valid final URL';
  }
  return null;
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
  if (request.kind === 'campaign.set_daily_budget') {
    if (proposed.daily_budget_micros === undefined) return 'it has no new daily budget';
    return budgetChangeProblem(previous.daily_budget_micros, proposed.daily_budget_micros);
  }
  if (request.kind === 'keyword.set_bid') {
    if (proposed.cpc_bid_micros === undefined) return 'it has no new bid';
    return bidChangeProblem(previous.cpc_bid_micros ?? null, proposed.cpc_bid_micros);
  }
  if (request.kind === 'campaign.set_status' && proposed.status === undefined) {
    return 'it has no new status';
  }
  return null;
}
