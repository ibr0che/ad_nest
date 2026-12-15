import { z } from 'zod';
import { AiError, normalizeUrl, parseJsonAnswer, type AiWebResearch } from './client';

/**
 * Public web research through OpenRouter's server tools `openrouter:web_search` and
 * `openrouter:web_fetch` (Responses API), checked against OpenRouter's docs on 2026-12-15.
 * The tools are in beta there, and the docs do not say whether they combine with strict
 * structured output, so the JSON shape is asked for in the instructions and read from the text.
 *
 * Search queries go to Exa, as for the help search; pages are fetched by OpenRouter itself
 * (engine `openrouter`). Neither is covered by OpenRouter's privacy routing.
 */

/** Research reads several pages; nobody waits on it (it runs after the request answered). */
const TIMEOUT_MS = 4 * 60 * 1000;
/** Searches and fetches together, per run. */
const MAX_TOOL_CALLS = 12;

const usageSchema = z
  .object({
    input_tokens: z.number().optional(),
    output_tokens: z.number().optional(),
    cost: z.number().nonnegative().optional(),
  })
  .nullish();
const responseSchema = z.object({
  model: z.string().optional(),
  status: z.string().optional(),
  output: z.array(z.record(z.string(), z.unknown())),
  usage: usageSchema,
});
const partSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
  annotations: z
    .array(
      z.object({
        type: z.string(),
        url: z.string().optional(),
        url_citation: z.object({ url: z.string() }).optional(),
      }),
    )
    .optional(),
});

/** Every `url` string anywhere inside a tool-call item (search results, fetched pages). */
function urlsIn(value: unknown, found: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) urlsIn(item, found);
  } else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'url' && typeof inner === 'string') {
        const url = normalizeUrl(inner);
        if (url) found.add(url);
      } else urlsIn(inner, found);
    }
  }
}

/**
 * The answer text and the pages the run saw, from a Responses API reply. Pure. Seen pages are
 * those in the tool-call items and the answer's url citations; the answer's own words are not
 * a source.
 */
export function readResearchReply(body: unknown): {
  text: string;
  seenUrls: string[];
  model: string | null;
  usage: z.infer<typeof usageSchema>;
  incomplete: boolean;
} {
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) {
    throw new AiError('invalid_output', 'The research reply was not in the expected format');
  }
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const item of parsed.data.output) {
    if (item.type !== 'message') {
      urlsIn(item, seen);
      continue;
    }
    for (const raw of Array.isArray(item.content) ? item.content : []) {
      const part = partSchema.safeParse(raw);
      if (!part.success || part.data.type !== 'output_text') continue;
      texts.push(part.data.text ?? '');
      for (const annotation of part.data.annotations ?? []) {
        if (annotation.type !== 'url_citation') continue;
        const url = normalizeUrl(annotation.url_citation?.url ?? annotation.url ?? '');
        if (url) seen.add(url);
      }
    }
  }
  return {
    text: texts.join('\n').trim(),
    seenUrls: [...seen],
    model: parsed.data.model ?? null,
    usage: parsed.data.usage,
    incomplete: parsed.data.status === 'incomplete',
  };
}

export function createWebResearch(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Extra fields for the request body, e.g. OpenRouter's provider routing. */
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}): AiWebResearch {
  const doFetch = options.fetch ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, '')}/responses`;
  return {
    async research({ instructions, input, schema }) {
      const jsonSchema = z.toJSONSchema(schema);
      let response: Response;
      try {
        response = await doFetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${options.apiKey}`,
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
          body: JSON.stringify({
            ...options.extraBody,
            model: options.model,
            instructions: `${instructions}\n\nWhen done, answer with JSON only, matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`,
            input,
            tools: [
              { type: 'openrouter:web_search', parameters: { engine: 'exa', max_results: 5 } },
              {
                type: 'openrouter:web_fetch',
                parameters: { engine: 'openrouter', max_uses: 6, max_content_tokens: 8000 },
              },
            ],
            max_tool_calls: MAX_TOOL_CALLS,
          }),
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError';
        throw new AiError(
          'unavailable',
          timedOut
            ? 'The research did not finish in time'
            : 'The research server could not be reached',
        );
      }
      if (!response.ok) {
        const failure =
          response.status === 401 || response.status === 403
            ? 'not_authorized'
            : response.status === 429
              ? 'rate_limited'
              : response.status === 402
                ? 'out_of_credit'
                : 'unavailable';
        throw new AiError(failure, `Research error ${response.status}`);
      }
      const reply = readResearchReply(await response.json().catch(() => null));
      if (reply.incomplete) throw new AiError('cut_off', 'The research stopped before it finished');
      // Some models put a sentence before or after the JSON despite the instructions.
      const start = reply.text.indexOf('{');
      const end = reply.text.lastIndexOf('}');
      const output = parseJsonAnswer(start >= 0 ? reply.text.slice(start, end + 1) : '', schema);
      return {
        output,
        seenUrls: reply.seenUrls,
        model: reply.model ?? options.model,
        usage: {
          input_tokens: reply.usage?.input_tokens ?? 0,
          output_tokens: reply.usage?.output_tokens ?? 0,
          ...(reply.usage?.cost !== undefined
            ? { estimated_cost_micros: Math.round(reply.usage.cost * 1_000_000) }
            : {}),
        },
      };
    },
  };
}
