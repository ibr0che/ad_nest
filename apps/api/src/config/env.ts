import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SUPABASE_URL: z.url({ error: 'must be a valid URL, e.g. https://abc123.supabase.co' }),
  SUPABASE_SERVICE_ROLE_KEY: z.string({ error: 'is required' }).min(1, 'is required'),
  CORS_ORIGIN: z
    .string({ error: 'is required' })
    .min(1, 'is required')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
});

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

/** Pure: validates a bag of env vars. Throws EnvValidationError naming each bad variable. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join('.') || '(root)';
    const missing = source[name] === undefined || source[name] === '';
    return missing ? `${name} is missing` : `${name} ${issue.message}`;
  });
  throw new EnvValidationError([...new Set(problems)]);
}

/** Validates process.env at startup and exits with a readable message on failure. */
export function loadEnv(): Env {
  try {
    return parseEnv(process.env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      console.error(
        `\n${error.message}\n\nCopy apps/api/.env.example to apps/api/.env and fill it in.\n`,
      );
      process.exit(1);
    }
    throw error;
  }
}
