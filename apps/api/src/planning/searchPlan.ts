import { AWARENESS_TARGET } from '@adnest/shared';
import type {
  BusinessProfile,
  BusinessProfileResponse,
  Campaign,
  NoTrackingObjective,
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

/**
 * Why a campaign set up without conversion tracking bids as it does: the objective decides
 * the strategy (`OBJECTIVE_BIDDING`), never the account's history.
 */
export function noTrackingBiddingWhy(
  objective: NoTrackingObjective,
  ceilingMicros: number | null,
  currency: string,
): string {
  if (objective === 'traffic') {
    return 'You set this campaign up for traffic, without conversion tracking: it bids for as many clicks as the budget allows (Maximize clicks).';
  }
  const share = AWARENESS_TARGET.fraction_micros / 10_000;
  return `You set this campaign up for awareness, without conversion tracking: Google aims to show its ads at the top of the search results in ${share}% of the searches they can show in (Target impression share)${
    ceilingMicros === null
      ? ', and needs the highest amount you will pay for a click.'
      : `, paying at most ${money(ceilingMicros, currency)} for a click.`
  }`;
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

/** The Flight Plan words the AI writes; loose, like `ModelPlan`. */
export type ModelFlightWords = {
  business_outcome: string;
  negative_strategy: string;
  research_summary: string;
  keyword_themes: Array<{
    theme: string;
    why: string;
    ad_groups: string[];
    evidence_ids: string[];
  }>;
};

/** A figure, money or a percentage: the AI never writes one in a Flight Plan's words. */
export const FIGURE = /[0-9$€£%]/;
export const FLIGHT_LIMITS = {
  outcome: 300,
  negatives: 500,
  research: 1000,
  theme: 80,
  why: 300,
  themes: 8,
} as const;

/** Whole sentences without a figure, while they fit in `max`; undefined when none does. */
function figureFree(text: string, max: number): string | undefined {
  let out = '';
  for (const sentence of text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+/)) {
    if (!sentence || FIGURE.test(sentence)) continue;
    const next = out ? `${out} ${sentence}` : sentence;
    if (next.length > max) break;
    out = next;
  }
  return out || undefined;
}

/**
 * The AI's Flight Plan words, checked: sentences with a figure are dropped, lengths capped, and
 * a theme keeps only ad groups the plan has and evidence AdNest gave. A theme left with no ad
 * group is dropped. Empty results are left out.
 */
export function checkFlightWords(
  words: ModelFlightWords,
  known: { evidenceIds: Set<string>; adGroupNames: Set<string> },
) {
  // The model's spelling of an ad group may differ in case or spacing: keep the plan's own.
  const key = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();
  const planName = new Map([...known.adGroupNames].map((n) => [key(n), n]));
  const themes = words.keyword_themes
    .map((t) => ({
      theme: figureFree(t.theme, FLIGHT_LIMITS.theme),
      why: figureFree(t.why, FLIGHT_LIMITS.why) ?? '',
      ad_groups: [
        ...new Set(t.ad_groups.map((g) => planName.get(key(g))).filter((g): g is string => !!g)),
      ],
      evidence_ids: [...new Set(t.evidence_ids)].filter((id) => known.evidenceIds.has(id)),
    }))
    .filter((t): t is typeof t & { theme: string } => !!t.theme && t.ad_groups.length > 0)
    .slice(0, FLIGHT_LIMITS.themes);
  const out: {
    business_outcome?: string;
    negative_strategy?: string;
    research_summary?: string;
    keyword_themes?: typeof themes;
  } = {};
  const outcome = figureFree(words.business_outcome, FLIGHT_LIMITS.outcome);
  const negatives = figureFree(words.negative_strategy, FLIGHT_LIMITS.negatives);
  const research = figureFree(words.research_summary, FLIGHT_LIMITS.research);
  if (outcome) out.business_outcome = outcome;
  if (negatives) out.negative_strategy = negatives;
  if (research) out.research_summary = research;
  if (themes.length) out.keyword_themes = themes;
  return out;
}

/**
 * A kept ad group with no ad, fewer headlines or fewer keywords than this is sent back to the
 * AI once to be completed (Google's own minimum of 3 headlines makes a weak ad).
 */
export const COMPLETE_BELOW = { headlines: 6, keywords: 3 } as const;
/** What a completed ad group should have. */
export const WANTED = { headlines: 10, descriptions: 3, keywords: 8 } as const;

/** The AI's plan after the checks. */
export type CheckedPlan = {
  name: string;
  adGroups: PlanAdGroup[];
  negatives: PlanKeyword[];
  dropped: string[];
  /** For an ad group whose ad was refused: its lines that did pass, by ad group name. */
  partialAds: Record<string, { headlines: string[]; descriptions: string[] }>;
};

/** One keyword through the text and match-type checks; says why when it is dropped. */
function checkKeyword(
  raw: { text: string; match_type: string },
  where: string,
  dropped: string[],
): PlanKeyword | null {
  // Models often write Google's own notation: [exact] and "phrase". One wrapping pair is
  // taken as the match type and removed; anything else odd is still refused below.
  const { text, wrapped } = unwrapKeyword(String(raw.text ?? ''));
  const problem = keywordTextProblem(text);
  if (problem) {
    dropped.push(`${where} "${String(raw.text ?? '').slice(0, 60)}": ${problem}`);
    return null;
  }
  const match = wrapped ?? raw.match_type?.toLowerCase();
  if (match !== 'exact' && match !== 'phrase') {
    dropped.push(`${where} "${text.slice(0, 60)}": only exact and phrase match are used`);
    return null;
  }
  return { text: normalizeKeywordText(text), match_type: match };
}

/** The lines with only the first one that has "!" (AdNest allows one in an ad). */
function oneExclamation(lines: { headlines: string[]; descriptions: string[] }): {
  lines: { headlines: string[]; descriptions: string[] };
  removed: string[];
} {
  const removed: string[] = [];
  let found = false;
  const keep = (line: string) => {
    if (!line.includes('!')) return true;
    if (!found) {
      found = true;
      return true;
    }
    removed.push(line);
    return false;
  };
  const headlines = lines.headlines.filter(keep);
  const descriptions = lines.descriptions.filter(keep);
  return { lines: { headlines, descriptions }, removed };
}

/**
 * Keeps what passes AdNest's checks from the AI's plan: keyword text and match types (exact
 * and phrase only), no keyword twice, negatives that never block the plan's own keywords,
 * and ads that pass the same copy checks as ad ideas. Says what was dropped.
 */
export function checkModelPlan(
  model: ModelPlan,
  allowedTexts: Array<string | null | undefined>,
): CheckedPlan {
  const dropped: string[] = [];
  const allowed = allowedFrom(allowedTexts);
  const seen = new Set<string>();
  const partialAds: CheckedPlan['partialAds'] = {};
  const keyword = (raw: { text: string; match_type: string }, where: string) =>
    checkKeyword(raw, where, dropped);

  const adGroups: PlanAdGroup[] = [];
  /** Each kept group with the negatives the AI gave it, checked once every keyword is known. */
  const groupNegatives: Array<{ group: PlanAdGroup; raw: ModelPlan['negative_keywords'] }> = [];
  for (const group of model.ad_groups) {
    let name = cleanName(group.name, 100);
    if (!name) {
      dropped.push('an ad group without a name');
      continue;
    }
    if (adGroups.length >= MAX_AD_GROUPS) {
      dropped.push(`ad group "${name}": more than ${MAX_AD_GROUPS} ad groups`);
      continue;
    }
    // Google Ads (and the creation check) refuses two ad groups with one name: the later one
    // gets a number, so the plan never fails on it.
    const taken = new Set(adGroups.map((g) => g.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) {
      let n = 2;
      while (taken.has(`${name.slice(0, 96)} ${n}`.toLowerCase())) n += 1;
      name = `${name.slice(0, 96)} ${n}`;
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
    let ad = checkAd(group, allowed);
    // Why each line was dropped, also for an ad that is refused: that is what left it short,
    // and what the AI is told when it is asked to complete the ad.
    const lineReasons = [...ad.dropped];
    if ('refused' in ad) {
      // More than one "!": the later lines with one are dropped and the rest judged again.
      const calm = oneExclamation(ad.kept);
      if (calm.removed.length > 0) {
        for (const line of calm.removed) {
          lineReasons.push(`description "${line.slice(0, 60)}": an ad may have only one "!"`);
        }
        const again = checkAd({ ...calm.lines, path1: group.path1, path2: group.path2 }, allowed);
        lineReasons.push(...again.dropped);
        ad = 'refused' in again ? { ...again, kept: calm.lines } : again;
      }
    }
    for (const why of lineReasons) dropped.push(`in the ad for "${name}", ${why}`);
    let planAd: PlanAdGroup['ad'] = null;
    if ('refused' in ad) {
      dropped.push(`the ad for "${name}": ${ad.refused}`);
      partialAds[name] = ad.kept;
    } else {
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
    partialAds,
  };
}

/** What the AI answers a request to complete a plan with: only the missing words. */
export type ModelRepair = {
  ad_groups: Array<{
    name: string;
    keywords: Array<{ text: string; match_type: string }>;
    headlines: string[];
    descriptions: string[];
  }>;
};

/** An ad group the checks left short, and how much is missing. */
export type PlanGap = {
  ad_group: string;
  theme: string;
  keywords: string[];
  kept_headlines: string[];
  kept_descriptions: string[];
  headlines_to_write: number;
  descriptions_to_write: number;
  keywords_to_write: number;
};

/**
 * The ad groups the checks left short: no ad, a thin ad or too few keywords. Empty for a plan
 * that came through whole, which is then never sent back to the AI.
 */
export function planGaps(checked: CheckedPlan): PlanGap[] {
  return checked.adGroups.flatMap((group) => {
    const lines = group.ad ?? checked.partialAds[group.name] ?? { headlines: [], descriptions: [] };
    const short =
      group.ad === null ||
      lines.headlines.length < COMPLETE_BELOW.headlines ||
      group.keywords.length < COMPLETE_BELOW.keywords;
    if (!short) return [];
    return [
      {
        ad_group: group.name,
        theme: group.theme,
        keywords: group.keywords.map((k) => k.text),
        kept_headlines: lines.headlines,
        kept_descriptions: lines.descriptions,
        headlines_to_write: Math.max(0, WANTED.headlines - lines.headlines.length),
        descriptions_to_write: Math.max(0, WANTED.descriptions - lines.descriptions.length),
        keywords_to_write: Math.max(0, WANTED.keywords - group.keywords.length),
      },
    ];
  });
}

/**
 * Completes the short ad groups with the AI's second answer, through the same checks as the
 * first: a new line or keyword that breaks a rule is dropped, never rewritten; lines that
 * already passed are kept as they are; ad groups that were whole are not touched. A keyword
 * one of the plan's negatives would block is not added.
 */
export function applyPlanRepair(
  checked: CheckedPlan,
  repair: ModelRepair,
  allowedTexts: Array<string | null | undefined>,
): CheckedPlan {
  const allowed = allowedFrom(allowedTexts);
  const dropped: string[] = [];
  const repaired = new Set<string>();
  const partialAds = { ...checked.partialAds };
  const gaps = new Map(planGaps(checked).map((gap) => [gap.ad_group.toLowerCase(), gap]));
  const seen = new Set(
    checked.adGroups.flatMap((g) => g.keywords.map((k) => `${k.match_type}|${k.text}`)),
  );
  const negatives = [...checked.negatives, ...checked.adGroups.flatMap((g) => g.negative_keywords)];

  const adGroups = checked.adGroups.map((group): PlanAdGroup => {
    const gap = gaps.get(group.name.toLowerCase());
    const extra = repair.ad_groups.find(
      (g) => cleanName(g.name, 100).toLowerCase() === group.name.toLowerCase(),
    );
    if (!gap || !extra) return group;

    const keywords = [...group.keywords];
    let room = Math.min(gap.keywords_to_write, MAX_KEYWORDS_PER_GROUP - keywords.length);
    for (const raw of extra.keywords) {
      if (room <= 0) break;
      const kept = checkKeyword(raw, 'keyword', dropped);
      if (!kept) continue;
      const key = `${kept.match_type}|${kept.text}`;
      if (seen.has(key)) {
        dropped.push(`keyword "${kept.text}": already in the plan`);
        continue;
      }
      const blocker = negatives.find((negative) => negativeBlocks(negative, kept.text));
      if (blocker) {
        dropped.push(
          `keyword "${kept.text}": the plan's negative keyword "${blocker.text}" would block it`,
        );
        continue;
      }
      seen.add(key);
      keywords.push(kept);
      room -= 1;
    }

    let ad = group.ad;
    if (ad === null || gap.headlines_to_write > 0 || gap.descriptions_to_write > 0) {
      const result = checkAd(
        {
          headlines: [
            ...gap.kept_headlines,
            ...(gap.headlines_to_write > 0 ? extra.headlines : []),
          ],
          descriptions: [
            ...gap.kept_descriptions,
            ...(gap.descriptions_to_write > 0 ? extra.descriptions : []),
          ],
          path1: ad?.path1 ?? null,
          path2: ad?.path2 ?? null,
        },
        allowed,
      );
      // More good lines than Google takes is not something that went wrong.
      for (const why of result.dropped) {
        if (!why.includes("over Google's")) dropped.push(`in the ad for "${group.name}", ${why}`);
      }
      if ('refused' in result) {
        // An ad that was already whole stays as it was.
        if (ad === null) partialAds[group.name] = oneExclamation(result.kept).lines;
      } else {
        ad = {
          headlines: result.headlines,
          descriptions: result.descriptions,
          path1: result.path1,
          path2: result.path2,
        };
        if (group.ad === null) repaired.add(group.name);
        delete partialAds[group.name];
      }
    }
    return { ...group, keywords, ad };
  });

  // An ad that was refused and is now whole is no longer something that was removed.
  const before = checked.dropped.filter(
    (why) => ![...repaired].some((name) => why.startsWith(`the ad for "${name}":`)),
  );
  return {
    ...checked,
    adGroups,
    dropped: [...new Set([...before, ...dropped])],
    partialAds,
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
  /**
   * Set when the owner set the plan up without conversion tracking: its objective, and
   * whether the highest amount per click that awareness bidding needs is still missing.
   */
  noTracking?: { objective: NoTrackingObjective | null; ceilingMissing: boolean } | null;
}): PlanChecks {
  const noTracking = input.noTracking ?? null;
  // Without conversion tracking the campaign is not judged by conversions, so tracking that
  // does not record lowers neither confidence nor raises risk.
  const recording = input.tracking === 'recording' || noTracking !== null;
  const complete =
    input.adGroups.length > 0 &&
    input.adGroups.every((group) => group.keywords.length > 0 && group.ad !== null);
  const launch_requirements = [
    {
      what: 'Google Ads connected',
      done: input.googleAdsConnected,
      why: 'The campaign would be created in your Google Ads account.',
    },
    noTracking
      ? {
          what: 'Conversion tracking',
          done: true,
          why: `Not used: you set this campaign up for ${noTracking.objective ?? 'traffic or awareness'}. AdNest reports its impressions, clicks, click rate, cost per click and spend instead of sales or leads.`,
        }
      : {
          what: 'Conversion tracking records results',
          done: recording,
          why: recording
            ? 'Sales or leads from the ads can be counted.'
            : 'Without it, nobody can tell whether the campaign brings sales or leads. Verify it before launching.',
        },
    ...(noTracking?.ceilingMissing
      ? [
          {
            what: 'The highest amount to pay for a click',
            done: false,
            why: 'Awareness bidding needs one: press Edit plan.',
          },
        ]
      : []),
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
  // Parts the checks removed only need the owner's eye when they left the plan short: a
  // whole plan is ready to approve as it is (what was removed stays listed with the plan).
  if (input.dropped.length > 0 && !complete) {
    warnings.push(
      `AdNest removed ${input.dropped.length} part${input.dropped.length === 1 ? '' : 's'} of the AI's answer that broke its rules (listed below), and the plan is not complete without them.`,
    );
  }

  const confidence_reasons: string[] = [];
  if (!recording) confidence_reasons.push('conversion tracking does not record results yet');
  if (recording && !noTracking && input.conversions30d < FEW_CONVERSIONS) {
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
      noTracking
        ? 'the plan is complete and the business profile is answered; results will be judged by clicks and views'
        : 'tracking works, there is history to learn from and the business profile is complete',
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
  if (noTracking) {
    risk_reasons.push('results are judged by clicks and views, not by sales or leads');
  } else if (!recording) {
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
