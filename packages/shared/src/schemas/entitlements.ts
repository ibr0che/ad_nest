import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

/**
 * Subscription plans and what they allow. The names here are only labels: what each plan
 * includes is decided by the API (`apps/api/src/entitlements/plans.ts`), and every check is
 * made on a capability or a limit, never on a plan name. Nothing the web app sends about a
 * plan or entitlement is ever trusted.
 */
export const PLAN_IDS = ['starter', 'growth', 'pro', 'agency'] as const;
export const planIdSchema = z.enum(PLAN_IDS);
export type PlanId = z.infer<typeof planIdSchema>;

/**
 * Where a subscription stands. `trialing`, `active` and `past_due` give the plan; `canceled`
 * gives it until the period ends; `suspended` gives nothing (read-only access to the
 * organization's own data stays).
 */
export const SUBSCRIPTION_STATUSES = [
  'trialing',
  'active',
  'past_due',
  'canceled',
  'suspended',
] as const;
export const subscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUSES);
export type SubscriptionStatus = z.infer<typeof subscriptionStatusSchema>;

/**
 * How AdNest works for an organization, from its plan's capabilities (worked out by the
 * API): Advisor explains and recommends; Copilot also applies changes an owner approves;
 * Autopilot also applies approved kinds of routine change by itself, within the owner's
 * limits.
 */
export const OPERATING_MODES = ['advisor', 'copilot', 'autopilot'] as const;
export const operatingModeSchema = z.enum(OPERATING_MODES);
export type OperatingMode = z.infer<typeof operatingModeSchema>;

/** Features a plan may switch on. Checked by the API; a plan is only a set of these. */
export const CAPABILITIES = [
  'AI_ADVISOR',
  'CAMPAIGN_PLANNING',
  'GOOGLE_ADS_ANALYSIS',
  'SHOPIFY_INTELLIGENCE',
  'RECOMMENDATIONS',
  'COPILOT',
  'GOOGLE_ADS_WRITE',
  'MERCHANT_CENTER',
  'SHOPIFY_INTELLIGENCE_ADVANCED',
  'SEARCH_TERM_OPTIMIZATION',
  'CREATIVE_STUDIO',
  'CAMPAIGN_CREATION',
  'AUTOPILOT',
  'ADVANCED_AUTOMATION',
  'MULTI_STORE',
  'LANDING_PAGE_BUILDER',
  'ADVANCED_REPORTING',
  'TEAM_ACCESS',
  'PORTFOLIO_DASHBOARD',
  'MULTI_ACCOUNT',
  'BULK_ACTIONS',
  'API_ACCESS',
] as const;
export const capabilitySchema = z.enum(CAPABILITIES);
export type Capability = z.infer<typeof capabilitySchema>;

/**
 * Numerical limits. A null limit means no limit. Usage limits (`maxAIUsage`,
 * `maxCreativeGenerations`, `maxLandingPageBuilds`) count per usage period.
 * `maxMonthlyAdSpend` is in micros of `AD_SPEND_LIMIT_CURRENCY`.
 */
export const LIMIT_KEYS = [
  'maxGoogleAdsAccounts',
  'maxShopifyStores',
  'maxMonthlyAdSpend',
  'maxAIUsage',
  'maxCreativeGenerations',
  'maxLandingPageBuilds',
  'maxTeamMembers',
] as const;
export const limitKeySchema = z.enum(LIMIT_KEYS);
export type LimitKey = z.infer<typeof limitKeySchema>;
export type Limits = Record<LimitKey, number | null>;
export const AD_SPEND_LIMIT_CURRENCY = 'USD';

/**
 * Metered product operations. Each is one thing a person asked for (one AI question, one
 * batch of ad ideas...), counted once when it delivered its result.
 */
export const USAGE_FEATURES = [
  'ai_question',
  'ai_analysis',
  'campaign_plan_generation',
  'creative_generation',
  'landing_page_generation',
] as const;
export const usageFeatureSchema = z.enum(USAGE_FEATURES);
export type UsageFeature = z.infer<typeof usageFeatureSchema>;

const limitValueSchema = z.number().int().min(0).max(1_000_000_000_000_000).nullable();

