import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import type { AiClient, AiEmbeddings } from '../lib/ai';
import type { Repositories } from '../repositories/types';
import { KNOWLEDGE, MAX_ENTRIES_PER_REQUEST } from './index';
import type { KnowledgeEntry } from './types';

/**
 * How close in meaning (cosine similarity, 1 = the same) an entry must be to count. Set for
 * `openai/text-embedding-3-small`, where unrelated texts score about 0.1 to 0.25.
 * shortcut: a starting value not yet measured, and other models score on other scales; set it
 * from real owner questions (docs/TEST_STATUS.md, "Knowledge search").
 */
export const MIN_SIMILARITY = 0.3;

/** What is embedded: the trigger phrases are how owners ask about the entry. */
const embeddedText = (entry: KnowledgeEntry) =>
  [entry.title, entry.triggers.join(', '), entry.text].filter(Boolean).join('\n');

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Finds the knowledge entries closest in meaning to a text, as similarity by entry id, for
 * `selectKnowledge`. It only improves the choice: with no embedding model set, or when
 * anything fails, the answer is empty and entries are chosen by words and signals alone.
 *
 * The stored embeddings are brought up to date before this process's first search.
 * shortcut: embedding calls are not in `ai_runs` (a few cents per million tokens), record
 * them if customer texts are ever embedded in bulk.
 */
export function createKnowledgeSearch(
  repo: Repositories['knowledgeEmbeddings'],
  { ai, logger }: { ai: AiClient | null; logger: Pick<Logger, 'warn'> },
): (text: string) => Promise<ReadonlyMap<string, number>> {
  const embeddings = ai?.embeddings;
  if (!embeddings) return async () => new Map();
  let ready: Promise<void> | null = null;

  return async (text) => {
    try {
      ready ??= refresh(repo, embeddings);
      await ready;
      const [vector] = await embeddings.embed([text]);
      const matches = await repo.match({
        model: embeddings.model,
        embedding: vector!,
        entryIds: KNOWLEDGE.map((entry) => entry.id),
        limit: MAX_ENTRIES_PER_REQUEST,
      });
      return new Map(
        matches
          .filter((match) => match.similarity >= MIN_SIMILARITY)
          .map((match) => [match.entry_id, match.similarity]),
      );
    } catch (error) {
      ready = null;
      logger.warn({ err: error }, 'Knowledge search failed; choosing knowledge by words only');
      return new Map();
    }
  };
}

/** Embeds the entries that are new or whose text changed since they were last embedded. */
async function refresh(
  repo: Repositories['knowledgeEmbeddings'],
  embeddings: AiEmbeddings,
): Promise<void> {
  const stored = await repo.hashes(embeddings.model);
  const stale = KNOWLEDGE.map((entry) => ({ id: entry.id, text: embeddedText(entry) }))
    .map((entry) => ({ ...entry, hash: hash(entry.text) }))
    .filter((entry) => stored.get(entry.id) !== entry.hash);
  if (stale.length === 0) return;
  const vectors = await embeddings.embed(stale.map((entry) => entry.text));
  await repo.upsert(
    stale.map((entry, index) => ({
      entry_id: entry.id,
      model: embeddings.model,
      content_hash: entry.hash,
      embedding: vectors[index]!,
    })),
  );
}
