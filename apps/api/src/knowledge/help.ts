import type { Logger } from 'pino';
import { AiError, type AiClient, type HelpAnswer } from '../lib/ai';

/**
 * Whether the owner's words read as a question, the only requests looked up in Google Ads
 * Help. The search model still answers NONE for questions about the owner's own figures.
 */
export function isQuestion(text: string): boolean {
  return (
    /\?\s*$/.test(text) ||
    /^\s*(how|where|what|why|when|which|who|can|could|do|does|is|are|should|explain|tell me)\b/i.test(
      text,
    )
  );
}

/**
 * Looks a question up in Google Ads Help, for the chat to answer from Google's current pages.
 * Null when the client has no help search, the words are not a question, or anything fails:
 * the chat then answers from AdNest's own knowledge alone.
 * shortcut: the search call's cost is not in `ai_runs` (about $0.01 a question); record it
 * if owners' questions become a noticeable part of the AI bill.
 */
export async function lookUpHelp(
  ai: AiClient | null,
  logger: Pick<Logger, 'warn'>,
  question: string | null,
): Promise<HelpAnswer | null> {
  if (!ai?.helpSearch || !question || !isQuestion(question)) return null;
  try {
    return await ai.helpSearch.search(question);
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
    logger.warn({ failure: error.failure }, `Google Ads Help lookup failed: ${error.message}`);
    return null;
  }
}
