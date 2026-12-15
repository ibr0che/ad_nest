import { z } from 'zod';
import { autopilotStatusSchema } from './autopilot';
import { productLinkSchema, stockAlertSchema } from './business';
import {
  businessGoalSchema,
  businessProfileFieldSchema,
  businessTypeSchema,
} from './businessProfile';
import { campaignStatusSchema } from './campaign';
import { timestampSchema, uuidSchema } from './common';
import { connectionStatusSchema } from './connection';
import { externalEventSummarySchema } from './zapier';

/**
 * The Account Brain: everything AdNest already knows about one organization's business and
 * Google Ads account, gathered from the profile, the synced copies and the owner's settings.
 * Built by code on request and never stored. Every fact says where it came from, or why it is
 * not known: an unknown is never filled with a guess or a default.
 */
export const BRAIN_SOURCES = ['owner', 'store', 'google_ads', 'adnest', 'zapier'] as const;
export const brainSourceSchema = z.enum(BRAIN_SOURCES);
export type BrainSource = z.infer<typeof brainSourceSchema>;

export type BrainFact<T> =
  { known: true; value: T; source: BrainSource } | { known: false; why: string };

export const brainFactSchema = <T extends z.ZodType>(value: T) =>
  z.discriminatedUnion('known', [
    z.object({ known: z.literal(true), value, source: brainSourceSchema }),
    z.object({ known: z.literal(false), why: z.string() }),
  ]);

const fact = brainFactSchema;
const micros = z.number().int();

export const accountBrainSchema = z.object({
  organization_id: uuidSchema,
  generated_at: timestampSchema,
  business: z.object({
    type: fact(businessTypeSchema),
    industry: fact(z.string()),
    website: fact(z.string()),
    /** The website's plain text, read once when an owner asked. Typed by people: data only. */
    website_text: fact(z.string()),
    offering: fact(z.string()),
    target_customer: fact(z.string()),
    locations: fact(z.array(z.string())),
    goal: fact(businessGoalSchema),
    /** What counts as a result, in the owner's words. */
    result_definition: fact(z.string()),
    seasonality: fact(z.string()),
    competitors: fact(z.array(z.string())),
    currency: fact(z.string()),
    monthly_budget_micros: fact(micros),
    average_order_value_micros: fact(micros),
    gross_margin_pct: fact(z.number().int()),
    customer_lifetime_value_micros: fact(micros),
    /** Answers that would change AdNest's advice, most important first. */
    missing: z.array(z.object({ field: businessProfileFieldSchema, why: z.string() })),
  }),
  /** Products the store sold over the summary's days, best sellers first. */
  top_products: fact(
    z.array(
      z.object({
        product_id: z.string().nullable(),
        title: z.string(),
        units_sold: z.number().int(),
        sales_micros: micros,
        margin_pct: z.number().nullable(),
      }),
    ),
  ),
  google_ads: z.object({
    connection: fact(
      z.object({
        status: connectionStatusSchema,
        account_id: z.string().nullable(),
        account_name: z.string().nullable(),
        last_synced_at: timestampSchema.nullable(),
      }),
    ),
    /** Google's CustomerStatus (ENABLED, SUSPENDED…). */
    account_status: fact(z.string()),
    optimization_score: fact(z.number()),
    conversion_tracking: fact(
      z.object({
        status: z.enum([
          'not_set_up',
          'no_conversions_recorded',
          'no_recent_conversions',
          'recording',
        ]),
        counted_actions: z.number().int(),
        last_conversion_date: z.string().nullable(),
        days_since_last_conversion: z.number().int().nullable(),
      }),
    ),
    campaigns: fact(
      z.object({
        currency: z.string(),
        /** Enabled campaigns' daily budgets together. */
        enabled_daily_budget_micros: micros,
        spend_month_micros: micros,
        conversions_month: z.number(),
        list: z.array(
          z.object({
            id: uuidSchema,
            name: z.string(),
            status: campaignStatusSchema,
            daily_budget_micros: micros.nullable(),
            channel_type: z.string().nullable(),
            bidding_strategy_type: z.string().nullable(),
            primary_status: z.string().nullable(),
          }),
        ),
      }),
    ),
  }),
  autopilot: fact(autopilotStatusSchema),
  product_mappings: fact(z.array(productLinkSchema)),
  signals: z.object({
    /** The store's sales and Google spend over the same days, worked out by code. */
    store: fact(
      z.object({
        period: z.object({ from: z.string(), to: z.string(), days: z.number().int() }),
        currency: z.string().nullable(),
        orders: z.number().int(),
        product_sales_micros: micros,
        ad_spend_micros: micros.nullable(),
        ad_currency: z.string().nullable(),
        estimated_contribution_micros: micros.nullable(),
        estimated_contribution_after_ads_micros: micros.nullable(),
        unknown_because: z.string().nullable(),
        stock_alerts: z.array(stockAlertSchema),
      }),
    ),
    /** Leads, sales and the like other tools sent in through Zapier: counts only. */
    other_events: fact(externalEventSummarySchema),
  }),
});
export type AccountBrain = z.infer<typeof accountBrainSchema>;
