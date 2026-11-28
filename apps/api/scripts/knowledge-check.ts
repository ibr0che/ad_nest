/**
 * Lists the Google facts in AdNest's knowledge (`src/knowledge/entries.ts`) whose official page
 * is due to be read again. Run with `pnpm --filter @adnest/api knowledge:check`. Reads no env
 * and calls nothing: someone reads each listed page, updates the entry's text if Google changed
 * it, and sets `last_checked` (and `retrieved_at` when the text changed) to that day.
 *
 * Exits with 1 when something is overdue, so it can run in CI as a reminder.
 */
import { KNOWLEDGE, overdueFacts } from '../src/knowledge';

const overdue = overdueFacts(new Date());
const facts = KNOWLEDGE.filter((entry) => entry.kind === 'google_fact').length;
const strategies = KNOWLEDGE.length - facts;

console.log(`AdNest knowledge: ${facts} Google facts, ${strategies} AdNest strategy entries.`);
if (overdue.length === 0) {
  console.log('Every Google fact is within its re-check period.');
} else {
  console.log(`${overdue.length} Google fact(s) are due to be checked again:`);
  for (const entry of overdue) console.log(`- ${entry.id} (due ${entry.due}): ${entry.url}`);
  process.exitCode = 1;
}
