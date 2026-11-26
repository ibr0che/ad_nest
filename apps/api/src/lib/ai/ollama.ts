import { z } from 'zod';
import { AiError, isLocalUrl, parseJsonAnswer, type AiClient } from './client';

/**
 * A model served by Ollama (https://ollama.com), usually on this machine: no API key and no
 * cost per request. Same contract as the Anthropic client: one prompt in, JSON in a fixed
 * shape out, no tools. Uses Ollama's own /api/chat endpoint.
 */

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';

/**
 * Ollama's default context window is small and a longer prompt is cut without warning,
 * so the size is always stated. The review prompt is a few thousand tokens.
 */
const CONTEXT_TOKENS = 8192;

/** A small model on a CPU can take minutes; after this the request is abandoned. */
const TIMEOUT_MS = 5 * 60 * 1000;

const responseSchema = z.object({
  model: z.string().optional(),
  message: z.object({ content: z.string() }),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

export function createOllamaClient(options: {
  model: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): AiClient {
  const doFetch = options.fetch ?? fetch;
  const baseUrl = options.baseUrl ?? DEFAULT_OLLAMA_URL;
  const url = new URL('/api/chat', baseUrl).toString();

  return {
    provider: 'ollama',
    local: isLocalUrl(baseUrl),
    model: options.model,
    async generate({ system, user, schema }) {
      const jsonSchema = z.toJSONSchema(schema);
      let response: Response;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
          body: JSON.stringify({
            model: options.model,
            stream: false,
            // Ollama constrains the answer to this schema.
            format: jsonSchema,
            options: { temperature: 0, num_ctx: CONTEXT_TOKENS },
            messages: [
              { role: 'system', content: system },
              {
                role: 'user',
                // Ollama's guidance: small models follow the shape better when they also see it.
                content: `${user}\n\nAnswer with JSON only, matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`,
              },
            ],
          }),
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError';
        throw new AiError(
          'unavailable',
          timedOut
            ? `Ollama did not answer within ${Math.round((options.timeoutMs ?? TIMEOUT_MS) / 1000)}s`
            : `Ollama could not be reached at ${url}. Is it running?`,
        );
      }

      if (!response.ok) {
        // Typically 404 with { "error": "model ... not found" } when the model is not pulled.
        const detail = await response
          .json()
          .then((body: unknown) =>
            typeof body === 'object' && body !== null && 'error' in body
              ? String(body.error).slice(0, 200)
              : '',
          )
          .catch(() => '');
        throw new AiError(
          'unavailable',
          `Ollama error ${response.status}${detail && `: ${detail}`}`,
        );
      }

      const body = responseSchema.safeParse(await response.json().catch(() => null));
      if (!body.success) {
        throw new AiError('invalid_output', 'Ollama’s reply was not in the expected format');
      }
      if (body.data.done_reason === 'length') {
        throw new AiError('cut_off', 'The answer was cut off before it finished');
      }
      return {
        output: parseJsonAnswer(body.data.message.content, schema),
        model: body.data.model ?? options.model,
        usage: {
          input_tokens: body.data.prompt_eval_count ?? 0,
          output_tokens: body.data.eval_count ?? 0,
        },
      };
    },
  };
}
