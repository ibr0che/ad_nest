import { z } from 'zod';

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
