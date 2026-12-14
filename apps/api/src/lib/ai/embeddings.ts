import { z } from 'zod';
import { AiError, type AiEmbeddings } from './client';

/**
 * Embeddings from any server that speaks OpenAI's Embeddings API: OpenAI, OpenRouter and
 * Ollama (under /v1) all do. Checked against OpenRouter's and Ollama's docs on 2026-12-13.
 */

/** Short: an owner is waiting, and the caller answers without embeddings when this fails. */
const TIMEOUT_MS = 10_000;

const responseSchema = z.object({
  data: z.array(z.object({ index: z.number().int(), embedding: z.array(z.number()).min(1) })),
});

export function createEmbeddings(options: {
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** Extra fields for the request body, e.g. OpenRouter's provider routing. */
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}): AiEmbeddings {
  const doFetch = options.fetch ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, '')}/embeddings`;
  return {
    model: options.model,
    async embed(texts) {
      let response: Response;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
          body: JSON.stringify({ ...options.extraBody, model: options.model, input: texts }),
        });
      } catch {
        throw new AiError('unavailable', 'The embedding server did not answer');
      }
      if (!response.ok) {
        throw new AiError('unavailable', `Embedding server error ${response.status}`);
      }
      const body = responseSchema.safeParse(await response.json().catch(() => null));
      const vectors = body.success
        ? [...body.data.data].sort((a, b) => a.index - b.index).map((row) => row.embedding)
        : [];
      if (vectors.length !== texts.length) {
        throw new AiError('invalid_output', 'The embedding server’s reply was not as expected');
      }
      return vectors;
    },
  };
}
