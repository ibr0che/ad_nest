import { z } from 'zod';
import { MAX_BUDGET_MICROS, currencySchema } from '@adnest/shared';
import { inputToMicros } from './money';

const email = z.email('Enter a valid email address');

/** Matches Supabase's default minimum; raise both together if you tighten the policy. */
const newPassword = z.string().min(8, 'Use at least 8 characters');

export const passwordLoginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password'),
});
export type PasswordLoginValues = z.infer<typeof passwordLoginSchema>;

export const emailOnlySchema = z.object({ email });
export type EmailOnlyValues = z.infer<typeof emailOnlySchema>;

export const signUpSchema = z
  .object({
    fullName: z.string().trim().min(1, 'Enter your name').max(120, 'Use 120 characters or fewer'),
    organizationName: z
      .string()
      .trim()
      .min(1, 'Enter your company or organization name')
      .max(120, 'Use 120 characters or fewer'),
    email,
    password: newPassword,
    confirm: z.string().min(1, 'Confirm your password'),
  })
  .refine((values) => values.password === values.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  });
export type SignUpValues = z.infer<typeof signUpSchema>;

const name120 = (message: string) =>
  z.string().trim().min(1, message).max(120, 'Use 120 characters or fewer');

export const organizationNameSchema = z.object({ name: name120('Enter a name') });
export type OrganizationNameValues = z.infer<typeof organizationNameSchema>;

/** organizationId is only required when the form shows an organization picker. */
export const inviteSchema = z.object({
  email,
  fullName: z.string().trim().max(120, 'Use 120 characters or fewer'),
  organizationId: z.string(),
});
export type InviteValues = z.infer<typeof inviteSchema>;

/** What is wrong with a typed amount, or null if it is fine. Empty is fine unless `requiredMessage` is given. */
function amountProblem(text: string, requiredMessage?: string): string | null {
  const micros = inputToMicros(text);
  if (micros === null) return requiredMessage ?? null;
  if (Number.isNaN(micros)) return 'Enter an amount like 1500 or 1500.50';
  if (micros <= 0) return 'Enter an amount greater than zero';
  if (micros > MAX_BUDGET_MICROS) return 'That amount is too large';
  return null;
}

/** An amount field: empty means "no limit". */
const amountText = z.string().superRefine((text, ctx) => {
  const message = amountProblem(text);
  if (message) ctx.addIssue({ code: 'custom', message });
});

export const budgetFormSchema = z
  .object({
    currency: currencySchema,
    monthlyBudget: amountText,
    dailyCap: amountText,
    alertThresholds: z.array(z.number()),
  })
  .refine(
    (values) => {
      const monthly = inputToMicros(values.monthlyBudget);
      const daily = inputToMicros(values.dailyCap);
      // Invalid amounts are reported on their own field.
      if (monthly === null || daily === null || Number.isNaN(monthly) || Number.isNaN(daily)) {
        return true;
      }
      return daily <= monthly;
    },
    { path: ['dailyCap'], message: 'The daily cap cannot be higher than the monthly budget' },
  );
export type BudgetFormValues = z.infer<typeof budgetFormSchema>;

/** Proposing a change to a campaign: either a new daily budget, or pausing / resuming it. */
export const proposeChangeSchema = z
  .object({
    change: z.enum(['budget', 'status']),
    dailyBudget: z.string(),
    note: z.string().trim().max(500, 'Use 500 characters or fewer'),
  })
  .superRefine((values, ctx) => {
    if (values.change !== 'budget') return;
    const message = amountProblem(values.dailyBudget, 'Enter the new daily budget');
    if (message) ctx.addIssue({ code: 'custom', path: ['dailyBudget'], message });
  });
export type ProposeChangeValues = z.infer<typeof proposeChangeSchema>;

/** The API validates the address properly; this only catches an empty field. */
export const shopifyStoreSchema = z.object({
  shop: z.string().trim().min(1, 'Enter your store address').max(255),
});
export type ShopifyStoreValues = z.infer<typeof shopifyStoreSchema>;

export const newPasswordSchema = z
  .object({
    password: newPassword,
    confirm: z.string().min(1, 'Confirm your new password'),
  })
  .refine((values) => values.password === values.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  });
export type NewPasswordValues = z.infer<typeof newPasswordSchema>;
