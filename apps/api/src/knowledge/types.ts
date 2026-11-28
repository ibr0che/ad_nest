import { z } from 'zod';

/**
 * Something about the account that makes an entry relevant, worked out by code from the data
 * the AI is given (see `select.ts`). `always` entries go with every request.
 */
export const KNOWLEDGE_SIGNALS = [
  'always',
  'keywords',
  'search_terms',
  'manual_bidding',
  'automatic_bidding',
  'store',
  'low_data',
  'no_conversions',
  'google_recommendations',
] as const;
export type KnowledgeSignal = (typeof KNOWLEDGE_SIGNALS)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const base = {
  /** Stable id, `fact.*` or `strategy.*`. Never reuse an id for a different meaning. */
  id: z.string().regex(/^(fact|strategy)\.[a-z0-9_.]{2,60}$/),
  topic: z.enum([
    'account',
    'campaign_types',
    'keywords',
    'bidding',
    'budget',
    'ads',
    'targeting',
    'conversions',
    'shopping',
    'performance_max',
    'economics',
    'decisions',
  ]),
  title: z.string().min(3).max(80),
  /** What the model is told: plain sentences, paraphrased, short. */
  text: z.string().min(20).max(700),
  /** Lower-case words in an owner's question that make this entry relevant. */
  triggers: z.array(z.string().regex(/^[a-z0-9 %-]+$/)).default([]),
  signals: z.array(z.enum(KNOWLEDGE_SIGNALS)).default([]),
};

/**
 * What Google documents. Each one names the official page it was paraphrased from, when it
 * was read, and when it must be read again (`pnpm --filter @adnest/api knowledge:check`).
 */
export const googleFactSchema = z.object({
  ...base,
  kind: z.literal('google_fact'),
  source: z.object({
    url: z
      .string()
      .regex(/^https:\/\/(support|developers)\.google\.com\//, 'official Google pages only'),
    title: z.string().min(3),
  }),
  retrieved_at: isoDate,
  last_checked: isoDate,
  /** Days after `last_checked` when the page must be read again. */
  recheck_days: z.number().int().min(7).max(365),
  /** Google Ads API version, only for facts about the API. */
  api_version: z
    .string()
    .regex(/^v\d+$/)
    .optional(),
});

/**
 * AdNest's own approach: a recommendation, never a statement of what Google supports. It may
 * rest on Google facts (`based_on`), and it must agree with the policy code, which decides.
 */
export const strategySchema = z.object({
  ...base,
  kind: z.literal('adnest_strategy'),
  based_on: z.array(z.string()).default([]),
  written_at: isoDate,
});

export const knowledgeEntrySchema = z.discriminatedUnion('kind', [
  googleFactSchema,
  strategySchema,
]);
export type KnowledgeEntry = z.output<typeof knowledgeEntrySchema>;
export type KnowledgeEntryInput = z.input<typeof knowledgeEntrySchema>;
