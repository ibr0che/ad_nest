import { z } from 'zod';
import { AiError, isLocalUrl, parseJsonAnswer, type AiClient } from './client';

/**
 * Any server that speaks OpenAI's Chat Completions API: OpenAI itself, and the many hosted
 * and local servers that copy it (OpenRouter, Groq, Gemini's compatibility endpoint,
 * LM Studio, llama.cpp, vLLM, ...). Same contract as the other clients: one prompt in, JSON
 * in a fixed shape out, no tools.
 *
 * Only what every such server accepts is sent. No temperature and no token limit: some
 * current models reject one or the other.
 */

export const DEFAULT_OPENAI_URL = 'https://api.openai.com/v1';

/** A local model can take minutes; after this the request is abandoned. */
const TIMEOUT_MS = 5 * 60 * 1000;

const responseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({ content: z.string().nullish(), refusal: z.string().nullish() }),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() })
    .nullish(),
});

export function createOpenAiCompatibleClient(options: {
  model: string;
  baseUrl?: string;
  /** Left out for a local server that needs none. */
  apiKey?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): AiClient {
  const doFetch = options.fetch ?? fetch;
  const baseUrl = (options.baseUrl ?? DEFAULT_OPENAI_URL).replace(/\/+$/, '');
  const url = `${baseUrl}/chat/completions`;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;

  return {
    provider: 'openai_compatible',
    local: isLocalUrl(baseUrl),
    model: options.model,
    async generate({ system, user, schema }) {
      const jsonSchema = z.toJSONSchema(schema);
      let response: Response;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
          },
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            model: options.model,
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'answer', strict: true, schema: jsonSchema },
            },
            messages: [
              { role: 'system', content: system },
              {
                role: 'user',
                // Servers that ignore `response_format` still see the shape here.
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
            ? `The model did not answer within ${Math.round(timeoutMs / 1000)}s`
            : `The model server could not be reached at ${baseUrl}`,
        );
      }

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new AiError('not_authorized', 'The model server rejected the API key');
        }
        if (response.status === 429) {
          throw new AiError('rate_limited', 'The model server’s rate limit was reached');
        }
        // Usually { "error": { "message": ... } }; anything else is reported by status only.
        const detail = await response
          .json()
          .then((body: unknown) => {
            const parsed = z.object({ error: z.object({ message: z.string() }) }).safeParse(body);
            return parsed.success ? parsed.data.error.message.slice(0, 200) : '';
          })
          .catch(() => '');
        throw new AiError(
          'unavailable',
          `Model server error ${response.status}${detail && `: ${detail}`}`,
        );
      }

      const body = responseSchema.safeParse(await response.json().catch(() => null));
      if (!body.success) {
        throw new AiError(
          'invalid_output',
          'The model server’s reply was not in the expected format',
        );
      }
      const choice = body.data.choices[0]!;
      if (choice.message.refusal || choice.finish_reason === 'content_filter') {
        throw new AiError('refused', 'The model declined the request');
      }
      if (choice.finish_reason === 'length') {
        throw new AiError('cut_off', 'The answer was cut off before it finished');
      }
      return {
        output: parseJsonAnswer(choice.message.content ?? '', schema),
        model: body.data.model ?? options.model,
        usage: {
          input_tokens: body.data.usage?.prompt_tokens ?? 0,
          output_tokens: body.data.usage?.completion_tokens ?? 0,
        },
      };
    },
  };
}
