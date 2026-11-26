import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { AiError, type AiClient, type AiUsage } from './client';

/**
 * The only code that talks to Anthropic. It sends a prompt and gets back JSON in a fixed
 * shape. The model is given no tools: it cannot read or change anything by itself, so
 * everything it "does" is whatever the caller chooses to do with its answer.
 */

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

/** Room for the model's reasoning plus a short JSON answer; small enough not to need streaming. */
const MAX_TOKENS = 16000;

/**
 * Models that can hand a declined request to another model on Anthropic's side. Other
 * models reject the option, so it is only sent for these.
 */
const MODELS_WITH_FALLBACK = new Set([
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
  'claude-fable-5-2',
  'claude-fable-5-1',
]);

export function createAnthropicClient(options: {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
}): AiClient {
  const client = new Anthropic({ apiKey: options.apiKey, fetch: options.fetch });
  const model = options.model ?? DEFAULT_ANTHROPIC_MODEL;

  return {
    provider: 'anthropic',
    local: false,
    model,
    async generate({ system, user, schema }) {
      let message;
      try {
        message = await client.beta.messages.parse({
          model,
          max_tokens: MAX_TOKENS,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { format: betaZodOutputFormat(schema) },
          ...(MODELS_WITH_FALLBACK.has(model)
            ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
            : {}),
        });
      } catch (error) {
        // Most specific first; every class below extends APIError.
        if (
          error instanceof Anthropic.AuthenticationError ||
          error instanceof Anthropic.PermissionDeniedError
        ) {
          throw new AiError('not_authorized', 'Anthropic rejected the API key');
        }
        if (error instanceof Anthropic.RateLimitError) {
          throw new AiError('rate_limited', 'Anthropic rate limit reached');
        }
        if (error instanceof Anthropic.APIError) {
          throw new AiError('unavailable', `Anthropic API error ${error.status}: ${error.message}`);
        }
        // The SDK could not read the answer as the requested shape.
        throw new AiError(
          'invalid_output',
          error instanceof Error ? error.message : 'Unreadable answer',
        );
      }

      const usage: AiUsage = {
        input_tokens:
          message.usage.input_tokens +
          (message.usage.cache_creation_input_tokens ?? 0) +
          (message.usage.cache_read_input_tokens ?? 0),
        output_tokens: message.usage.output_tokens,
      };
      if (message.stop_reason === 'refusal') {
        throw new AiError('refused', 'The model declined the request');
      }
      if (message.stop_reason === 'max_tokens') {
        throw new AiError('cut_off', 'The answer was cut off before it finished');
      }
      if (message.parsed_output === null || message.parsed_output === undefined) {
        throw new AiError('invalid_output', 'The answer was not in the requested shape');
      }
      return { output: message.parsed_output, model: message.model, usage };
    },
  };
}
