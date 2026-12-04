import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';
import { planIdSchema, usageFeatureSchema } from './entitlements';

/** Admin: GET /admin/billing?days=7|30|90. Internal figures; never shown to customers. */
export const billingOverviewSchema = z.object({
  period: z.object({ from: timestampSchema, days: z.number().int() }),
  /** Every organization's plan now; `default` counts organizations with no subscription row. */
  subscriptions: z.array(
    z.object({
      plan: z.union([planIdSchema, z.literal('default')]),
      status: z.string(),
      count: z.number().int(),
    }),
  ),
  plan_changes: z.object({
    upgrades: z.number().int(),
    downgrades: z.number().int(),
    new: z.number().int(),
    status_changes: z.number().int(),
    recent: z.array(
      z.object({
        organization_id: uuidSchema,
        source: z.string(),
        from_plan: planIdSchema.nullable(),
        to_plan: planIdSchema,
        from_status: z.string().nullable(),
        to_status: z.string(),
        direction: z.enum(['new', 'upgrade', 'downgrade', 'status']),
        created_at: timestampSchema,
      }),
    ),
  }),
  usage_by_feature: z.array(
    z.object({
      feature: usageFeatureSchema,
      counted: z.number().int(),
      released: z.number().int(),
    }),
  ),
  ai_cost: z.object({
    /** US dollars in micros, from the configured AI prices; null when no price is known. */
    estimated_cost_micros: z.number().int().nullable(),
    runs_without_price: z.number().int(),
    by_model: z.array(
      z.object({
        provider: z.string().nullable(),
        model: z.string(),
        runs: z.number().int(),
        failed: z.number().int(),
        input_tokens: z.number().int(),
        output_tokens: z.number().int(),
        estimated_cost_micros: z.number().int().nullable(),
        avg_duration_ms: z.number().int().nullable(),
      }),
    ),
    by_failure: z.array(z.object({ failure: z.string(), runs: z.number().int() })),
  }),
  top_organizations: z.array(
    z.object({
      organization_id: uuidSchema,
      runs: z.number().int(),
      estimated_cost_micros: z.number().int().nullable(),
    }),
  ),
  limit_events: z.array(
    z.object({ kind: z.string(), limit_key: z.string(), count: z.number().int() }),
  ),
});
export type BillingOverview = z.infer<typeof billingOverviewSchema>;
