import { z } from 'zod';
import { AiError, type AiHelpSearch, type HelpAnswer } from './client';

/**
 * Looks a question up in Google Ads Help through OpenRouter's web search server tool
 * (`openrouter:web_search`, Responses API), checked against OpenRouter's docs on 2026-12-15.
 * Only the question is sent, never account data. The model decides whether to search; it is
 * told to answer NONE when the help pages do not answer the question.
 */

/** Google Ads Help pages; anything else the search returns is dropped. */
const HELP_PAGE = /^https:\/\/support\.google\.com\/google-ads\/(answer|topic)\/\d+/;
/** Short: an owner is waiting, and the chat answers without it when this fails. */
const TIMEOUT_MS = 30_000;
const MAX_ANSWER_CHARS = 2500;
const MAX_SOURCES = 3;

const INSTRUCTIONS = `You look things up in Google Ads Help (support.google.com/google-ads) for a small business owner. If the question is about how Google Ads works or how to do something in Google Ads, search Google Ads Help and write what its pages say that answers it: the exact click path and steps as the pages give them, in plain sentences, at most 200 words. Use only what the pages say. If the question is about the owner's own figures or campaigns rather than Google Ads itself, is not about Google Ads, or the pages do not answer it, write only NONE.`;

const annotationSchema = z.object({
  type: z.string(),
  url: z.string().optional(),
  title: z.string().optional(),
  // OpenRouter's Chat Completions shape nests them; OpenAI's Responses shape does not.
  url_citation: z.object({ url: z.string(), title: z.string().optional() }).optional(),
});
const responseSchema = z.object({
  output: z.array(
    z.object({
      type: z.string(),
      content: z
        .array(
          z.object({
            type: z.string(),
            text: z.string().optional(),
            annotations: z.array(annotationSchema).optional(),
          }),
        )
        .optional(),
    }),
  ),
});

/** The help answer in a Responses API reply, or null when it holds no Google Ads Help page. Pure. */
export function readHelpAnswer(body: unknown): HelpAnswer | null {
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) return null;
  const parts = parsed.data.output
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text');
  const text = parts
    .map((part) => part.text ?? '')
    .join('\n')
    .trim();
  if (!text || /^none\.?$/i.test(text)) return null;
  const sources = new Map<string, string>();
  for (const annotation of parts.flatMap((part) => part.annotations ?? [])) {
    if (annotation.type !== 'url_citation') continue;
    const raw = annotation.url_citation?.url ?? annotation.url ?? '';
    const page = raw.match(HELP_PAGE)?.[0];
    if (page && !sources.has(page)) {
      sources.set(page, annotation.url_citation?.title ?? annotation.title ?? '');
    }
  }
  // An answer that cites no Google Ads Help page is the model's own words, not Google's.
  if (sources.size === 0) return null;
  return {
    text: text.slice(0, MAX_ANSWER_CHARS),
    sources: [...sources]
      .slice(0, MAX_SOURCES)
      .map(([url, title]) => ({ url, title: title.slice(0, 200) })),
  };
}

export function createHelpSearch(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Extra fields for the request body, e.g. OpenRouter's provider routing. */
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}): AiHelpSearch {
  const doFetch = options.fetch ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, '')}/responses`;
  return {
    async search(question) {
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
            instructions: INSTRUCTIONS,
            input: question,
            tools: [
              {
                type: 'openrouter:web_search',
                parameters: {
                  engine: 'exa',
                  max_results: MAX_SOURCES,
                  allowed_domains: ['support.google.com'],
                },
              },
            ],
            max_tool_calls: 2,
          }),
        });
      } catch {
        throw new AiError('unavailable', 'The help search did not answer');
      }
      if (!response.ok) {
        throw new AiError('unavailable', `Help search error ${response.status}`);
      }
      return readHelpAnswer(await response.json().catch(() => null));
    },
  };
}
