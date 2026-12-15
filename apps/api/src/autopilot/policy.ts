import {
  AUTOPILOT_MAX_CHANGE_PCT,
  MAX_CHANGE_PCT,
  type ApprovalRequest,
  type AutopilotRecord,
  type AutopilotRemoval,
  type AutopilotSettings,
  type Campaign,
} from '@adnest/shared';

import { WASTE_RULE } from '../rules/wastefulCampaigns';
import type { RemovalStanding } from '../services/campaignRemoval';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What Autopilot may do when the owner allows it. Everything else needs an owner. */
export const AUTOMATIC_ACTIONS = [
  'Lower a campaign’s daily budget that AdNest’s rules or the AI proposed, within your limit',
  'Raise a campaign’s daily budget that the AI proposed, within your limit and your daily spend ceiling',
  'Write ad ideas and campaign plans and send them for your approval (it never approves them itself)',
  `Delete a running campaign that spent money on at least ${WASTE_RULE.minClicks} clicks over ${WASTE_RULE.days} days and brought no conversions while tracking was recording: only if you switch that on, at most one a day, and permanent in Google Ads`,
] as const;

/** Always decided by a person, whatever the settings. */
export const ALWAYS_NEED_APPROVAL = [
  'Changes a person proposed',
  'Budget changes larger than your limits, or over your daily spend ceiling',
  'More than one automatic change to the same campaign in a day',
  'Anything judged on figures more than a day old',
  'Pausing or switching on campaigns',
  'Deleting a campaign that does not meet AdNest’s rule for wasted money, or that a person asked to delete',
  'Creating or launching campaigns',
  'Keyword changes, negatives and bids',
  'New ads, and pausing or resuming ads or ad groups',
  'Bidding strategy, conversion tracking and targeting',
  'Shared budgets (AdNest never changes them)',
] as const;

/** Owner settings before any are saved: off. */
export const DEFAULT_SETTINGS: AutopilotSettings = {
  enabled: false,
  allow_budget_decrease: true,
  allow_budget_increase: false,
  max_increase_pct: 10,
  max_decrease_pct: 15,
  max_daily_spend_micros: null,
  updated_by: null,
  updated_at: null,
};

export type AutopilotContext = {
  /** The campaign as AdNest's synced copy has it now. */
  campaign: Campaign | null;
  /** Every switched-on campaign of the organization, for the daily spend ceiling. */
  enabledCampaigns: readonly Campaign[];
  /** When Autopilot last changed this campaign itself, if ever (ISO). */
  lastAutomaticChangeAt: string | null;
  now: number;
  /** For a deletion: the owner's settings, the rule's verdict now, and the last automatic one. */
  removal?: {
    settings: AutopilotRemoval;
    standing: RemovalStanding | null;
    /** When Autopilot last deleted any campaign of the organization, if ever (ISO). */
    lastAutomaticRemovalAt: string | null;
  };
};

export type AutopilotDecision =
  { automatic: true; record: AutopilotRecord } | { automatic: false; reason: string };

const no = (reason: string): AutopilotDecision => ({ automatic: false, reason });

/**
 * Pure and deterministic: whether Autopilot may apply this pending request by itself. The
 * model's words never reach here: only the request's kind, source and amounts, the owner's
 * settings and AdNest's synced copy. Whatever this allows still goes through the change
 * policy, the live-value check, a dry run and a read-back when it is applied.
 */
export function autopilotDecision(
  settings: AutopilotSettings,
  request: ApprovalRequest,
  context: AutopilotContext,
): AutopilotDecision {
  if (!settings.enabled) return no('Autopilot is off');
  if (request.status !== 'pending') return no('already decided');
  if (request.kind !== 'campaign.set_daily_budget' && request.kind !== 'campaign.remove') {
    return no('apart from allowed deletions, only budget changes are automatic');
  }
  if (request.source === 'person') return no('a person proposed it');
  // A risky suggestion whose second AI check disagreed, found too little data or could not
  // run: a person decides. An agreeing check only removes this one reason to wait.
  if (request.ai_review?.requires_human_review) {
    return no('its second AI check asked for a person to decide');
  }

  const campaign = context.campaign;
  if (!campaign || campaign.status === 'removed') return no('the campaign is gone');
  if (context.now - Date.parse(campaign.synced_at) > DAY_MS) {
    return no('the campaign’s figures are more than a day old');
  }
  if (
    context.lastAutomaticChangeAt &&
    context.now - Date.parse(context.lastAutomaticChangeAt) < DAY_MS
  ) {
    return no('Autopilot already changed this campaign today');
  }

  if (request.kind === 'campaign.remove') {
    const removal = context.removal;
    if (!removal?.settings.remove_wasteful_campaigns) {
      return no('automatic deletion is not switched on');
    }
    if (request.proposed.remove !== true) return no('it does not say to delete');
    // Judged again now, by code, on the figures as they are: never on the proposal's words.
    const standing = removal.standing;
    if (!standing) return no('the campaign could not be judged');
    if (standing.problem !== null || !standing.verdict.wasteful) {
      return no(standing.problem ?? 'it does not meet the rule for wasted money');
    }
    if (
      removal.lastAutomaticRemovalAt &&
      context.now - Date.parse(removal.lastAutomaticRemovalAt) < DAY_MS
    ) {
      return no('Autopilot already deleted a campaign today');
    }
    const { figures } = standing.verdict;
    return {
      automatic: true,
      record: {
        action: 'remove',
        days: figures.days,
        clicks: figures.clicks,
        cost_micros: figures.cost_micros,
        conversions: figures.conversions,
        only_adnest_campaigns: removal.settings.only_adnest_campaigns,
      },
    };
  }

  const before = request.previous.daily_budget_micros;
  const after = request.proposed.daily_budget_micros;
  if (before === null || before <= 0 || after === undefined) return no('no budget to compare');
  // The campaign changed since the proposal: an owner should look again.
  if (campaign.daily_budget_micros !== before)
    return no('the budget changed since it was proposed');
  if (after === before) return no('nothing would change');

  const changePct = Math.round(((after - before) / before) * 1000) / 10;
  const direction = after > before ? 'increase' : 'decrease';
  const hardCap = Math.min(AUTOPILOT_MAX_CHANGE_PCT, MAX_CHANGE_PCT);
  const limitPct = Math.min(
    direction === 'increase' ? settings.max_increase_pct : settings.max_decrease_pct,
    hardCap,
  );
  if (direction === 'decrease' && !settings.allow_budget_decrease) {
    return no('automatic budget cuts are not allowed');
  }
  if (direction === 'increase' && !settings.allow_budget_increase) {
    return no('automatic budget raises are not allowed');
  }
  if (Math.abs(changePct) > limitPct) {
    return no(`a ${Math.abs(changePct)}% change is over the ${limitPct}% limit`);
  }

  let spendAfter: number | null = null;
  if (direction === 'increase') {
    if (settings.max_daily_spend_micros === null) return no('no daily spend ceiling is set');
    spendAfter =
      context.enabledCampaigns
        .filter((c) => c.id !== campaign.id)
        .reduce((sum, c) => sum + (c.daily_budget_micros ?? 0), 0) + after;
    if (spendAfter > settings.max_daily_spend_micros) {
      return no('it would take daily budgets over your daily spend ceiling');
    }
  }

  return {
    automatic: true,
    record: {
      direction,
      change_pct: changePct,
      limit_pct: limitPct,
      max_daily_spend_micros: settings.max_daily_spend_micros,
      daily_spend_after_micros: spendAfter,
    },
  };
}
