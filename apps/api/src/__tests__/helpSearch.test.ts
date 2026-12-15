import { describe, expect, it, vi } from 'vitest';
import { createHelpSearch, readHelpAnswer } from '../lib/ai/helpSearch';
import { AiError, type AiClient } from '../lib/ai';
import { isQuestion, lookUpHelp } from '../knowledge/help';

const reply = (text: string, annotations: unknown[]) => ({
  output: [
    { type: 'web_search_call' },
    { type: 'message', content: [{ type: 'output_text', text, annotations }] },
  ],
});
const cite = (url: string, title = 'Page') => ({ type: 'url_citation', url, title });

describe('readHelpAnswer', () => {
  it('keeps the answer and only Google Ads Help pages, without query strings', () => {
    const answer = readHelpAnswer(
      reply('Go to Admin > Access and security.', [
        cite('https://support.google.com/google-ads/answer/6372672?hl=en', 'Manage access'),
        cite('https://example.com/blog/google-ads-access'),
        cite('https://support.google.com/merchants/answer/1'),
        // OpenRouter's nested shape counts too; a repeat is listed once.
        {
          type: 'url_citation',
          url_citation: { url: 'https://support.google.com/google-ads/answer/6372672' },
        },
      ]),
    );
    expect(answer).toEqual({
      text: 'Go to Admin > Access and security.',
      sources: [
        { url: 'https://support.google.com/google-ads/answer/6372672', title: 'Manage access' },
      ],
    });
  });

  it('is null for NONE, for an answer citing no help page, and for a wrong shape', () => {
    expect(readHelpAnswer(reply('NONE', []))).toBeNull();
    expect(
      readHelpAnswer(reply('From memory: click here.', [cite('https://example.com/x')])),
    ).toBeNull();
    expect(readHelpAnswer({ choices: [] })).toBeNull();
  });
});

describe('createHelpSearch', () => {
  it('sends only the question, searching support.google.com', async () => {
    const fetch = vi.fn(async () =>
      Response.json(reply('Steps.', [cite('https://support.google.com/google-ads/answer/1')])),
    );
    const search = createHelpSearch({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'test-key',
      model: 'm',
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    expect(await search.search('How do I add a user?')).not.toBeNull();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/responses');
    const body = JSON.parse(init.body as string);
    expect(body.input).toBe('How do I add a user?');
    expect(body.tools[0]).toMatchObject({
      type: 'openrouter:web_search',
      parameters: { allowed_domains: ['support.google.com'] },
    });
  });

  it('throws AiError when the server fails', async () => {
    const search = createHelpSearch({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'k',
      model: 'm',
      fetch: (async () => new Response('', { status: 500 })) as typeof globalThis.fetch,
    });
    await expect(search.search('How?')).rejects.toBeInstanceOf(AiError);
  });
});

describe('lookUpHelp', () => {
  const logger = { warn: vi.fn() };
  const client = (search: () => Promise<unknown>) =>
    ({ helpSearch: { search } }) as unknown as AiClient;

  it('looks up questions only', async () => {
    expect(isQuestion('How do I add sitelinks')).toBe(true);
    expect(isQuestion('Is it worth it?')).toBe(true);
    expect(isQuestion('Pause the summer campaign')).toBe(false);
    const search = vi.fn(async () => null);
    await lookUpHelp(client(search), logger, 'Pause the summer campaign');
    expect(search).not.toHaveBeenCalled();
  });

  it('answers null when the search fails, so the chat goes on', async () => {
    const failing = client(async () => {
      throw new AiError('unavailable', 'down');
    });
    expect(await lookUpHelp(failing, logger, 'How do I add sitelinks?')).toBeNull();
    expect(logger.warn).toHaveBeenCalled();
    expect(await lookUpHelp(null, logger, 'How?')).toBeNull();
  });
});
