import type { Env } from '../../config/env';
import { createAnthropicClient } from './anthropic';
import { modelFor, type AiClient } from './client';
import { createEmbeddings } from './embeddings';
import { createHelpSearch } from './helpSearch';
import { createWebResearch } from './webResearch';
import { createOllamaClient, DEFAULT_OLLAMA_URL } from './ollama';
import { createOpenAiCompatibleClient, DEFAULT_OPENAI_URL } from './openaiCompatible';
import {
  createOpenRouterClient,
  OPENROUTER_URL,
  providerRouting,
  type OpenRouterRouting,
} from './openrouter';

export * from './client';
export * from './models';

/** OpenRouter's routing and privacy settings: the same for answers and for embeddings. */
const openRouterRouting = (env: Env): OpenRouterRouting => ({
  order: env.OPENROUTER_PROVIDER_ORDER,
  only: env.OPENROUTER_PROVIDER_ONLY,
  sort: env.OPENROUTER_PROVIDER_SORT,
  allowFallbacks: env.OPENROUTER_ALLOW_FALLBACKS,
  dataCollection: env.OPENROUTER_DATA_COLLECTION,
  zdr: env.OPENROUTER_ZDR,
});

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
            routing: openRouterRouting(env),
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
 * The client with embeddings from the same provider and key, when AI_EMBEDDING_MODEL is set:
 * an owner's question then goes to no company it did not already go to.
 */
function withEmbeddings(client: AiClient, env: Env): AiClient {
  const model = env.AI_EMBEDDING_MODEL;
  if (!model) return client;
  switch (client.provider) {
    case 'openrouter': {
      // `require_parameters` is about the JSON shape of answers; embeddings have none.
      const { require_parameters: _, ...provider } = providerRouting(openRouterRouting(env));
      return {
        ...client,
        embeddings: createEmbeddings({
          baseUrl: OPENROUTER_URL,
          apiKey: env.OPENROUTER_API_KEY,
          model,
          extraBody: { provider },
        }),
      };
    }
    case 'ollama':
      return {
        ...client,
        embeddings: createEmbeddings({
          baseUrl: `${(env.OLLAMA_BASE_URL ?? DEFAULT_OLLAMA_URL).replace(/\/+$/, '')}/v1`,
          model,
        }),
      };
    case 'openai_compatible':
      return {
        ...client,
        embeddings: createEmbeddings({
          baseUrl: env.OPENAI_BASE_URL ?? DEFAULT_OPENAI_URL,
          apiKey: env.OPENAI_API_KEY,
          model,
        }),
      };
    default:
      throw new Error(`AI_EMBEDDING_MODEL is set but "${client.provider}" has no embeddings`);
  }
}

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
    return withHelpSearch(withEmbeddings(client, env), env);
  }
  for (const provider of PROVIDERS) {
    const client = provider.create(env);
    if (client) return withHelpSearch(withEmbeddings(client, env), env);
  }
  return null;
}

/**
 * Google Ads Help lookups and niche research through OpenRouter's web search, with the same
 * routing and privacy settings. The help search sends only the owner's question; research sends
 * the business's public-facing facts (services, places, competitors' names, search themes).
 * Search queries also reach the search engine (Exa), which OpenRouter's privacy routing does
 * not cover.
 */
function withHelpSearch(client: AiClient, env: Env): AiClient {
  if (client.provider !== 'openrouter' || !env.OPENROUTER_API_KEY) return client;
  const extraBody = { provider: providerRouting(openRouterRouting(env)) };
  return {
    ...client,
    helpSearch: createHelpSearch({
      baseUrl: OPENROUTER_URL,
      apiKey: env.OPENROUTER_API_KEY,
      model: modelFor(client),
      extraBody,
    }),
    // Niche research on the complex model: it plans searches and weighs what it read.
    webResearch: createWebResearch({
      baseUrl: OPENROUTER_URL,
      apiKey: env.OPENROUTER_API_KEY,
      model: modelFor(client, 'COMPLEX_ANALYSIS'),
      extraBody,
    }),
  };
}
