import { currencyMinorDigits, MICROS_PER_UNIT, type StripeRevenueResponse } from '@adnest/shared';
import type { AdSpend } from '../billing/adSpend';
import type { StripeRevenueRow } from '../repositories/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pure: the stripe_revenue function's rows as the answer the web app shows. Each currency
 * stands alone (AdNest does not convert), with every day of the period, and its revenue per
 * unit of Google Ads spend where the two currencies are the same.
 */
export function stripeRevenue(input: {
  rows: StripeRevenueRow[];
  /** The first UTC day of the period, yyyy-mm-dd, and how many days it has. */
  from: string;
  days: number;
  spend: AdSpend;
  activeSubscriptions: number;
  lastSyncedAt: string | null;
}): StripeRevenueResponse {
  const { rows, from, days, spend } = input;
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(Date.parse(from) + i * DAY_MS).toISOString().slice(0, 10),
  );
  return {
    period: { from, to: dates.at(-1) ?? from, days },
    last_synced_at: input.lastSyncedAt,
    active_subscriptions: input.activeSubscriptions,
    currencies: rows
      .filter((row) => row.day === null)
      .map((total) => {
        const byDay = new Map(
          rows.filter((row) => row.currency === total.currency).map((row) => [row.day, row]),
        );
        const gross = total.gross_minor / 10 ** currencyMinorDigits(total.currency);
        return {
          currency: total.currency,
          transactions: total.payments,
          customers: total.customers,
          gross_minor: total.gross_minor,
          refunds_minor: total.refunds_minor,
          disputes_minor: total.disputes_minor,
          fees_minor: total.fees_minor,
          net_minor: total.net_minor,
          average_order_minor:
            total.payments > 0 ? Math.round(total.gross_minor / total.payments) : null,
          subscription_minor: total.subscription_minor,
          revenue_per_ad_spend:
            spend.micros && spend.currency === total.currency
              ? Math.round((gross / (spend.micros / MICROS_PER_UNIT)) * 100) / 100
              : null,
          days: dates.map((date) => ({
            date,
            gross_minor: byDay.get(date)?.gross_minor ?? 0,
            net_minor: byDay.get(date)?.net_minor ?? 0,
          })),
        };
      }),
  };
}
