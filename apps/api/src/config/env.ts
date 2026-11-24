import { z } from 'zod';
import { decodeEncryptionKey } from '../lib/secretBox';

/** Optional text where an empty value counts as not set. */
const optionalString = z
  .string()
  .optional()
  // Trimmed: a stray space pasted around a secret would otherwise break it silently.
  .transform((value) => value?.trim() || undefined);

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /**
   * How much the API prints. Default `info`: warnings, errors and start-up lines.
   * `debug` adds a line for every request. An empty value counts as not set.
   */
  LOG_LEVEL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['debug', 'info', 'warn', 'error', 'silent']).optional(),
  ),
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
  /**
   * Encrypts the credentials of connected accounts before they are stored.
   * Optional until accounts can be connected; an empty value counts as not set.
   */
  /**
   * The OAuth client (Google Cloud > Credentials) used to link Google Ads accounts.
   * Connecting is switched on when both of these and CONNECTIONS_ENCRYPTION_KEY are set.
   */
  GOOGLE_ADS_CLIENT_ID: optionalString,
  GOOGLE_ADS_CLIENT_SECRET: optionalString,
  /**
   * The Shopify app (Dev Dashboard > app > Settings) used to link stores. Connecting
   * is switched on when both of these and CONNECTIONS_ENCRYPTION_KEY are set.
   */
  SHOPIFY_CLIENT_ID: optionalString,
  SHOPIFY_CLIENT_SECRET: optionalString,
  /**
   * How often connected stores are synced automatically, in minutes.
   * Default 360 (every 6 hours); 0 turns automatic syncing off.
   */
  SHOPIFY_SYNC_INTERVAL_MINUTES: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().min(0).max(10080).default(360),
  ),
  /** Where this API is reachable from a browser; Google redirects back to it. */
  API_PUBLIC_URL: optionalString.refine((value) => value === undefined || URL.canParse(value), {
    error: 'must be a valid URL, e.g. https://api.example.com',
  }),
  CONNECTIONS_ENCRYPTION_KEY: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .refine((value) => value === undefined || decodeEncryptionKey(value) !== null, {
      error: 'must be 32 random bytes, base64-encoded',
    }),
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
