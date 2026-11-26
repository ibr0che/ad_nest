import { z } from 'zod';

/**
 * Detects a privileged Supabase key. The browser must only ever receive the
 * public (anon / publishable) key, so a privileged one is rejected outright.
 */
export function isPrivilegedSupabaseKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  const payload = key.split('.')[1];
  if (!payload) return false;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      role?: unknown;
    };
    return json.role !== undefined && json.role !== 'anon';
  } catch {
    return false;
  }
}

export const webEnvSchema = z.object({
  VITE_SUPABASE_URL: z.url({ error: 'must be a valid URL, e.g. https://abc123.supabase.co' }),
  VITE_SUPABASE_ANON_KEY: z
    .string({ error: 'is required' })
    .min(1, 'is required')
    .refine((key) => !isPrivilegedSupabaseKey(key), {
      message: 'must be the public anon key, not a privileged server key',
    }),
  VITE_API_URL: z
    .url({ error: 'must be a valid URL, e.g. http://localhost:4000' })
    .transform((url) => url.replace(/\/+$/, '')),
  /** Shown on the Contact page and in the policies. Optional; empty counts as not set. */
  VITE_SUPPORT_EMAIL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.email({ error: 'must be an email address, e.g. support@example.com' }).optional(),
  ),
});

export type WebEnv = z.infer<typeof webEnvSchema>;

export type WebEnvResult = { ok: true; env: WebEnv } | { ok: false; problems: string[] };

/** Validates the web app's environment, naming every missing or invalid variable. */
export function validateWebEnv(source: Record<string, unknown>): WebEnvResult {
  const result = webEnvSchema.safeParse(source);
  if (result.success) return { ok: true, env: result.data };

  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join('.');
    const value = source[name];
    return value === undefined || value === '' ? `${name} is missing` : `${name} ${issue.message}`;
  });
  return { ok: false, problems: [...new Set(problems)] };
}
