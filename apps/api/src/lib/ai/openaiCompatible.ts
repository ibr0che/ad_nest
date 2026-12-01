import { z } from 'zod';
import { AiError, isLocalUrl, parseJsonAnswer, type AiClient } from './client';
import { selectModel, type AiModels } from './models';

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

/** An error some gateways (OpenRouter) put inside a reply, even one sent with status 200. */
const embeddedErrorSchema = z.object({ message: z.string().optional() }).nullish();

const responseSchema = z.object({
  model: z.string().optional(),
  error: embeddedErrorSchema,
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        error: embeddedErrorSchema,
        message: z
          .object({ content: z.string().nullish(), refusal: z.string().nullish() })
          .nullish(),
      }),
    )
    .optional(),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      /** OpenRouter: what the call cost, in credits (one US dollar each). */
      cost: z.number().nonnegative().optional(),
    })
    .nullish(),
});

/**
 * Strict structured output accepts only a subset of JSON Schema, and `default` is not in it.
 * A field with a default is still listed as required, so nothing is lost by removing it.
 */
function withoutDefaults(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutDefaults);
  if (typeof schema !== 'object' || schema === null) return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => key !== 'default')
      .map(([key, value]) => [key, withoutDefaults(value)]),
  );
}

export function createOpenAiCompatibleClient(options: {
  model: string;
  baseUrl?: string;
  /** Left out for a local server that needs none. */
  apiKey?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** The id shown for this client. A named service built on this client sets its own. */
  provider?: string;
  /** Extra fields for the request body, for services with options of their own. */
  extraBody?: Record<string, unknown>;
  /** A model per task role. Absent: `model` answers every task. */
  models?: AiModels;
}): AiClient {
  const doFetch = options.fetch ?? fetch;
  const baseUrl = (options.baseUrl ?? DEFAULT_OPENAI_URL).replace(/\/+$/, '');
  const url = `${baseUrl}/chat/completions`;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;

  return {
    provider: options.provider ?? 'openai_compatible',
    local: isLocalUrl(baseUrl),
    model: options.model,
    ...(options.models ? { models: options.models } : {}),
    async generate({ system, user, schema, task }) {
      const model = options.models
        ? selectModel(options.models, task ?? 'ROUTINE_ANALYSIS')
        : options.model;
      const jsonSchema = withoutDefaults(z.toJSONSchema(schema));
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
            ...options.extraBody,
            model,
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
        const said = `Model server error ${response.status}${detail && `: ${detail}`}`;
        // OpenRouter's documented codes (its errors page, 2026-11-28): 402 no credit left;
        // 503 "no available model provider that meets your routing requirements".
        if (response.status === 402) throw new AiError('out_of_credit', said);
        if (
          (response.status === 503 &&
            /routing requirements|no available model provider/i.test(detail)) ||
          (response.status === 404 && /no endpoints/i.test(detail))
        ) {
          throw new AiError('no_eligible_provider', said);
        }
        throw new AiError('unavailable', said);
      }

      const body = responseSchema.safeParse(await response.json().catch(() => null));
      if (!body.success) {
        throw new AiError(
          'invalid_output',
          'The model server’s reply was not in the expected format',
        );
      }
      const choice = body.data.choices?.[0];
      const embedded = body.data.error ?? choice?.error;
      if (embedded || choice?.finish_reason === 'error') {
        throw new AiError(
          'unavailable',
          `Model server error: ${(embedded?.message ?? 'the model failed while answering').slice(0, 200)}`,
        );
      }
      if (!choice?.message) {
        throw new AiError(
          'invalid_output',
          'The model server’s reply was not in the expected format',
        );
      }
      if (choice.message.refusal || choice.finish_reason === 'content_filter') {
        throw new AiError('refused', 'The model declined the request');
      }
      if (choice.finish_reason === 'length') {
        throw new AiError('cut_off', 'The answer was cut off before it finished');
      }
      return {
        output: parseJsonAnswer(choice.message.content ?? '', schema),
        model: body.data.model ?? model,
        usage: {
          input_tokens: body.data.usage?.prompt_tokens ?? 0,
          output_tokens: body.data.usage?.completion_tokens ?? 0,
          ...(body.data.usage?.cost !== undefined
            ? { estimated_cost_micros: Math.round(body.data.usage.cost * 1_000_000) }
            : {}),
        },
      };
    },
  };
}
