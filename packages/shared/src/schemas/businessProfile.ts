import { z } from 'zod';
import { amountMicrosSchema, currencySchema } from './budget';
import { timestampSchema, uuidSchema } from './common';

/**
 * What the owner tells AdNest about their business, so the AI can advise on what matters to it.
 * Everything is optional: AdNest asks only for what would change its advice, and never for what
 * a connected store already shows (see `missing` in the GET response).
 */
export const BUSINESS_TYPES = [
  'online_store',
  'local_service',
  'lead_generation',
  'saas',
  'other',
] as const;
export const businessTypeSchema = z.enum(BUSINESS_TYPES);
export type BusinessType = z.infer<typeof businessTypeSchema>;

export const BUSINESS_GOALS = [
  'online_sales',
  'leads',
  'phone_calls',
  'store_visits',
  'brand_awareness',
] as const;
export const businessGoalSchema = z.enum(BUSINESS_GOALS);
export type BusinessGoal = z.infer<typeof businessGoalSchema>;

export const BUSINESS_PROFILE_LIMITS = {
  shortText: 80,
  text: 1000,
  locations: 20,
  locationLength: 100,
  competitors: 10,
} as const;

/** Text typed by the owner: trimmed, never empty (an empty answer is null). */
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max, `Keep this under ${max} characters`)
    .nullable()
    .or(z.literal('').transform(() => null));

const list = (items: number, length: number) =>
  z
    .array(z.string().trim().min(1).max(length, `Keep each one under ${length} characters`))
    .max(items, `At most ${items}`)
    .refine((values) => new Set(values.map((v) => v.toLowerCase())).size === values.length, {
      message: 'Each one only once',
    });

const L = BUSINESS_PROFILE_LIMITS;

/** PUT /org/business-profile. Replaces every answer; null clears one. */
export const updateBusinessProfileSchema = z
  .object({
    business_type: businessTypeSchema.nullable(),
    industry: text(L.shortText),
    website: z
      .string()
      .trim()
      .max(2048)
      .regex(/^https?:\/\/[^\s]+$/, 'Start the address with https://')
      .nullable()
      .or(z.literal('').transform(() => null)),
    offering: text(L.text),
    target_customer: text(L.text),
    primary_goal: businessGoalSchema.nullable(),
    conversion_definition: text(L.text),
    locations_served: list(L.locations, L.locationLength),
    currency: currencySchema,
    monthly_ad_budget_micros: amountMicrosSchema.nullable(),
    average_order_value_micros: amountMicrosSchema.nullable(),
    gross_margin_pct: z.number().int().min(0).max(100).nullable(),
    customer_lifetime_value_micros: amountMicrosSchema.nullable(),
    seasonality: text(L.text),
    competitors: list(L.competitors, L.shortText),
  })
  .strict();
export type UpdateBusinessProfileInput = z.output<typeof updateBusinessProfileSchema>;
export type UpdateBusinessProfileForm = z.input<typeof updateBusinessProfileSchema>;

export const businessProfileSchema = z.object({
  organization_id: uuidSchema,
  business_type: businessTypeSchema.nullable(),
  industry: z.string().nullable(),
  website: z.string().nullable(),
  /** The page's plain text, read when an owner asks; cleared when the website changes. */
  website_text: z.string().nullable(),
  website_read_at: timestampSchema.nullable(),
  offering: z.string().nullable(),
  target_customer: z.string().nullable(),
  primary_goal: businessGoalSchema.nullable(),
  conversion_definition: z.string().nullable(),
  locations_served: z.array(z.string()),
  currency: currencySchema,
  monthly_ad_budget_micros: z.number().int().nullable(),
  average_order_value_micros: z.number().int().nullable(),
  gross_margin_pct: z.number().int().nullable(),
  customer_lifetime_value_micros: z.number().int().nullable(),
  seasonality: z.string().nullable(),
  competitors: z.array(z.string()),
  updated_by: uuidSchema.nullable(),
  /** Null until an owner saves for the first time. */
  updated_at: timestampSchema.nullable(),
});
export type BusinessProfile = z.infer<typeof businessProfileSchema>;

/** The profile answers AdNest may ask for. */
export const BUSINESS_PROFILE_FIELDS = [
  'business_type',
  'offering',
  'primary_goal',
  'conversion_definition',
  'locations_served',
  'monthly_ad_budget_micros',
  'average_order_value_micros',
  'gross_margin_pct',
] as const;
export const businessProfileFieldSchema = z.enum(BUSINESS_PROFILE_FIELDS);
export type BusinessProfileField = z.infer<typeof businessProfileFieldSchema>;

/** GET /org/business-profile. */
export const businessProfileResponseSchema = z.object({
  profile: businessProfileSchema,
  /**
   * What the connected store already shows, worked out by code over the last 30 days; null
   * without a store. Each figure is null when it cannot be worked out.
   */
  from_store: z
    .object({
      currency: z.string().nullable(),
      period: z.object({ from: z.string(), to: z.string() }),
      /** Product sales (after discounts and refunds) per order. */
      average_order_value_micros: z.number().int().nullable(),
      /** Share of product sales kept after the cost of goods, whole percent. */
      gross_margin_pct: z.number().int().nullable(),
      orders: z.number().int(),
    })
    .nullable(),
  /** Answers that would change AdNest's advice and are not known yet, most important first. */
  missing: z.array(z.object({ field: businessProfileFieldSchema, why: z.string() })),
});
export type BusinessProfileResponse = z.infer<typeof businessProfileResponseSchema>;
