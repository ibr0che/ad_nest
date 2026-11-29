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
        source: z.enum(['stripe', 'admin']),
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
  webhooks: z.object({
    received: z.number().int(),
    failed: z.number().int(),
    ignored: z.number().int(),
    recent_failures: z.array(
      z.object({
        id: z.string(),
        type: z.string(),
        error: z.string().nullable(),
        attempts: z.number().int(),
        updated_at: timestampSchema,
      }),
    ),
  }),
});
export type BillingOverview = z.infer<typeof billingOverviewSchema>;

/** GET /org/billing: whether the organization can buy or manage a plan online. Any member. */
export const billingStatusSchema = z.object({
  /** Stripe billing is set up on this server. */
  enabled: z.boolean(),
  /** Plans that can be bought online (each has a Stripe price), cheapest first. */
  plans: z.array(planIdSchema),
  /** The organization has a Stripe customer, so the billing portal can open. */
  can_manage: z.boolean(),
  /** A live Stripe subscription controls the plan: change it in the portal, not Checkout. */
  has_subscription: z.boolean(),
});
export type BillingStatus = z.infer<typeof billingStatusSchema>;

/** POST /org/billing/checkout. Owners only. Only the plan: the price is chosen by the API. */
export const startCheckoutSchema = z
  .object({
    plan: planIdSchema,
    /** Where to come back to after paying: a page of the app, e.g. /app/approvals. */
    return_to: z
      .string()
      .regex(/^\/app(\/[A-Za-z0-9_-]+)*(\?[A-Za-z0-9_=&-]*)?$/, 'must be a page of the app')
      .max(200)
      .optional(),
  })
  .strict();
export type StartCheckoutInput = z.infer<typeof startCheckoutSchema>;

/** A Stripe-hosted page to send the owner to. */
export const billingSessionSchema = z.object({ url: z.url() });
export type BillingSession = z.infer<typeof billingSessionSchema>;
