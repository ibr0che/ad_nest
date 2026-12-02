import type { AutopilotWriting, Capability } from '@adnest/shared';

/*
 * What Autopilot may write on its own, and when. Pure and deterministic: no I/O, and no
 * model has a say in it. Autopilot only ever writes (ad ideas, a campaign plan) and puts the
 * result in the owner's approval list; nothing here approves or applies anything, and
 * creating an ad or a campaign always needs an owner (autopilot/policy.ts).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Owner settings before any are saved: Autopilot writes nothing. */
export const DEFAULT_WRITING: AutopilotWriting = {
  write_ad_ideas: false,
  write_campaign_plans: false,
  write_followup_ads: false,
  max_idea_batches_per_week: 2,
  max_plans_per_week: 1,
};

/** Figures older than this say too little about now to write from. */
export const WRITER_MAX_DATA_AGE_MS = DAY_MS;
/** A campaign AdNest created gets a second ad once it has run this long and been seen this often. */
export const FOLLOWUP_MIN_DAYS = 14;
export const FOLLOWUP_MIN_IMPRESSIONS = 200;
/** A product gets no second automatic plan within this many days, whatever became of the first. */
export const PLAN_REPEAT_DAYS = 30;

const IDEA_CAPABILITIES: Capability[] = ['CREATIVE_STUDIO', 'GOOGLE_ADS_WRITE'];
const PLAN_CAPABILITIES: Capability[] = [
  'CAMPAIGN_PLANNING',
  'CAMPAIGN_CREATION',
  'GOOGLE_ADS_WRITE',
];

export type WriterFacts = {
  /** Autopilot is switched on and the plan includes it. */
  autopilotOn: boolean;
  writing: AutopilotWriting;
  capabilities: ReadonlySet<Capability>;
  googleAdsConnected: boolean;
  /** How old the newest synced campaign figures are; null when there are no campaigns. */
  figuresAgeMs: number | null;
  /** Ad-idea batches and campaign plans Autopilot wrote in the last seven days. */
  ideaBatchesThisWeek: number;
  plansThisWeek: number;
  /** A request for an ad, or for a campaign, that Autopilot made is still waiting. */
  adWaiting: boolean;
  planWaiting: boolean;
  /** Running campaigns whose click rate fell (rules/creativeSignals.ts), worst first. */
  freshIdeas: Array<{ campaign_id: string; campaign_name: string; change_pct: number }>;
  /** Products that sell and that no campaign advertises, best seller first. */
  bestSellers: Array<{ product_id: string; title: string; units_sold: number }>;
  /** Campaigns AdNest created that have run long enough for a second ad. */
  followUps: Array<{ campaign_id: string; campaign_name: string }>;
};

export type WriterChoice =
  | { kind: 'ad_ideas'; campaign_id: string; campaign_name: string; reason: string }
  | { kind: 'campaign_plan'; product_id: string; title: string; reason: string }
  | { kind: 'none'; why: string };

const has = (facts: WriterFacts, needed: Capability[]) =>
  needed.every((capability) => facts.capabilities.has(capability));

/**
 * The one piece of writing Autopilot does now, or none and why. At most one per run, so a
 * sync never sets off more than one AI call, and each kind stops at the owner's weekly number
 * and while an earlier one still waits for a decision.
 */
export function chooseWork(facts: WriterFacts): WriterChoice {
  const none = (why: string): WriterChoice => ({ kind: 'none', why });
  if (!facts.autopilotOn) return none('Autopilot is off or not in the plan');
  const { writing } = facts;
  if (!writing.write_ad_ideas && !writing.write_campaign_plans && !writing.write_followup_ads) {
    return none('the owner has not asked Autopilot to write anything');
  }
  if (!facts.googleAdsConnected) return none('Google Ads is not connected');
  if (facts.figuresAgeMs === null) return none('there are no campaigns to judge from');
  if (facts.figuresAgeMs > WRITER_MAX_DATA_AGE_MS)
    return none('the figures are more than a day old');

  const ideasOpen =
    has(facts, IDEA_CAPABILITIES) &&
    !facts.adWaiting &&
    facts.ideaBatchesThisWeek < writing.max_idea_batches_per_week;
  const plansOpen =
    has(facts, PLAN_CAPABILITIES) &&
    !facts.planWaiting &&
    facts.plansThisWeek < writing.max_plans_per_week;

  // A running campaign that is getting worse comes first: it is costing money now.
  const fresh = facts.freshIdeas[0];
  if (writing.write_ad_ideas && ideasOpen && fresh) {
    return {
      kind: 'ad_ideas',
      campaign_id: fresh.campaign_id,
      campaign_name: fresh.campaign_name,
      reason: `Written by Autopilot because the click rate of ${fresh.campaign_name} fell ${Math.abs(fresh.change_pct)}% against the week before.`,
    };
  }
  const seller = facts.bestSellers[0];
  if (writing.write_campaign_plans && plansOpen && seller) {
    return {
      kind: 'campaign_plan',
      product_id: seller.product_id,
      title: seller.title,
      reason: `Written by Autopilot because ${seller.title} sold ${seller.units_sold} in the last 30 days and no campaign advertises it.`,
    };
  }
  const followUp = facts.followUps[0];
  if (writing.write_followup_ads && ideasOpen && followUp) {
    return {
      kind: 'ad_ideas',
      campaign_id: followUp.campaign_id,
      campaign_name: followUp.campaign_name,
      reason: `Written by Autopilot as a second ad for ${followUp.campaign_name}, which AdNest created and has now run for at least ${FOLLOWUP_MIN_DAYS} days.`,
    };
  }
  return none('nothing to write, or the weekly number is reached, or an earlier one still waits');
}
