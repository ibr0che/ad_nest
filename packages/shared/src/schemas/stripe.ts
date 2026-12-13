import { z } from 'zod';
import { timestampSchema } from './common';

/**
 * An organization's own Stripe account, read only: an owner connects it and AdNest copies its
 * payments, refunds, disputes, fees and subscriptions. Amounts are integers in the smallest
 * unit of their own currency (`_minor`: cents for USD, yen for JPY), as Stripe gives them, not
 * micros like the rest of AdNest. Amounts in different currencies are never added together.
 */

/**
 * The currencies Stripe does not send in hundredths (docs.stripe.com/currencies, 2026-12-12).
 * UGX and ISK are not here: they have no smaller unit, but Stripe sends them as two-decimal.
 */
const NO_DECIMALS = new Set(
  'BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF'.split(' '),
);
const THREE_DECIMALS = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND']);

/** How many digits of a Stripe amount come after the decimal point in this currency. */
export const currencyMinorDigits = (currency: string): number =>
  NO_DECIMALS.has(currency) ? 0 : THREE_DECIMALS.has(currency) ? 3 : 2;

/** GET /integrations/stripe/revenue?days=1..90. */
export const stripeRevenueQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(30),
});
export type StripeRevenueQuery = z.infer<typeof stripeRevenueQuerySchema>;

const minorSchema = z.number().int();
/** yyyy-mm-dd, a UTC day. */
const daySchema = z.string();

/** One currency's figures: net = gross - refunds - disputes - fees. */
export const stripeCurrencyRevenueSchema = z.object({
  currency: z.string(),
  /** Successful payments. */
  transactions: z.number().int(),
  customers: z.number().int(),
  gross_minor: minorSchema,
  refunds_minor: minorSchema,
  disputes_minor: minorSchema,
  fees_minor: minorSchema,
  net_minor: minorSchema,
  /** Gross revenue per payment; null without payments. */
  average_order_minor: minorSchema.nullable(),
  /** The part of gross revenue that paid for subscriptions. */
  subscription_minor: minorSchema,
  /**
   * All Stripe revenue divided by all Google Ads spend of the period, not sales Google
   * tracked. Null without spend, or when the two are in different currencies.
   */
  revenue_per_ad_spend: z.number().nullable(),
  /** Every day of the period, oldest first; 0 when nothing happened. */
  days: z.array(z.object({ date: daySchema, gross_minor: minorSchema, net_minor: minorSchema })),
});
export type StripeCurrencyRevenue = z.infer<typeof stripeCurrencyRevenueSchema>;

export const stripeRevenueResponseSchema = z.object({
  /** The first and the last UTC day counted; the last is today, still running. */
  period: z.object({ from: daySchema, to: daySchema, days: z.number().int() }),
  last_synced_at: timestampSchema.nullable(),
  /** Subscriptions with Stripe's status `active` now. */
  active_subscriptions: z.number().int(),
  /** One entry per currency the account was paid in; empty when nothing happened. */
  currencies: z.array(stripeCurrencyRevenueSchema),
});
export type StripeRevenueResponse = z.infer<typeof stripeRevenueResponseSchema>;
