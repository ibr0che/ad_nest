import type { KeywordMatchType } from '@adnest/shared';

/**
 * Keywords as the AI and the policy see them. Read from Google Ads when a suggestion is
 * asked for and never stored: a keyword change is checked against what Google says now.
 * Pure types and helpers; no I/O.
 */

/** A keyword in an ad group. `id` is how the model names it: ad group id ~ criterion id. */
export type AdKeyword = {
  id: string;
  /** The campaign's id at Google (`campaigns.external_id`). */
  campaign_external_id: string;
  ad_group_id: string;
  ad_group_name: string;
  criterion_id: string;
  text: string;
  match_type: KeywordMatchType;
  status: 'enabled' | 'paused';
  /** The bid in effect, whether set on the keyword or inherited. Null when Google gives none. */
  cpc_bid_micros: number | null;
  /** Whether the campaign bids by hand. Only then does a keyword's own bid have any effect. */
  manual_bidding: boolean;
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
};

export type AdGroupRef = { id: string; name: string; campaign_external_id: string };

export type NegativeKeyword = {
  campaign_external_id: string;
  text: string;
  match_type: KeywordMatchType;
};

/** What people actually searched for, over the last 30 days. */
export type SearchTerm = {
  campaign_external_id: string;
  term: string;
  clicks: number;
  cost_micros: number;
  conversions: number;
};

/** An existing responsive search ad. `id` is how the model names it: ad group id ~ ad id. */
export type ExistingAd = {
  id: string;
  campaign_external_id: string;
  ad_group_id: string;
  ad_group_name: string;
  ad_id: string;
  status: 'enabled' | 'paused';
  /** Google's Ad Strength (POOR, AVERAGE, GOOD, EXCELLENT, PENDING); null when not rated. */
  ad_strength: string | null;
  headlines: string[];
  descriptions: string[];
  /** The page the ad leads to; null when Google gave none. */
  final_url: string | null;
  /** The last 30 days. */
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
};

/** An ad group's status and last 30 days, read live from Google when the AI is asked. */
export type AdGroupState = {
  id: string;
  name: string;
  campaign_external_id: string;
  status: 'enabled' | 'paused';
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
};

export type KeywordContext = {
  keywords: AdKeyword[];
  adGroups: AdGroupRef[];
  negatives: NegativeKeyword[];
  searchTerms: SearchTerm[];
  /** Read from Google when the AI is asked; absent or empty when it could not be read. */
  ads?: ExistingAd[];
  adGroupStates?: AdGroupState[];
};

export const keywordId = (adGroupId: string, criterionId: string) => `${adGroupId}~${criterionId}`;

/** Google's own limits on a keyword's text. */
export const MAX_KEYWORD_LENGTH = 80;
export const MAX_KEYWORD_WORDS = 10;

/** How keyword text is compared: case and spacing do not make two keywords different. */
export function normalizeKeywordText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * What is wrong with a keyword's text, or null. Stricter than Google: only letters,
 * digits, spaces and a few common marks are let through, so nothing odd is ever sent.
 */
export function keywordTextProblem(text: string): string | null {
  const normalized = normalizeKeywordText(text);
  if (normalized.length === 0) return 'the keyword was empty';
  if (normalized.length > MAX_KEYWORD_LENGTH) {
    return `the keyword is longer than ${MAX_KEYWORD_LENGTH} characters`;
  }
  if (normalized.split(' ').length > MAX_KEYWORD_WORDS) {
    return `the keyword has more than ${MAX_KEYWORD_WORDS} words`;
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .'&/+#-]*$/u.test(normalized)) {
    return 'the keyword contains characters that are not allowed';
  }
  return null;
}

/** Whether a negative keyword would stop a keyword of your own from showing. */
export function negativeBlocks(
  negative: { text: string; match_type: KeywordMatchType },
  keywordText: string,
): boolean {
  const blocked = normalizeKeywordText(negative.text);
  const keyword = normalizeKeywordText(keywordText);
  if (negative.match_type === 'exact') return keyword === blocked;
  // Phrase (and broad, treated as strictly): the words appear together, in order.
  return ` ${keyword} `.includes(` ${blocked} `);
}
