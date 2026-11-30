import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiError } from '../lib/ai';
import { createOpenAiCompatibleClient } from '../lib/ai/openaiCompatible';
import { modelSuggestionsSchema } from '../ai/suggestionPrompt';

const schema = z.object({ summary: z.string() });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const reply = (
  content: string | null,
  choice: Record<string, unknown> = {},
  message: Record<string, unknown> = {},
) => ({
  model: 'gpt-test-2026',
  choices: [
    {
      index: 0,
      finish_reason: 'stop',
      message: { role: 'assistant', content, ...message },
      ...choice,
    },
  ],
  usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 },
});

type Options = Partial<Parameters<typeof createOpenAiCompatibleClient>[0]>;
function clientAnswering(respond: () => Response | Promise<Response>, options: Options = {}) {
  const fetchMock = vi.fn<typeof fetch>(async () => respond());
  const client = createOpenAiCompatibleClient({
    model: 'gpt-test',
    apiKey: 'test-key',
    fetch: fetchMock,
    ...options,
  });
  const sentBody = () =>
    JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
  return { client, fetchMock, sentBody };
}

type Client = ReturnType<typeof createOpenAiCompatibleClient>;
const ask = (client: Client) =>
  client.generate({ system: 'Be brief.', user: 'How is the account?', schema });
const failureOf = async (client: Client) => {
  const error = await ask(client).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiError);
  return (error as AiError).failure;
};

describe('createOpenAiCompatibleClient', () => {
  it('asks for JSON in a fixed shape, with the key and no tools', async () => {
    const { client, fetchMock, sentBody } = clientAnswering(() =>
      json(reply('{"summary":"All fine."}')),
    );
    const result = await ask(client);

    expect(result).toEqual({
      output: { summary: 'All fine.' },
      model: 'gpt-test-2026',
      usage: { input_tokens: 900, output_tokens: 40 },
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init!.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-key',
    });
    const body = sentBody();
    expect(body.model).toBe('gpt-test');
    expect(body.tools).toBeUndefined();
    // Not sent: some models reject them.
    expect(body.temperature).toBeUndefined();
    expect(body.max_tokens).toBeUndefined();
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'answer',
        strict: true,
        schema: expect.objectContaining({
          type: 'object',
          required: ['summary'],
          additionalProperties: false,
        }),
      },
    });
    const messages = body.messages as Array<{ role: string; content: string }>;
    expect(messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
    expect(messages[1]!.content).toContain('How is the account?');
    expect(messages[1]!.content).toContain('matching this JSON Schema');
    expect(client.provider).toBe('openai_compatible');
    expect(client.local).toBe(false);
  });

  it('works with a local server that needs no key', async () => {
    const { client, fetchMock } = clientAnswering(() => json(reply('{"summary":"ok"}')), {
      baseUrl: 'http://localhost:1234/v1/',
      apiKey: undefined,
    });
    await ask(client);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://localhost:1234/v1/chat/completions');
    expect(init!.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(client.local).toBe(true);
  });

  it('describes the suggestions shape in a form strict mode accepts', async () => {
    const { client, sentBody } = clientAnswering(() =>
      json(reply('{"summary":"Nothing to change.","proposals":[]}')),
    );
    await client.generate({ system: 's', user: 'u', schema: modelSuggestionsSchema });

    const sent = JSON.stringify(sentBody().response_format);
    expect(sent).toContain('set_daily_budget');
    // Strict mode: every object closed, every field required.
    const { schema: root } = (
      sentBody().response_format as { json_schema: { schema: Record<string, unknown> } }
    ).json_schema;
    expect(root.additionalProperties).toBe(false);
    expect(root.required).toEqual(['summary', 'proposals']);
    const item = (root.properties as { proposals: { items: Record<string, unknown> } }).proposals
      .items;
    expect(item.additionalProperties).toBe(false);
    expect(item.required).toEqual([
      'campaign_id',
      'action',
      'daily_budget',
      'keyword_id',
      'ad_group_id',
      'keyword_text',
      'match_type',
      'cpc_bid',
      'reason',
      'other_platform_step',
    ]);
    // Strict mode does not accept the `default` keyword.
    expect(sent).not.toContain('"default"');
  });

  it('reads an answer wrapped in a Markdown code fence', async () => {
    const { client } = clientAnswering(() => json(reply('```json\n{"summary":"ok"}\n```')));
    expect((await ask(client)).output).toEqual({ summary: 'ok' });
  });

  it.each([
    [
      'the server cannot be reached',
      () => Promise.reject(new TypeError('fetch failed')),
      'unavailable',
    ],
    [
      'the key is wrong',
      () => json({ error: { message: 'Incorrect API key' } }, 401),
      'not_authorized',
    ],
    [
      'the key may not use the model',
      () => json({ error: { message: 'No access' } }, 403),
      'not_authorized',
    ],
    [
      'the rate limit is reached',
      () => json({ error: { message: 'Slow down' } }, 429),
      'rate_limited',
    ],
    ['the server fails', () => json({ error: { message: 'Overloaded' } }, 503), 'unavailable'],
    [
      'the server fails without a JSON body',
      () => new Response('oops', { status: 500 }),
      'unavailable',
    ],
    ['the model declines', () => json(reply(null, {}, { refusal: 'I cannot help.' })), 'refused'],
    [
      'the answer is filtered',
      () => json(reply(null, { finish_reason: 'content_filter' })),
      'refused',
    ],
    [
      'the answer ran out of room',
      () => json(reply('{"summ', { finish_reason: 'length' })),
      'cut_off',
    ],
    ['the answer is not JSON', () => json(reply('Sure! Here are my thoughts')), 'invalid_output'],
    ['the answer is empty', () => json(reply(null)), 'invalid_output'],
    ['the answer has the wrong shape', () => json(reply('{"summary": 5}')), 'invalid_output'],
    ['the reply is not a chat completion', () => json({ hello: 'world' }), 'invalid_output'],
  ] as const)('reports a failure when %s', async (_name, respond, failure) => {
    const { client } = clientAnswering(respond);
    expect(await failureOf(client)).toBe(failure);
  });

  it('never puts the key in an error message', async () => {
    const { client } = clientAnswering(() => json({ error: { message: 'Overloaded' } }, 503), {
      apiKey: 'sk-very-secret',
    });
    const error = (await ask(client).catch((caught: unknown) => caught)) as AiError;

    expect(error.message).toBe('Model server error 503: Overloaded');
    expect(error.message).not.toContain('sk-very-secret');
  });

  it('gives up when the model takes too long', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error));
        }),
    );
    const client = createOpenAiCompatibleClient({ model: 'm', fetch: fetchMock, timeoutMs: 20 });
    const error = await ask(client).catch((caught: unknown) => caught);

    expect((error as AiError).failure).toBe('unavailable');
    expect((error as AiError).message).toMatch(/did not answer/);
  });
});
