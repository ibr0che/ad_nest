import type {
  BusinessProfile,
  BusinessProfileResponse,
  Campaign,
  PlanAdGroup,
  PlanBiddingStrategy,
  PlanChecks,
  PlanKeyword,
} from '@adnest/shared';
import { allowedFrom, checkAd } from '../ai/adCopyRules';
import { keywordTextProblem, negativeBlocks, normalizeKeywordText } from '../ai/keywords';
import { formatAmount } from '../metrics/attention';
import type { TrackingStatus } from '../metrics/accountSignals';

/*
 * The parts of a Search campaign plan that code decides, and the checks on the parts the AI
 * writes. Pure: no I/O. The AI never sets money, bidding or targeting.
 */

/** Google's monthly limit for an average daily budget (fact.budget.daily_average). */
export const DAYS_PER_MONTH = 30.4;
/** Ad groups kept per plan, and keywords per ad group. */
export const MAX_AD_GROUPS = 5;
export const MAX_KEYWORDS_PER_GROUP = 20;
export const MAX_NEGATIVES = 30;
/** A new campaign needs at least this share of the monthly budget left over. */
const MIN_REMAINING_SHARE = 0.1;
/** Below this a daily budget is too small to plan with (in micros: one unit). */
const MIN_DAILY_MICROS = 1_000_000;
/** Conversions over 30 days before a target cost per conversion is suggested. */
export const TARGET_CPA_CONVERSIONS = 30;
/** Conversions over 30 days below which a target is never set. */
const FEW_CONVERSIONS = 15;
const MICROS_PER_CENT = 10_000;

const money = (micros: number, currency: string) => formatAmount(micros, currency);

export type BudgetDecision = { daily_budget_micros: number | null; currency: string; why: string };

/**
 * The new campaign's daily budget: what is left of the owner's monthly budget after the
 * switched-on campaigns, spread over a month. Unknown when the monthly budget is.
 */
export function decideBudget(
  profile: BusinessProfile | null,
  campaigns: Campaign[],
): BudgetDecision {
  const currency = profile?.currency ?? campaigns[0]?.currency ?? 'USD';
  const monthly = profile?.monthly_ad_budget_micros ?? null;
  if (monthly === null) {
    return {
      daily_budget_micros: null,
      currency,
      why: 'Your monthly ad budget is not known yet, so AdNest has not set one. Add it in Settings, under Business.',
    };
  }
  const existing = Math.round(
    campaigns
      .filter(
        (c) =>
          c.source === 'google_ads' &&
          c.status === 'enabled' &&
          c.daily_budget_micros !== null &&
          c.currency === currency,
      )
      .reduce((sum, c) => sum + c.daily_budget_micros!, 0) * DAYS_PER_MONTH,
  );
  const remaining = monthly - existing;
  if (remaining < monthly * MIN_REMAINING_SHARE) {
    return {
      daily_budget_micros: null,
      currency,
      why: `Your switched-on campaigns can already spend about ${money(existing, currency)} a month of your ${money(monthly, currency)} budget, so there is no room for another campaign without lowering one.`,
    };
  }
  const daily = Math.floor(remaining / DAYS_PER_MONTH / MICROS_PER_CENT) * MICROS_PER_CENT;
  if (daily < MIN_DAILY_MICROS) {
    return {
      daily_budget_micros: null,
      currency,
      why: 'What is left of your monthly budget is too small for a daily budget.',
    };
  }
  const already =
    existing > 0
      ? `; your switched-on campaigns can spend about ${money(existing, currency)} of it, so this campaign gets the rest`
      : '';
  return {
    daily_budget_micros: daily,
    currency,
    why: `Your monthly budget is ${money(monthly, currency)}${already}: about ${money(daily, currency)} a day. Google may spend up to twice that on a busy day, but not more than 30.4 times it in a month.`,
  };
}

export type BiddingDecision = {
  strategy: PlanBiddingStrategy;
  target_cpa_micros: number | null;
  why: string;
};

/**
 * The bid strategy, from what the account can measure (strategy.bidding.choose_by_history):
 * never the most advanced one by default.
 */
