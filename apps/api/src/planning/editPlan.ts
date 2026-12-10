import type {
  NoTrackingObjective,
  PlanAdGroup,
  PlanBiddingStrategy,
  PlanKeyword,
  SearchCampaignPlan,
  UpdateCampaignPlanInput,
} from '@adnest/shared';
import { OBJECTIVE_BIDDING, RSA_LIMITS } from '@adnest/shared';
import { allowedFrom, ownerLineCheck, pathProblem } from '../ai/adCopyRules';
import { keywordTextProblem, negativeBlocks, normalizeKeywordText } from '../ai/keywords';
import type { TrackingStatus } from '../metrics/accountSignals';

/*
 * Checking an owner's changes to a campaign plan. Pure. Google's limits, AdNest's keyword
 * rules and what the account's evidence allows for bidding are errors (nothing is saved);
 * AdNest's stricter fact rules on ad text are warnings, because the owner knows their own
 * business and decides.
 */

/** Conversions over 30 days before an owner may choose a target cost per conversion. */
export const MIN_CONVERSIONS_FOR_TARGET = 15;

export type EditFacts = {
  tracking: TrackingStatus | null;
  conversions30d: number;
  /** Texts whose numbers, capitals and shipping words ad lines may use without a warning. */
  facts: Array<string | null | undefined>;
};

export type EditResult =
  | {
      ok: true;
      changes: Omit<
        SearchCampaignPlan,
        'campaign_type' | 'goal' | 'currency' | 'languages' | 'networks' | 'summary' | 'budget_why'
      >;
      warnings: string[];
    }
  | { ok: false; errors: string[] };

/** Lines of the owner's own text join the facts: what they write about themselves is theirs. */
function keywordErrors(list: PlanKeyword[], where: string, errors: string[]): PlanKeyword[] {
  const kept: PlanKeyword[] = [];
  for (const keyword of list) {
    const problem = keywordTextProblem(keyword.text);
    if (problem) {
      errors.push(`${where} "${keyword.text.slice(0, 60)}": ${problem}`);
      continue;
    }
    const text = normalizeKeywordText(keyword.text);
    if (kept.some((k) => k.text === text && k.match_type === keyword.match_type)) continue;
    kept.push({ text, match_type: keyword.match_type });
  }
  return kept;
}

