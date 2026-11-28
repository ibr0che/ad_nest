import { z } from 'zod';

/** GET /admin/ai-usage query: how many days back, ending now. */
export const aiUsageQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => [7, 30, 90].includes(value), {
      error: 'must be 7, 30 or 90',
    })
    .default(30),
});
export type AiUsageQuery = z.infer<typeof aiUsageQuerySchema>;

/** What happened to the proposals from one source over the period. */
const proposalOutcomesSchema = z.object({
  created: z.number().int(),
  approved: z.number().int(),
  rejected: z.number().int(),
  waiting: z.number().int(),
  /** Approved out of decided, in percent, one decimal; null when none was decided. */
  approval_rate_pct: z.number().nullable(),
});
export type ProposalOutcomes = z.infer<typeof proposalOutcomesSchema>;

/** Response times in milliseconds; null when no run in the period recorded one. */
const durationSchema = z.object({
  median: z.number().int().nullable(),
  p95: z.number().int().nullable(),
  max: z.number().int().nullable(),
});

/**
 * GET /admin/ai-usage. Admins only. Every organization's use of the AI over the period,
 * worked out by code from the recorded runs (`ai_runs`) and the proposals they and
 * AdNest's rules queued. Token counts are as the provider reported them.
 */
export const aiUsageSchema = z.object({
  period: z.object({ from: z.string(), to: z.string(), days: z.number().int() }),
  runs: z.object({
    total: z.number().int(),
    succeeded: z.number().int(),
    failed: z.number().int(),
    /** Failed out of all, in percent, one decimal; null with no runs. */
    failure_rate_pct: z.number().nullable(),
  }),
  failures: z.array(z.object({ reason: z.string(), count: z.number().int() })),
  tokens: z.object({ input: z.number().int(), output: z.number().int() }),
  duration_ms: durationSchema,
  /** Runs that recorded a duration (older runs did not). */
  timed_runs: z.number().int(),
  by_model: z.array(
    z.object({
      model: z.string(),
      runs: z.number().int(),
      failed: z.number().int(),
      input_tokens: z.number().int(),
      output_tokens: z.number().int(),
      median_ms: z.number().int().nullable(),
    }),
  ),
  /** Suggestions the policy refused before they reached the queue. */
  proposals_refused_by_policy: z.number().int(),
  proposals: z.object({ ai: proposalOutcomesSchema, rule: proposalOutcomesSchema }),
  /** The organizations using the most tokens, at most 10. */
  by_organization: z.array(
    z.object({
      organization_id: z.string(),
      name: z.string().nullable(),
      runs: z.number().int(),
      failed: z.number().int(),
      tokens: z.number().int(),
    }),
  ),
});
export type AiUsage = z.infer<typeof aiUsageSchema>;