export function decideBidding(input: {
  tracking: TrackingStatus | null;
  conversions30d: number;
  cost30dMicros: number;
  currency: string;
}): BiddingDecision {
  if (input.tracking !== 'recording') {
    return {
      strategy: 'maximize_clicks',
      target_cpa_micros: null,
      why:
        input.tracking === null
          ? 'AdNest cannot see whether conversion tracking works, so the plan bids for clicks. Once tracking records sales or leads, bidding for conversions can be considered.'
          : 'Conversion tracking does not record results yet, so bidding for conversions would have nothing to learn from. The plan bids for clicks until it does.',
    };
  }
  if (input.conversions30d >= TARGET_CPA_CONVERSIONS && input.conversions30d > 0) {
    const cpa =
      Math.round(input.cost30dMicros / input.conversions30d / MICROS_PER_CENT) * MICROS_PER_CENT;
    return {
      strategy: 'target_cpa',
      target_cpa_micros: cpa,
      why: `The account had ${input.conversions30d} conversions in the last 30 days at about ${money(cpa, input.currency)} each, steady enough for a target. The target starts at that cost.`,
    };
  }
  return {
    strategy: 'maximize_conversions',
    target_cpa_micros: null,
    why:
      input.conversions30d < FEW_CONVERSIONS
        ? `Tracking works, but the account had only ${input.conversions30d} conversions in the last 30 days: too few for a target. Google aims for as many conversions as the budget allows.`
        : `The account had ${input.conversions30d} conversions in the last 30 days: enough for automatic bidding, not yet for a fixed target (AdNest waits for about ${TARGET_CPA_CONVERSIONS}).`,
  };
}

/** What the AI answers with. Loose: every rule is checked afterwards in code. */
export type ModelPlan = {
  name: string;
  summary: string;
  assumptions: string[];
  negative_keywords: Array<{ text: string; match_type: string }>;
  ad_groups: Array<{
    name: string;
    theme: string;
    keywords: Array<{ text: string; match_type: string }>;
    negative_keywords: Array<{ text: string; match_type: string }>;
    headlines: string[];
    descriptions: string[];
    path1: string | null;
    path2: string | null;
  }>;
};

/**
 * A keyword written in Google's notation: "[running shoes]" is exact, "\"running shoes\"" is
 * phrase. Returns the text without one wrapping pair, and the match type it stood for.
 */
