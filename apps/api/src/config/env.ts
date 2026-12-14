import { z } from 'zod';
import { decodeEncryptionKey } from '../lib/secretBox';

/** A provider's callback: https (http only on localhost), on AdNest's own path for it. */
function isCallbackAddress(value: string, path: '/meta/callback' | '/stripe/callback'): boolean {
  try {
    const url = new URL(value);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return (
      (url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
      url.pathname.endsWith(path) &&
      url.search === '' &&
      url.hash === ''
    );
  } catch {
    return false;
  }
}

/** An https address on the provider's own site: owners are only ever sent to the provider. */
function isAddressOn(site: 'tiktok.com' | 'stripe.com', value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' && (url.hostname === site || url.hostname.endsWith(`.${site}`))
    );
  } catch {
    return false;
  }
}

/** Optional text where an empty value counts as not set. */
const optionalString = z
  .string()
  .optional()
  // Trimmed: a stray space pasted around a secret would otherwise break it silently.
  .transform((value) => value?.trim() || undefined);

/** An optional model id such as `openai/gpt-oss-120b` or `vendor/model:variant`. */
const modelId = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() || undefined : value),
  z
    .string()
    .regex(/^[A-Za-z0-9][\w.:@/-]{0,199}$/, { error: 'must be a model id like vendor/model' })
    .optional(),
);

/** A blank value (or only spaces) counts as not set. */
const emptyAsUnset = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/** Exactly `true` or `false`; anything else is a mistake worth stopping for. */
const strictBoolean = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.enum(['true', 'false'], { error: 'must be true or false' }))
  .transform((value) => value === 'true');

/**
 * A comma-separated list of OpenRouter provider slugs: lower-case letters, digits, `.`,
 * `_` and `-`, optionally with one `/variant` (e.g. `deepinfra/turbo`). Spaces around
 * entries and empty entries are ignored; a value with no entry left is a mistake.
 */
const providerList = z.preprocess(
  emptyAsUnset,
  z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    )
    .pipe(
      z
        .array(
          z
            .string()
            .regex(
              /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9._-]+)?$/,
              'must be provider slugs as OpenRouter writes them, e.g. deepinfra,google-vertex',
            ),
        )
        .min(1, 'lists no provider'),
    )
    .optional(),
);

/**
 * Model prices for AdNest's own AI cost estimate, in US dollars per million tokens:
 * `<model>=<input>:<output>`, comma separated, the model as the provider reports it
 * (e.g. `openai/gpt-oss-120b=0.10:0.50`). Split at the last `=`, so model names may hold
 * `:` or `/`. Internal only; a model without a price has an unknown cost.
 */
const aiPrices = z.preprocess(
  emptyAsUnset,
  z
    .string()
    .transform((value, context) => {
      const map = new Map<string, { input: number; output: number }>();
      for (const entry of value
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean)) {
        const at = entry.lastIndexOf('=');
        const model = at > 0 ? entry.slice(0, at).trim() : '';
        const [input, output, extra] = (at > 0 ? entry.slice(at + 1) : '').split(':');
        const numbers = [input, output].map((n) => Number(n?.trim()));
        if (
          !model ||
          extra !== undefined ||
          numbers.some((n) => !Number.isFinite(n) || n < 0 || n > 10_000) ||
          [input, output].some((n) => !n?.trim())
        ) {
          context.addIssue({
            code: 'custom',
            message: `has an entry that is not model=input:output: ${entry}`,
          });
          return z.NEVER;
        }
        map.set(model, { input: numbers[0]!, output: numbers[1]! });
      }
      return map as ReadonlyMap<string, { input: number; output: number }>;
    })
    .optional(),
);

