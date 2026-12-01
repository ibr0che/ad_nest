import type { Env } from '../../config/env';
import { createAnthropicClient } from './anthropic';
import type { AiClient } from './client';
import { createOllamaClient } from './ollama';
import { createOpenAiCompatibleClient } from './openaiCompatible';
import { createOpenRouterClient } from './openrouter';

export * from './client';
export * from './models';

/**
 * Every model provider this server can use. This list is the only place that knows them.
 *
 * To add one:
 *   1. Write `lib/ai/<name>.ts` exporting a function that returns an `AiClient` (see
 *      `client.ts`). Copy `openaiCompatible.ts` for an HTTP API.
 *   2. Add its settings to `config/env.ts` and `.env.example`.
 *   3. Add an entry below, and its id to `AI_PROVIDER` in `config/env.ts`.
 * Nothing else changes: prompts, checks, services and the web app are provider-neutral.
 *
 * `create` returns null when the provider's settings are not filled in. When `AI_PROVIDER`
 * is not set, the first configured provider in this order is used.
 */
const PROVIDERS: Array<{ id: Env['AI_PROVIDER'] & string; create(env: Env): AiClient | null }> = [
  {
    id: 'openrouter',
    create: (env) =>
      env.OPENROUTER_API_KEY
        ? createOpenRouterClient({
            apiKey: env.OPENROUTER_API_KEY,
            model: env.OPENROUTER_MODEL,
            models: {
              routine: env.OPENROUTER_MODEL_ROUTINE,
              complex: env.OPENROUTER_MODEL_COMPLEX,
              reviewer: env.OPENROUTER_MODEL_REVIEWER,
            },
            routing: {
              order: env.OPENROUTER_PROVIDER_ORDER,
              only: env.OPENROUTER_PROVIDER_ONLY,
              sort: env.OPENROUTER_PROVIDER_SORT,
              allowFallbacks: env.OPENROUTER_ALLOW_FALLBACKS,
              dataCollection: env.OPENROUTER_DATA_COLLECTION,
              zdr: env.OPENROUTER_ZDR,
            },
          })
        : null,
  },
  {
    id: 'ollama',
    create: (env) =>
      env.OLLAMA_MODEL
        ? createOllamaClient({ model: env.OLLAMA_MODEL, baseUrl: env.OLLAMA_BASE_URL })
        : null,
  },
  {
    id: 'anthropic',
    create: (env) =>
      env.ANTHROPIC_API_KEY
        ? createAnthropicClient({ apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL })
        : null,
  },
  {
    id: 'openai_compatible',
    create: (env) =>
      env.OPENAI_MODEL
        ? createOpenAiCompatibleClient({
            model: env.OPENAI_MODEL,
            baseUrl: env.OPENAI_BASE_URL,
            apiKey: env.OPENAI_API_KEY,
          })
        : null,
  },
];

/**
 * The model client this server is configured for, or null when none is: AI features are
 * then switched off. Throws when `AI_PROVIDER` names a provider whose settings are missing,
 * so a typo stops the server at start-up instead of silently using another model.
 */
export function createAiClientFromEnv(env: Env): AiClient | null {
  if (env.AI_PROVIDER) {
    const chosen = PROVIDERS.find((provider) => provider.id === env.AI_PROVIDER)!;
    const client = chosen.create(env);
    if (!client) {
      throw new Error(
        `AI_PROVIDER is "${env.AI_PROVIDER}" but that provider's settings are not filled in`,
      );
    }
    return client;
  }
  for (const provider of PROVIDERS) {
    const client = provider.create(env);
    if (client) return client;
  }
  return null;
}