export function checkPlanEdit(input: UpdateCampaignPlanInput, facts: EditFacts): EditResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Conversion tracking: on unless the owner sets the campaign up without it, for traffic or
  // awareness. Then the objective decides the bidding, and nothing about conversions is kept.
  const trackingOn = input.conversion_tracking_enabled !== false;
  let strategy: PlanBiddingStrategy = input.bidding.strategy;
  let objective: NoTrackingObjective | null = null;
  let ceiling: number | null = null;
  if (!trackingOn) {
    if (!input.objective) {
      errors.push(
        'Choose what the campaign is for without conversion tracking: traffic or awareness.',
      );
    } else {
      objective = input.objective;
      strategy = OBJECTIVE_BIDDING[objective];
    }
    if (strategy === 'target_impression_share') {
      ceiling = input.bidding.cpc_bid_ceiling_micros ?? null;
      if (ceiling === null) {
        errors.push('Enter the highest amount to pay for a click: awareness bidding needs one.');
      } else if (input.daily_budget_micros !== null && ceiling > input.daily_budget_micros) {
        errors.push('The highest amount to pay for a click cannot be more than the daily budget.');
      }
    }
  } else if (strategy === 'target_impression_share') {
    errors.push(
      'Bidding to be seen at the top of the page is for campaigns without conversion tracking: choose "No conversion tracking" and Awareness.',
    );
  }

  // Bidding: what the account's evidence allows, whatever is chosen.
  const recording = facts.tracking === 'recording';
  if (trackingOn && strategy !== 'maximize_clicks' && !recording) {
    errors.push(
      'Bidding for conversions needs conversion tracking that records results; until it does, the campaign can only bid for clicks.',
    );
  }
  if (trackingOn && strategy === 'target_cpa') {
    if (facts.conversions30d < MIN_CONVERSIONS_FOR_TARGET) {
      errors.push(
        `A target cost per conversion needs at least ${MIN_CONVERSIONS_FOR_TARGET} conversions in the last 30 days; the account had ${facts.conversions30d}.`,
      );
    }
    if (input.bidding.target_cpa_micros === null) {
      errors.push('Enter the target cost per conversion.');
    }
  }
  const targetCpa = strategy === 'target_cpa' ? input.bidding.target_cpa_micros : null;

  // Keywords: AdNest's keyword rules, no keyword twice in the plan, at least one per group.
  const seen = new Map<string, string>();
  const adGroups: PlanAdGroup[] = input.ad_groups.map((group) => {
    const keywords = keywordErrors(group.keywords, `keyword in "${group.name}"`, errors);
    if (keywords.length === 0) errors.push(`Ad group "${group.name}" needs at least one keyword.`);
    for (const keyword of keywords) {
      const key = `${keyword.match_type}|${keyword.text}`;
      const other = seen.get(key);
      if (other !== undefined) {
        errors.push(`The keyword "${keyword.text}" is in both "${other}" and "${group.name}".`);
      } else seen.set(key, group.name);
    }
    return {
      name: group.name,
      theme: group.theme,
      keywords,
      negative_keywords: keywordErrors(
        group.negative_keywords,
        `negative keyword in "${group.name}"`,
        errors,
      ),
      ad: group.ad,
    };
  });
  const names = adGroups.map((g) => g.name.toLowerCase());
  if (new Set(names).size !== names.length) errors.push('Two ad groups have the same name.');
  const negatives = keywordErrors(input.negative_keywords, 'negative keyword', errors);

  // Negatives that would stop the plan's own keywords: a mistake, not a choice.
  const allKeywords = adGroups.flatMap((g) => g.keywords.map((k) => k.text));
  for (const negative of negatives) {
    const blocked = allKeywords.find((text) => negativeBlocks(negative, text));
    if (blocked)
      errors.push(`The negative keyword "${negative.text}" would block your keyword "${blocked}".`);
  }
  for (const group of adGroups) {
    for (const negative of group.negative_keywords) {
      const blocked = group.keywords.find((k) => negativeBlocks(negative, k.text));
      if (blocked) {
        errors.push(
          `In "${group.name}", the negative keyword "${negative.text}" would block "${blocked.text}".`,
        );
      }
    }
  }

  // Ads: Google's limits block; AdNest's fact rules warn.
  const allowed = allowedFrom([
    ...facts.facts,
    input.name,
    ...adGroups.map((g) => `${g.name} ${g.theme}`),
  ]);
  for (const group of adGroups) {
    const ad = group.ad;
    if (!ad) {
      warnings.push(`"${group.name}" has no ad yet; it needs one before launch.`);
      continue;
    }
    const where = `In the ad for "${group.name}"`;
    const counts: Array<[string[], 'headline' | 'description', number, number]> = [
      [ad.headlines, 'headline', RSA_LIMITS.minHeadlines, RSA_LIMITS.maxHeadlines],
      [ad.descriptions, 'description', RSA_LIMITS.minDescriptions, RSA_LIMITS.maxDescriptions],
    ];
    for (const [lines, kind, min, max] of counts) {
      if (lines.length < min || lines.length > max) {
        errors.push(`${where}, Google needs ${min} to ${max} ${kind}s; there are ${lines.length}.`);
      }
      const seenLines = new Set<string>();
      for (const line of lines) {
        const key = line.trim().toLowerCase();
        if (seenLines.has(key)) errors.push(`${where}, the ${kind} "${line}" is there twice.`);
        seenLines.add(key);
        const { error, warning } = ownerLineCheck(line, kind, allowed);
        if (error) errors.push(`${where}, the ${kind} "${line.slice(0, 60)}": ${error}.`);
        if (warning) warnings.push(`${where}, the ${kind} "${line.slice(0, 60)}": ${warning}.`);
      }
    }
    const exclamations = [...ad.headlines, ...ad.descriptions].join(' ').match(/!/g)?.length ?? 0;
    if (exclamations > 1)
      warnings.push(`${where}, there is more than one "!" (AdNest allows one per ad).`);
    for (const [path, label] of [
      [ad.path1, 'first display path'],
      [ad.path2, 'second display path'],
    ] as const) {
      const problem = path ? pathProblem(path) : null;
      if (problem) errors.push(`${where}, the ${label} "${path}": ${problem}.`);
    }
    if (ad.path2 && !ad.path1) errors.push(`${where}, a second display path needs a first.`);
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    warnings,
    changes: {
      name: input.name,
      daily_budget_micros: input.daily_budget_micros,
      // Undefined (left out of the stored JSON) when on, so a plan switched back to tracking
      // loses its objective and looks like one that never used the choice.
      conversion_tracking_enabled: trackingOn ? undefined : false,
      objective: trackingOn ? undefined : objective,
      bidding: {
        strategy,
        target_cpa_micros: targetCpa,
        ...(ceiling === null ? {} : { cpc_bid_ceiling_micros: ceiling }),
        why: '',
      },
      locations: input.locations,
      final_url: input.final_url,
      ad_groups: adGroups,
      negative_keywords: negatives,
    },
  };
}
