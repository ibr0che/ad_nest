import type { AiTaskType } from '../lib/ai';

/** A full review of more campaigns than this is a large-account audit. */
export const LARGE_ACCOUNT_CAMPAIGNS = 10;

/** Which model role a full campaign review needs (lib/ai/models.ts), from the account's size. */
export function suggestionTask(campaignCount: number): AiTaskType {
  return campaignCount > LARGE_ACCOUNT_CAMPAIGNS ? 'COMPLEX_ANALYSIS' : 'ROUTINE_ANALYSIS';
}
