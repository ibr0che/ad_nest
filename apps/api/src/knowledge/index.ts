import { KNOWLEDGE_ENTRIES } from './entries';
import { knowledgeEntrySchema, type KnowledgeEntry, type KnowledgeSignal } from './types';

export type { KnowledgeEntry, KnowledgeSignal } from './types';

/** Every entry, checked against the schema once at start-up (a bad entry stops the server). */
export const KNOWLEDGE: readonly KnowledgeEntry[] = Object.freeze(
  KNOWLEDGE_ENTRIES.map((entry) => knowledgeEntrySchema.parse(entry)),
);

/** Most entries one request is given; keeps prompts small. */
export const MAX_ENTRIES_PER_REQUEST = 8;

/**
 * What a matching phrase and closeness in meaning are worth. An entry really about the question
 * (similarity above 0.5) beats one that only shares a common word such as "ads"; two matching
 * phrases still beat any closeness. Signals only order what is left.
 */
const TRIGGER_POINTS = 100;
const SIMILARITY_POINTS = 200;

const normalise = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim()} `;

/** How many of an entry's trigger phrases appear as whole words in the text. */
function triggerHits(entry: KnowledgeEntry, text: string): number {
  return entry.triggers.filter((trigger) => text.includes(normalise(trigger))).length;
}

/**
 * The entries one request gets, most relevant first. Deterministic and pure: the same words and
 * signals always give the same entries. Entries matching the owner's words come first (more
 * matching phrases first, and those close in meaning when `similarity` from
 * `knowledge/search.ts` is given), then entries matching the account's signals, then `always` ones;
 * ties keep the order of `entries.ts`. Google facts that a chosen strategy rests on are not
 * pulled in automatically: each entry stands on its own.
 */
export function selectKnowledge(
  input: {
    request?: string | null;
    signals: ReadonlySet<KnowledgeSignal>;
    /** Closeness in meaning by entry id; entries not in it count as unrelated. */
    similarity?: ReadonlyMap<string, number>;
  },
  entries: readonly KnowledgeEntry[] = KNOWLEDGE,
  limit = MAX_ENTRIES_PER_REQUEST,
): KnowledgeEntry[] {
  const text = input.request ? normalise(input.request) : '';
  const scored = entries.map((entry, index) => {
    const hits = text ? triggerHits(entry, text) : 0;
    const signalled = entry.signals.some(
      (signal) => signal !== 'always' && input.signals.has(signal),
    );
    const always = entry.signals.includes('always');
    const score =
      hits * TRIGGER_POINTS +
      (input.similarity?.get(entry.id) ?? 0) * SIMILARITY_POINTS +
      (signalled ? 10 : 0) +
      (always ? 1 : 0);
    return { entry, index, score };
  });
  return scored
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ entry }) => entry);
}

/** Entries past their re-check date on `today` (Google facts only). */
export function overdueFacts(today: Date, entries: readonly KnowledgeEntry[] = KNOWLEDGE) {
  return entries.flatMap((entry) => {
    if (entry.kind !== 'google_fact') return [];
    const due = new Date(`${entry.last_checked}T00:00:00Z`);
    due.setUTCDate(due.getUTCDate() + entry.recheck_days);
    return due.getTime() <= today.getTime()
      ? [{ id: entry.id, due: due.toISOString().slice(0, 10), url: entry.source.url }]
      : [];
  });
}

/** How an entry is shown to the model: what it is, where it comes from, never more. */
export function knowledgeForPrompt(entries: readonly KnowledgeEntry[]) {
  return entries.map((entry) =>
    entry.kind === 'google_fact'
      ? {
          id: entry.id,
          type: 'google_documentation',
          checked_on: entry.last_checked,
          title: entry.title,
          text: entry.text,
          source_url: entry.source.url,
        }
      : { id: entry.id, type: 'adnest_approach', title: entry.title, text: entry.text },
  );
}