/** What an organization may do now, as the API worked it out. Shown, never trusted back. */
export const entitlementsSchema = z.object({
  plan: planIdSchema,
  plan_name: z.string(),
  /** Whether the plan applies: false when suspended or after a cancelled period ended. */
  active: z.boolean(),
  status: subscriptionStatusSchema.nullable(),
  /** Where the plan came from: the organization's subscription, or the default for none. */
  source: z.enum(['subscription', 'default']),
  capabilities: z.array(capabilitySchema),
  limits: z.record(limitKeySchema, limitValueSchema),
  usage_period: z.object({ start: timestampSchema, end: timestampSchema }),
  usage: z.record(limitKeySchema, z.number().int().nonnegative().nullable()),
  /** Spend figures are in the ad account's own currency; the limit is in this one. */
  ad_spend_limit_currency: z.string(),
  scheduled_change: z.object({ plan: planIdSchema, effective_at: timestampSchema }).nullable(),
  /**
   * Limits the organization is over, typically after a downgrade (team members, accounts).
   * Nothing is removed: adding more is refused until they are back within the limit.
   */
  over_limit: z.array(limitKeySchema),
  /** Ad spend this usage period, in the ad account's currency (null: unknown). */
  ad_spend: z.object({
    micros: z.number().int().nonnegative().nullable(),
    currency: z.string().nullable(),
    /** Over the plan's threshold; null when it cannot be compared (another currency). */
    over_plan: z.boolean().nullable(),
  }),
  /** Operations counted this usage period, by feature. */
  usage_by_feature: z.record(usageFeatureSchema, z.number().int().nonnegative()),
  /** Advisor, Copilot or Autopilot, from the capabilities. */
  mode: operatingModeSchema,
});
export type Entitlements = z.infer<typeof entitlementsSchema>;

/** An organization's subscription row, as admins see it. */
export const subscriptionSchema = z.object({
  organization_id: uuidSchema,
  plan_id: planIdSchema,
  status: subscriptionStatusSchema,
  current_period_start: timestampSchema,
  current_period_end: timestampSchema.nullable(),
  scheduled_plan_id: planIdSchema.nullable(),
  scheduled_change_at: timestampSchema.nullable(),
  updated_by: uuidSchema.nullable(),
  updated_at: timestampSchema,
});
export type Subscription = z.infer<typeof subscriptionSchema>;

export const OVERRIDE_KINDS = ['grant_capability', 'revoke_capability', 'set_limit'] as const;
export const overrideKindSchema = z.enum(OVERRIDE_KINDS);
export type OverrideKind = z.infer<typeof overrideKindSchema>;

/** An admin's exception to the plan for one organization, optionally for a while only. */
export const entitlementOverrideSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema,
  kind: overrideKindSchema,
  capability: capabilitySchema.nullable(),
  limit_key: limitKeySchema.nullable(),
  limit_value: limitValueSchema,
  starts_at: timestampSchema,
  ends_at: timestampSchema.nullable(),
  reason: z.string(),
  created_by: uuidSchema.nullable(),
  created_at: timestampSchema,
});
export type EntitlementOverride = z.infer<typeof entitlementOverrideSchema>;

/** A date an admin types: ISO 8601 with a time zone. */
const dateInputSchema = z.iso.datetime({ offset: true });

/** Admin: set an organization's plan. Billing will write the same fields later. */
export const updateSubscriptionSchema = z
  .object({
    plan_id: planIdSchema,
    status: subscriptionStatusSchema,
    current_period_start: dateInputSchema.optional(),
    current_period_end: dateInputSchema.nullable().optional(),
    scheduled_plan_id: planIdSchema.nullable().optional(),
    scheduled_change_at: dateInputSchema.nullable().optional(),
  })
  .strict()
  .refine((input) => (input.scheduled_plan_id == null) === (input.scheduled_change_at == null), {
    message: 'A scheduled plan needs a date, and a date needs a plan',
  });
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;

/** Admin: add an exception for one organization. */
export const createEntitlementOverrideSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.enum(['grant_capability', 'revoke_capability']),
      capability: capabilitySchema,
      starts_at: dateInputSchema.optional(),
      ends_at: dateInputSchema.nullable().optional(),
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({
      kind: z.literal('set_limit'),
      limit_key: limitKeySchema,
      limit_value: limitValueSchema,
      starts_at: dateInputSchema.optional(),
      ends_at: dateInputSchema.nullable().optional(),
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
]);
export type CreateEntitlementOverrideInput = z.infer<typeof createEntitlementOverrideSchema>;

export const overrideIdParamsSchema = z.object({ id: uuidSchema, overrideId: uuidSchema });

/** Admin view of one organization: the row, its exceptions and the result. */
export const adminEntitlementsSchema = z.object({
  subscription: subscriptionSchema.nullable(),
  overrides: z.array(entitlementOverrideSchema),
  entitlements: entitlementsSchema,
});
export type AdminEntitlements = z.infer<typeof adminEntitlementsSchema>;
