import type { AiClient } from './client';
import { describeModels, resolveModels, type AiModels } from './models';
import { createOpenAiCompatibleClient } from './openaiCompatible';

/**
 * OpenRouter (https://openrouter.ai): one key, many models from many hosting companies.
 * It speaks OpenAI's Chat Completions API, so this is the OpenAI-compatible client with
 * OpenRouter's address, a default model and its provider routing. Request shape checked
 * against OpenRouter's API reference on 2026-11-27; the `provider` object against its
 * provider-routing docs on 2026-11-28.
 */

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';

/** OpenAI's open-weight 120B model. */
export const DEFAULT_OPENROUTER_MODEL = 'openai/gpt-oss-120b';

/** The routing priorities OpenRouter accepts for `provider.sort`. */
export type ProviderSort = 'price' | 'throughput' | 'latency';

/**
 * Which hosting companies may answer, in what order. Built once from the environment
 * (`config/env.ts` validates it). A field left out is not sent, so OpenRouter's own default
 * applies. A future task-specific profile is simply another client with other routing.
 */
export type OpenRouterRouting = {
  /** Provider slugs to try first, in order. */
  order?: string[];
  /** The only provider slugs allowed. */
  only?: string[];
  sort?: ProviderSort;
  /** Not set: OpenRouter's default, which allows backup providers. */
  allowFallbacks?: boolean;
  /** deny: only providers that do not collect the data sent. */
  dataCollection: 'deny' | 'allow';
  /** Only zero-data-retention endpoints. */
  zdr: boolean;
};

/** AdNest's default: the strictest privacy, everything else left to OpenRouter. */
export const DEFAULT_OPENROUTER_ROUTING: OpenRouterRouting = { dataCollection: 'deny', zdr: true };

/**
 * The `provider` object sent with every request. Only configured fields are included.
 * `require_parameters` is always on and not configurable: it keeps away hosts that would
 * ignore the JSON shape we ask for, which every answer depends on.
 */
export function providerRouting(routing: OpenRouterRouting): Record<string, unknown> {
  return {
    require_parameters: true,
    data_collection: routing.dataCollection,
    ...(routing.zdr ? { zdr: true } : {}),
    ...(routing.order?.length ? { order: routing.order } : {}),
    ...(routing.only?.length ? { only: routing.only } : {}),
    ...(routing.sort ? { sort: routing.sort } : {}),
    ...(routing.allowFallbacks !== undefined ? { allow_fallbacks: routing.allowFallbacks } : {}),
  };
}

/** The routing in words, for the start-up log. Holds no secret. */
export function describeRouting(routing: OpenRouterRouting): string {
  return [
    routing.only?.length ? `only ${routing.only.join(', ')}` : null,
    routing.order?.length ? `order ${routing.order.join(' > ')}` : null,
    routing.sort ? `sorted by ${routing.sort}` : 'OpenRouter’s default order',
    `fallbacks ${routing.allowFallbacks === false ? 'off' : 'on'}`,
    `data collection ${routing.dataCollection === 'deny' ? 'denied' : 'allowed'}`,
    `zero data retention ${routing.zdr ? 'required' : 'not required'}`,
  ]
    .filter(Boolean)
    .join('; ');
}

export function createOpenRouterClient(options: {
  apiKey: string;
  model?: string;
  /** A model per task role (OPENROUTER_MODEL_ROUTINE / _COMPLEX / _REVIEWER); unset: `model`. */
  models?: Partial<AiModels>;
  routing?: OpenRouterRouting;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): AiClient {
  const routing = options.routing ?? DEFAULT_OPENROUTER_ROUTING;
  // Every role uses the same routing and privacy settings: only the model id differs.
  const models = resolveModels(options.model ?? DEFAULT_OPENROUTER_MODEL, options.models);
  return {
    ...createOpenAiCompatibleClient({
      provider: 'openrouter',
      baseUrl: OPENROUTER_URL,
      apiKey: options.apiKey,
      model: models.routine,
      models,
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      extraBody: { provider: providerRouting(routing) },
      // No HTTP-Referer or X-Title header: they are optional and would name this app.
    }),
    settings: `${describeModels(models)}; ${describeRouting(routing)}`,
  };
}
