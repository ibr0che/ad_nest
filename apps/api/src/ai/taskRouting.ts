import type { AiTaskType } from '../lib/ai';

/**
 * Which model role a chat request or campaign review needs (lib/ai/models.ts). Plain rules
 * on the owner's words and the account's size, no model call: most requests stay ROUTINE.
 */

/** A full review of more campaigns than this is a large-account audit. */
export const LARGE_ACCOUNT_CAMPAIGNS = 10;

/**
 * Words that ask for strategy, structure or reasoning across the account. Ordinary
 * questions about one campaign or one figure ("why is CTR down?") match none of them.
 */
const COMPLEX_REQUEST_PATTERNS: readonly RegExp[] = [
  /\bstrateg(y|ies|ic)\b/i,
  /\b(build|set up|setup|create|design|plan|structure|restructure|reorganis[ez]e|rebuild)\b.{0,40}\b(account|campaigns|structure)\b/i,
  /\b(entire|whole|full|complete|overall)\s+(google ads\s+)?(account|strategy|setup|structure|plan|audit)\b/i,
  /\bbid(ding)?\s+strateg/i,
  /\b(divide|split|allocate|distribute|spread)\b.{0,30}\bbudget/i,
  /\bwhich products\b.{0,40}\b(advertis|promot|push|focus)/i,
  /\bacross\s+(multiple|several|many|all|my|the)\b.{0,20}\bcampaigns\b/i,
  /\battribution\b/i,
  /\b(scale|scaling)\b.{0,40}\b(margin|profit|budget|account)/i,
];

/** The task for one chat request (`request`) or a full review (`request` null). */
export function suggestionTask(request: string | null, campaignCount: number): AiTaskType {
  if (request === null) {
    return campaignCount > LARGE_ACCOUNT_CAMPAIGNS ? 'COMPLEX_ANALYSIS' : 'ROUTINE_ANALYSIS';
  }
  return COMPLEX_REQUEST_PATTERNS.some((pattern) => pattern.test(request))
    ? 'COMPLEX_ANALYSIS'
    : 'ROUTINE_ANALYSIS';
}