const envSchema = z
  .object({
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
     * The TikTok API for Business developer app (portal > My Apps > the app > Basic
     * Information) used to link TikTok ad accounts: its App ID, its Secret and its
     * "Advertiser authorization URL", copied as the portal shows it. Connecting is switched
     * on when all three and CONNECTIONS_ENCRYPTION_KEY are set.
     */
    TIKTOK_APP_ID: optionalString,
    TIKTOK_APP_SECRET: optionalString,
    TIKTOK_AUTHORIZATION_URL: optionalString.refine(
      (value) => value === undefined || isAddressOn('tiktok.com', value),
      { error: 'must be the https address on tiktok.com that TikTok shows for the developer app' },
    ),
    /**
     * The Meta app (developers.facebook.com > the app) used to connect Meta ad accounts
     * through Facebook Login for Business: App ID and App Secret (App settings > Basic), the
     * Login for Business configuration id, and the callback address registered under Valid
     * OAuth Redirect URIs (…/api/integrations/meta/callback). Connecting is switched on when
     * these four and CONNECTIONS_ENCRYPTION_KEY are set. META_API_VERSION defaults to v27.0.
     */
    META_APP_ID: optionalString,
    META_APP_SECRET: optionalString,
    META_LOGIN_CONFIG_ID: optionalString,
    META_REDIRECT_URI: optionalString.refine(
      (value) => value === undefined || isCallbackAddress(value, '/meta/callback'),
      { error: 'must be an https address (or http on localhost) ending in /meta/callback' },
    ),
    META_API_VERSION: optionalString.refine(
      (value) => value === undefined || /^v\d{1,3}\.\d{1,2}$/.test(value),
      { error: 'must look like v27.0' },
    ),
    /**
     * Customers' own Stripe accounts, read only (lib/stripe.ts), through a Stripe App with
     * OAuth. This is not AdNest's billing. Connecting is switched on when STRIPE_CLIENT_ID,
     * STRIPE_SECRET_KEY and CONNECTIONS_ENCRYPTION_KEY are set; the key's mode (live or test)
     * is the mode of the accounts that can connect. STRIPE_REDIRECT_URI defaults to this API's
     * address + /api/integrations/stripe/callback. STRIPE_WEBHOOK_SECRET switches the webhook
     * on, STRIPE_APP_ID lets Disconnect uninstall the app at Stripe, and STRIPE_AUTHORIZE_URL
     * replaces the authorization page (Stripe shows another one for testing the app).
     */
    STRIPE_CLIENT_ID: optionalString,
    STRIPE_SECRET_KEY: optionalString.refine(
      (value) => value === undefined || /^(sk|rk)_(live|test)_/.test(value),
      { error: 'must start with sk_live_, sk_test_, rk_live_ or rk_test_' },
    ),
    STRIPE_WEBHOOK_SECRET: optionalString.refine(
      (value) => value === undefined || value.startsWith('whsec_'),
      { error: 'must start with whsec_' },
    ),
    STRIPE_REDIRECT_URI: optionalString.refine(
      (value) => value === undefined || isCallbackAddress(value, '/stripe/callback'),
      { error: 'must be an https address (or http on localhost) ending in /stripe/callback' },
    ),
    STRIPE_AUTHORIZE_URL: optionalString.refine(
      (value) => value === undefined || isAddressOn('stripe.com', value),
      { error: 'must be an https address on stripe.com' },
    ),
    STRIPE_APP_ID: optionalString.refine(
      (value) => value === undefined || /^app_[A-Za-z0-9]+$/.test(value),
      { error: 'must look like app_123' },
    ),
    /**
     * How often connected Stripe accounts are synced automatically, in minutes.
     * Default 360 (every 6 hours); 0 turns automatic syncing off.
     */
    STRIPE_SYNC_INTERVAL_MINUTES: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(0).max(10080).default(360),
    ),
    /**
     * How often connected stores are synced automatically, in minutes.
     * Default 360 (every 6 hours); 0 turns automatic syncing off.
     */
    SHOPIFY_SYNC_INTERVAL_MINUTES: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(0).max(10080).default(360),
    ),
    /**
     * How often the background worker syncs each connected Google Ads account (campaigns and
     * daily figures), in minutes. Default 360 (every 6 hours); 0 turns it off.
     */
    GOOGLE_ADS_SYNC_INTERVAL_MINUTES: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(0).max(10080).default(360),
    ),
    /**
     * `true`: save each AI call's prompt and raw answer to `ai_contexts` (admin-only), for
     * replaying calls against other models and prompts and judging them later. Default
     * `false`: nothing is stored. Switch it on only once the Privacy page and terms say so;
     * an admin can still opt single organizations out.
     */
    AI_CONTEXT_RECORDING: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    ),
    /**
     * `true`: the API also runs the background worker inside itself, for a host where a
     * separate worker costs extra (Render's free plan). It then only works while the API is
     * awake. Default `false`: run the worker on its own (`pnpm dev:worker`, `node dist/worker.js`).
     */
    RUN_WORKER_IN_API: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .enum(['true', 'false'])
        .default('false')
        .transform((value) => value === 'true'),
    ),
    /**
     * How many proxies sit between visitors and this API (a host's load balancer is one).
     * Default 0: the API is reached directly, as in development. When it is right, rate
     * limiting counts each visitor's own address; when it is too low, every visitor shares the
     * proxy's address and one limit; when it is too high, a visitor can fake their address.
     */
    TRUST_PROXY: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(0).max(10).default(0),
    ),
    /**
     * How many requests one Zapier connection may make a minute (`/api/v1/zapier/*`).
     * Default 120. Counted per connection in this process's memory.
     */
    ZAPIER_RATE_LIMIT_PER_MINUTE: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(1).max(6000).default(120),
    ),
    /**
     * Zapier connects with OAuth 2.0, and AdNest is the authorization server for this one
     * client. All three or none; without them nothing can connect. The id and secret are
     * values AdNest's owner makes up and types into Zapier's developer platform (the secret
     * at least 32 characters, random). The redirect addresses are the ones Zapier shows for
     * the integration, comma-separated, each https and compared as exact text.
     */
    ZAPIER_OAUTH_CLIENT_ID: optionalString.pipe(z.string().max(200).optional()),
    ZAPIER_OAUTH_CLIENT_SECRET: optionalString.pipe(
      z.string().min(32, { error: 'must be at least 32 characters' }).max(500).optional(),
    ),
    ZAPIER_OAUTH_REDIRECT_URIS: z
      .string()
      .optional()
      .transform((value) => {
        const list = (value ?? '')
          .split(',')
          .map((uri) => uri.trim())
          .filter(Boolean);
        return list.length > 0 ? list : undefined;
      })
      .refine(
        (list) =>
          list === undefined ||
          list.every(
            (uri) =>
              uri.length <= 2000 &&
              URL.canParse(uri) &&
              new URL(uri).protocol === 'https:' &&
              new URL(uri).hash === '',
          ),
        { error: 'must be https addresses without a #fragment, separated by commas' },
      ),
    /**
     * Which model provider answers AI requests. Optional: when not set, the first provider
     * below whose settings are filled in is used (OpenRouter, then Ollama, then Anthropic,
     * then OpenAI-compatible). The list of providers lives in lib/ai/index.ts.
     */
    AI_PROVIDER: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z.enum(['openrouter', 'ollama', 'anthropic', 'openai_compatible']).optional(),
    ),
    /**
     * OpenRouter API key. OPENROUTER_MODEL is optional; the default (openai/gpt-oss-120b) is
     * set in lib/ai/openrouter.ts.
     */
    OPENROUTER_API_KEY: optionalString,
    OPENROUTER_MODEL: optionalString,
    /**
     * A model per kind of work (lib/ai/models.ts), as OpenRouter model ids. Each is optional;
     * one not set uses OPENROUTER_MODEL (or its default). ROUTINE: most requests; COMPLEX:
     * strategy, campaign plans and large accounts; REVIEWER: a second look at risky
     * proposals. The provider routing and privacy settings below apply to all three.
     */
    OPENROUTER_MODEL_ROUTINE: modelId,
    OPENROUTER_MODEL_COMPLEX: modelId,
    OPENROUTER_MODEL_REVIEWER: modelId,
    /**
     * OpenRouter provider routing (lib/ai/openrouter.ts; checked against OpenRouter's
     * provider-routing docs on 2026-11-28). Every one is optional; an empty value counts as
     * not set, and a field that is not set is not sent, so OpenRouter's own default applies.
     * - ORDER: providers to try first, in order, as OpenRouter's slugs (e.g. `deepinfra`).
     * - ONLY: the only providers allowed. With ORDER too, every ORDER entry must be in ONLY.
     * - SORT: price | throughput | latency.
     * - ALLOW_FALLBACKS: true | false. Not set: OpenRouter's default (true).
     * - DATA_COLLECTION: deny (default) | allow. deny: only providers that do not collect data.
     * - ZDR: true (default) | false. true: only zero-data-retention endpoints.
     * The privacy settings are never loosened to make a request succeed: with no eligible
     * provider the request fails and says so.
     */
    OPENROUTER_PROVIDER_ORDER: providerList,
    OPENROUTER_PROVIDER_ONLY: providerList,
    OPENROUTER_PROVIDER_SORT: z.preprocess(
      emptyAsUnset,
      z
        .enum(['price', 'throughput', 'latency'], { error: 'must be price, throughput or latency' })
        .optional(),
    ),
    OPENROUTER_ALLOW_FALLBACKS: z.preprocess(emptyAsUnset, strictBoolean.optional()),
    OPENROUTER_DATA_COLLECTION: z.preprocess(
      emptyAsUnset,
      z.enum(['deny', 'allow'], { error: 'must be deny or allow' }).default('deny'),
    ),
    OPENROUTER_ZDR: z.preprocess(emptyAsUnset, strictBoolean.default(true)),
    /**
     * Anthropic API key for AI suggestions. ANTHROPIC_MODEL is optional; the default is set
     * in lib/ai/anthropic.ts.
     */
    ANTHROPIC_API_KEY: optionalString,
    ANTHROPIC_MODEL: optionalString,
    /**
     * Embedding model for knowledge search (lib/ai/embeddings.ts), served by the same provider
     * as the AI answers. Empty: knowledge is chosen by words and account signals only.
     */
    AI_EMBEDDING_MODEL: modelId,
    /**
     * A model served by Ollama, e.g. `llama3.1:8b`. No key is needed.
     * OLLAMA_BASE_URL defaults to http://localhost:11434.
     */
    OLLAMA_MODEL: optionalString,
    OLLAMA_BASE_URL: optionalString.refine((value) => value === undefined || URL.canParse(value), {
      error: 'must be a valid URL, e.g. http://localhost:11434',
    }),
    /**
     * A model on any server that speaks OpenAI's Chat Completions API (OpenAI, OpenRouter,
     * Groq, LM Studio, ...). Switched on by OPENAI_MODEL. OPENAI_BASE_URL defaults to
     * https://api.openai.com/v1; OPENAI_API_KEY may be empty for a local server.
     */
    OPENAI_MODEL: optionalString,
    OPENAI_API_KEY: optionalString,
    OPENAI_BASE_URL: optionalString.refine((value) => value === undefined || URL.canParse(value), {
      error: 'must be a valid URL, e.g. https://api.openai.com/v1',
    }),
    /**
     * The public HTTPS address Shopify sends webhooks to, e.g. a tunnel to this machine
     * during development. Optional: without it (or an HTTPS API_PUBLIC_URL) stores are not
     * subscribed to webhooks and only the regular syncs run.
     */
    WEBHOOK_PUBLIC_URL: optionalString.refine(
      (value) => value === undefined || (URL.canParse(value) && value.startsWith('https://')),
      { error: 'must be an https:// address, e.g. https://abc.trycloudflare.com' },
    ),
    /** Where this API is reachable from a browser; Google redirects back to it. */
    API_PUBLIC_URL: optionalString.refine((value) => value === undefined || URL.canParse(value), {
      error: 'must be a valid URL, e.g. https://api.example.com',
    }),
    /**
     * Sandboxes for running generated code (lib/sandbox, services/sandboxService.ts), through
     * Daytona. Switched on by DAYTONA_API_KEY (Daytona Dashboard > Keys); it stays in the API
     * and is never sent to the web app. DAYTONA_TARGET: the region (e.g. `us`, `eu`); not set,
     * the Daytona organization's default. SANDBOX_MAX_MINUTES: how long a sandbox may live
     * before Daytona deletes it on its own, even if AdNest never does (default 15, 5 to 120).
     */
    DAYTONA_API_KEY: optionalString,
    DAYTONA_TARGET: z.preprocess(
      emptyAsUnset,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, { error: 'must be a Daytona region such as us or eu' })
        .optional(),
    ),
    SANDBOX_MAX_MINUTES: z.preprocess(
      emptyAsUnset,
      z.coerce.number().int().min(5).max(120).default(15),
    ),
    /** Prices for the internal AI cost estimate (see `aiPrices` above). Optional. */
    AI_PRICES: aiPrices,
    /**
     * Email AdNest sends itself (lib/email): the daily "changes are waiting for your approval"
     * email. Switched on when both are set; one without the other is a mistake. EMAIL_FROM is
     * the sender, "AdNest <notifications@your-domain>", on a domain verified in Resend.
     */
    RESEND_API_KEY: optionalString,
    EMAIL_FROM: optionalString.refine(
      (value) => value === undefined || /\S+@\S+\.\S+/.test(value),
      {
        error: 'must contain an email address, e.g. AdNest <notifications@example.com>',
      },
    ),
    CONNECTIONS_ENCRYPTION_KEY: z
      .string()
      .optional()
      .transform((value) => value || undefined)
      .refine((value) => value === undefined || decodeEncryptionKey(value) !== null, {
        error: 'must be 32 random bytes, base64-encoded',
      }),
  })
  // OpenRouter does not document how `order` and `only` combine, so only the case that
  // cannot be read two ways is allowed: the preferred order stays inside the allowlist.
  .superRefine((env, context) => {
    const zapier = [
      'ZAPIER_OAUTH_CLIENT_ID',
      'ZAPIER_OAUTH_CLIENT_SECRET',
      'ZAPIER_OAUTH_REDIRECT_URIS',
    ] as const;
    const zapierSet = zapier.filter((name) => env[name] !== undefined);
    if (zapierSet.length > 0 && zapierSet.length < zapier.length) {
      for (const name of zapier.filter((n) => env[n] === undefined)) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: `is needed with ${zapierSet.join(' and ')}`,
        });
      }
    }
    const email = ['RESEND_API_KEY', 'EMAIL_FROM'] as const;
    const emailSet = email.filter((name) => env[name] !== undefined);
    if (emailSet.length === 1) {
      context.addIssue({
        code: 'custom',
        path: [email.find((name) => env[name] === undefined)!],
        message: `is needed with ${emailSet[0]}`,
      });
    }
    const only = env.OPENROUTER_PROVIDER_ONLY;
    const outside = only
      ? (env.OPENROUTER_PROVIDER_ORDER ?? []).filter((slug) => !only.includes(slug))
      : [];
    if (outside.length > 0) {
      context.addIssue({
        code: 'custom',
        path: ['OPENROUTER_PROVIDER_ORDER'],
        message: `names ${outside.join(', ')}, which is not in OPENROUTER_PROVIDER_ONLY`,
      });
    }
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
    // The variable's name, even when the problem is inside it (one entry of a list).
    const name = issue.path.length > 0 ? String(issue.path[0]) : '(root)';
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
