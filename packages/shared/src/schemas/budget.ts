import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

export const BUDGET_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD'] as const;
export const currencySchema = z.enum(BUDGET_CURRENCIES);
export type Currency = z.infer<typeof currencySchema>;

/** Any three-letter currency code, as campaigns from an ad platform may carry. */
export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/);

/**
 * Money is stored in micros: 1,000,000 micros = one unit of the currency.
 * Amounts stay exact integers, in the unit ad platforms report spend in.
 */
export const MICROS_PER_UNIT = 1_000_000;
export const MICROS_PER_CENT = 10_000;
/** 100,000,000 units of currency. Matches the database check constraint. */
export const MAX_BUDGET_MICROS = 100_000_000 * MICROS_PER_UNIT;
export const MAX_ALERT_THRESHOLDS = 5;

/** A positive amount in micros, in whole cents. */
export const amountMicrosSchema = z
  .number()
  .int()
  .positive('Enter an amount greater than zero')
  .max(MAX_BUDGET_MICROS, 'That amount is too large')
  .multipleOf(MICROS_PER_CENT, 'Use whole cents');

/** GET /org/budget. `updated_at` is null until an owner saves for the first time. */
export const budgetSettingsSchema = z.object({
  organization_id: uuidSchema,
  currency: currencySchema,
  monthly_budget_micros: z.number().int().nullable(),
  daily_cap_micros: z.number().int().nullable(),
  /** Percentages of the monthly budget, ascending. */
  alert_thresholds: z.array(z.number().int()),
  updated_by: uuidSchema.nullable(),
  updated_at: timestampSchema.nullable(),
});
export type BudgetSettings = z.infer<typeof budgetSettingsSchema>;

/** PUT /org/budget. Replaces all four settings; null clears a limit. */
export const updateBudgetSettingsSchema = z
  .object({
    currency: currencySchema,
    monthly_budget_micros: amountMicrosSchema.nullable(),
    daily_cap_micros: amountMicrosSchema.nullable(),
    alert_thresholds: z
      .array(z.number().int().min(1).max(100))
      .max(MAX_ALERT_THRESHOLDS, `Choose at most ${MAX_ALERT_THRESHOLDS} alert levels`),
  })
  .strict()
  .refine((value) => new Set(value.alert_thresholds).size === value.alert_thresholds.length, {
    path: ['alert_thresholds'],
    message: 'Each alert level can only be chosen once',
  })
  .refine((value) => value.alert_thresholds.length === 0 || value.monthly_budget_micros !== null, {
    path: ['alert_thresholds'],
    message: 'Set a monthly budget before choosing alert levels',
  })
  .refine(
    (value) =>
      value.daily_cap_micros === null ||
      value.monthly_budget_micros === null ||
      value.daily_cap_micros <= value.monthly_budget_micros,
    {
      path: ['daily_cap_micros'],
      message: 'The daily cap cannot be higher than the monthly budget',
    },
  );
export type UpdateBudgetSettingsInput = z.infer<typeof updateBudgetSettingsSchema>;