export function unwrapKeyword(raw: string): {
  text: string;
  wrapped: 'exact' | 'phrase' | null;
} {
  const text = raw.trim();
  const exact = /^\[([^[\]"]+)\]$/.exec(text);
  if (exact) return { text: exact[1]!, wrapped: 'exact' };
  const phrase = /^["“”]([^[\]"“”]+)["“”]$/.exec(text);
  if (phrase) return { text: phrase[1]!, wrapped: 'phrase' };
  return { text: raw, wrapped: null };
}

const cleanName = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Keeps what passes AdNest's checks from the AI's plan: keyword text and match types (exact
 * and phrase only), no keyword twice, negatives that never block the plan's own keywords,
 * and ads that pass the same copy checks as ad ideas. Says what was dropped.
 */
export function checkModelPlan(
  model: ModelPlan,
  allowedTexts: Array<string | null | undefined>,
): {
  name: string;
  adGroups: PlanAdGroup[];
  negatives: PlanKeyword[];
  dropped: string[];
} {
  const dropped: string[] = [];
  const allowed = allowedFrom(allowedTexts);
  const seen = new Set<string>();
  const keyword = (
    raw: { text: string; match_type: string },
    where: string,
  ): PlanKeyword | null => {
    // Models often write Google's own notation: [exact] and "phrase". One wrapping pair is
    // taken as the match type and removed; anything else odd is still refused below.
    const { text, wrapped } = unwrapKeyword(raw.text);
    const problem = keywordTextProblem(text);
    if (problem) {
      dropped.push(`${where} "${raw.text.slice(0, 60)}": ${problem}`);
      return null;
    }
    const match = wrapped ?? raw.match_type?.toLowerCase();
    if (match !== 'exact' && match !== 'phrase') {
      dropped.push(`${where} "${text.slice(0, 60)}": only exact and phrase match are used`);
      return null;
    }
    return { text: normalizeKeywordText(text), match_type: match };
  };

  const adGroups: PlanAdGroup[] = [];
  /** Each kept group with the negatives the AI gave it, checked once every keyword is known. */
  const groupNegatives: Array<{ group: PlanAdGroup; raw: ModelPlan['negative_keywords'] }> = [];
  for (const group of model.ad_groups) {
    const name = cleanName(group.name, 100);
    if (!name) {
      dropped.push('an ad group without a name');
      continue;
    }
    if (adGroups.length >= MAX_AD_GROUPS) {
      dropped.push(`ad group "${name}": more than ${MAX_AD_GROUPS} ad groups`);
      continue;
    }
    const keywords: PlanKeyword[] = [];
    for (const raw of group.keywords) {
      const checked = keyword(raw, 'keyword');
      if (!checked) continue;
      const key = `${checked.match_type}|${checked.text}`;
      if (seen.has(key)) {
        dropped.push(`keyword "${checked.text}": already in the plan`);
        continue;
      }
      if (keywords.length >= MAX_KEYWORDS_PER_GROUP) {
        dropped.push(`keyword "${checked.text}": over ${MAX_KEYWORDS_PER_GROUP} in one ad group`);
        continue;
      }
      seen.add(key);
      keywords.push(checked);
    }
    if (keywords.length === 0) {
      dropped.push(`ad group "${name}": none of its keywords passed the checks`);
      continue;
    }
    const ad = checkAd(group, allowed);
    let planAd: PlanAdGroup['ad'] = null;
    if ('refused' in ad) dropped.push(`the ad for "${name}": ${ad.refused}`);
    else {
      for (const why of ad.dropped) dropped.push(`in the ad for "${name}", ${why}`);
      planAd = {
        headlines: ad.headlines,
        descriptions: ad.descriptions,
        path1: ad.path1,
        path2: ad.path2,
      };
    }
    const kept: PlanAdGroup = {
      name,
      theme: cleanName(group.theme, 200),
      keywords,
      negative_keywords: [],
      ad: planAd,
    };
    adGroups.push(kept);
    groupNegatives.push({ group: kept, raw: group.negative_keywords });
  }

  const allKeywords = adGroups.flatMap((group) => group.keywords.map((k) => k.text));
  const negative = (raw: { text: string; match_type: string }, where: string) => {
    const checked = keyword(raw, where);
    if (!checked) return null;
    const blocked = allKeywords.find((text) => negativeBlocks(checked, text));
    if (blocked) {
      dropped.push(`${where} "${checked.text}": it would block the plan's keyword "${blocked}"`);
      return null;
    }
    return checked;
  };
  const negatives: PlanKeyword[] = [];
  const negativeKeys = new Set<string>();
  for (const raw of model.negative_keywords) {
    const checked = negative(raw, 'negative keyword');
    if (!checked || negativeKeys.has(checked.text)) continue;
    if (negatives.length >= MAX_NEGATIVES) {
      dropped.push(`negative keyword "${checked.text}": over ${MAX_NEGATIVES}`);
      continue;
    }
    negativeKeys.add(checked.text);
    negatives.push(checked);
  }
  for (const { group, raw: list } of groupNegatives) {
    for (const raw of list) {
      const checked = negative(raw, `negative keyword in "${group.name}"`);
      if (checked && !group.negative_keywords.some((n) => n.text === checked.text)) {
        group.negative_keywords.push(checked);
      }
    }
  }

  return {
    name: cleanName(model.name, 120) || 'New Search campaign',
    adGroups,
    negatives,
    dropped,
  };
}

/** The checks shown with a plan: launch requirements, confidence and risk, worked out in code. */
export function planChecks(input: {
  googleAdsConnected: boolean;
  tracking: TrackingStatus | null;
  conversions30d: number;
  locations: string[];
  budget: BudgetDecision;
  monthlyBudgetMicros: number | null;
  finalUrl: string | null;
  finalUrlBuilt: boolean;
  adGroups: PlanAdGroup[];
  missing: BusinessProfileResponse['missing'];
  dropped: string[];
  assumptions: string[];
}): PlanChecks {
  const recording = input.tracking === 'recording';
  const complete =
    input.adGroups.length > 0 &&
    input.adGroups.every((group) => group.keywords.length > 0 && group.ad !== null);
  const launch_requirements = [
    {
      what: 'Google Ads connected',
      done: input.googleAdsConnected,
      why: 'The campaign would be created in your Google Ads account.',
    },
    {
      what: 'Conversion tracking records results',
      done: recording,
      why: recording
        ? 'Sales or leads from the ads can be counted.'
        : 'Without it, nobody can tell whether the campaign brings sales or leads. Verify it before launching.',
    },
    {
      what: 'Where to show the ads',
      done: input.locations.length > 0,
      why:
        input.locations.length > 0
          ? `Ads would show in ${input.locations.join(', ')}.`
          : 'No locations are known: add where you sell or serve in Settings, under Business.',
    },
    {
      what: 'A daily budget',
      done: input.budget.daily_budget_micros !== null,
      why: input.budget.why,
    },
    {
      what: 'A page for the ads to lead to',
      done: input.finalUrl !== null,
      why: input.finalUrl
        ? input.finalUrlBuilt
          ? `${input.finalUrl} (built by AdNest from your store's address; check it opens).`
          : input.finalUrl
        : 'AdNest knows no page for these ads yet: add your website in Settings, under Business.',
    },
    {
      what: 'Every ad group has keywords and an ad',
      done: complete,
      why: complete
        ? `${input.adGroups.length} ad group${input.adGroups.length === 1 ? '' : 's'} ready to review.`
        : 'Some ad groups lost their ad in AdNest’s checks; write the plan again or fix them before launch.',
    },
  ];

  const warnings: string[] = [];
  if (input.dropped.length > 0) {
    warnings.push(
      `AdNest removed ${input.dropped.length} part${input.dropped.length === 1 ? '' : 's'} of the AI's answer that broke its rules (listed below).`,
    );
  }

  const confidence_reasons: string[] = [];
  if (!recording) confidence_reasons.push('conversion tracking does not record results yet');
  if (recording && input.conversions30d < FEW_CONVERSIONS) {
    confidence_reasons.push(
      `only ${input.conversions30d} conversions in the last 30 days to learn from`,
    );
  }
  if (input.missing.length > 0) {
    confidence_reasons.push(
      `${input.missing.length} business answer${input.missing.length === 1 ? ' is' : 's are'} missing`,
    );
  }
  if (!complete) confidence_reasons.push('not every ad group is complete');
  const confidence =
    confidence_reasons.length === 0 ? 'high' : confidence_reasons.length <= 1 ? 'medium' : 'low';
  if (confidence === 'high')
    confidence_reasons.push(
      'tracking works, there is history to learn from and the business profile is complete',
    );

  const risk_reasons: string[] = [];
  let level = 1;
  const daily = input.budget.daily_budget_micros;
  if (daily !== null && input.monthlyBudgetMicros) {
    const share = (daily * DAYS_PER_MONTH) / input.monthlyBudgetMicros;
    if (share > 0.5) {
      level = 2;
      risk_reasons.push('the campaign could spend more than half of your monthly budget');
    } else if (share <= 0.2) {
      level = 0;
      risk_reasons.push('the campaign could spend at most a fifth of your monthly budget');
    } else risk_reasons.push('the campaign could spend a moderate share of your monthly budget');
  } else risk_reasons.push('the budget is not known yet');
  if (!recording) {
    level = Math.min(2, level + 1);
    risk_reasons.push('money would be spent without results being measured');
  }

  return {
    launch_requirements,
    missing_information: input.missing.map(({ field, why }) => ({ field, why })),
    assumptions: input.assumptions,
    warnings,
    dropped: input.dropped,
    confidence,
    confidence_reasons,
    risk_level: (['low', 'medium', 'high'] as const)[level]!,
    risk_reasons,
  };
}
