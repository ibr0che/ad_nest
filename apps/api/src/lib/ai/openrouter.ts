import type { AiClient } from './client';
import { createOpenAiCompatibleClient } from './openaiCompatible';

/**
 * OpenRouter (https://openrouter.ai): one key, many models from many hosting companies.
 * It speaks OpenAI's Chat Completions API, so this is the OpenAI-compatible client with
 * OpenRouter's address, a default model and its routing options. Checked against
 * OpenRouter's API reference on 2026-11-27.
 */

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';

/** OpenAI's open-weight 120B model. */
export const DEFAULT_OPENROUTER_MODEL = 'openai/gpt-oss-120b';

export function createOpenRouterClient(options: {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): AiClient {
  return createOpenAiCompatibleClient({
    provider: 'openrouter',
    baseUrl: OPENROUTER_URL,
    apiKey: options.apiKey,
    model: options.model ?? DEFAULT_OPENROUTER_MODEL,
    fetch: options.fetch,
    timeoutMs: options.timeoutMs,
    extraBody: {
      provider: {
        // Only hosts that honour the JSON shape we ask for; others would answer free text.
        require_parameters: true,
        // Customers' campaign figures are sent: only hosts that do not store or train on them.
        data_collection: 'deny',
      },
    },
    // No HTTP-Referer or X-Title header: they are optional and would name this app.
  });
}
