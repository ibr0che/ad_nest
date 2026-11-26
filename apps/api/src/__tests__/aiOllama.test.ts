import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiError } from '../lib/ai';
import { createOllamaClient } from '../lib/ai/ollama';
import { modelSuggestionsSchema } from '../ai/suggestionPrompt';

const schema = z.object({ summary: z.string() });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const reply = (content: string, overrides: Record<string, unknown> = {}) => ({
  model: 'llama3.1:8b',
  message: { role: 'assistant', content },
  done: true,
  done_reason: 'stop',
  prompt_eval_count: 900,
  eval_count: 40,
  ...overrides,
});

function clientAnswering(respond: () => Response | Promise<Response>, baseUrl?: string) {
  const fetchMock = vi.fn<typeof fetch>(async () => respond());
  const client = createOllamaClient({ model: 'llama3.1:8b', baseUrl, fetch: fetchMock });
  const sentBody = () =>
    JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
  return { client, fetchMock, sentBody };
}

const ask = (client: ReturnType<typeof createOllamaClient>) =>
  client.generate({ system: 'Be brief.', user: 'How is the account?', schema });

const failureOf = async (client: ReturnType<typeof createOllamaClient>) => {
  const error = await ask(client).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiError);
  return (error as AiError).failure;
};

describe('createOllamaClient', () => {
  it('asks the local server for JSON in a fixed shape, with no tools and no key', async () => {
    const { client, fetchMock, sentBody } = clientAnswering(() =>
      json(reply('{"summary":"All fine."}')),
    );
    const result = await ask(client);

    expect(result).toEqual({
      output: { summary: 'All fine.' },
      model: 'llama3.1:8b',
      usage: { input_tokens: 900, output_tokens: 40 },
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://localhost:11434/api/chat');
    expect(init!.headers).toEqual({ 'Content-Type': 'application/json' });
    const body = sentBody();
    expect(body.model).toBe('llama3.1:8b');
    expect(body.stream).toBe(false);
    expect(body.tools).toBeUndefined();
    expect(body.options).toEqual({ temperature: 0, num_ctx: 8192 });
    expect(body.format).toEqual(expect.objectContaining({ type: 'object', required: ['summary'] }));
    const messages = body.messages as Array<{ role: string; content: string }>;
    expect(messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
    expect(messages[1]!.content).toContain('How is the account?');
    expect(messages[1]!.content).toContain('matching this JSON Schema');
  });

  it('uses another address when given one', async () => {
    const { client, fetchMock } = clientAnswering(
      () => json(reply('{"summary":"ok"}')),
      'http://gpu-box:11434',
    );
    await ask(client);
    expect(fetchMock.mock.calls[0]![0]).toBe('http://gpu-box:11434/api/chat');
  });

  it('can describe the suggestions shape as a JSON Schema', async () => {
    const { client, sentBody } = clientAnswering(() =>
      json(reply('{"summary":"Nothing to change.","proposals":[]}')),
    );
    const result = await client.generate({
      system: 's',
      user: 'u',
      schema: modelSuggestionsSchema,
    });

    expect(result.output).toEqual({ summary: 'Nothing to change.', proposals: [] });
    expect(JSON.stringify(sentBody().format)).toContain('set_daily_budget');
  });

  it.each([
    ['Ollama is not running', () => Promise.reject(new TypeError('fetch failed')), 'unavailable'],
    [
      'the model has not been downloaded',
      () => json({ error: 'model "llama3.1:8b" not found, try pulling it first' }, 404),
      'unavailable',
    ],
    ['the answer is not JSON', () => json(reply('Sure! Here are my thoughts')), 'invalid_output'],
    ['the answer has the wrong shape', () => json(reply('{"summary": 5}')), 'invalid_output'],
    ['the reply is not what Ollama sends', () => json({ hello: 'world' }), 'invalid_output'],
    [
      'the answer ran out of room',
      () => json(reply('{"summ', { done_reason: 'length' })),
      'cut_off',
    ],
  ] as const)('reports a failure when %s', async (_name, respond, failure) => {
    const { client } = clientAnswering(respond);
    expect(await failureOf(client)).toBe(failure);
  });

  it('gives up when the model takes too long', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error));
        }),
    );
    const client = createOllamaClient({ model: 'llama3.1:8b', fetch: fetchMock, timeoutMs: 20 });
    const error = await ask(client).catch((caught: unknown) => caught);

    expect((error as AiError).failure).toBe('unavailable');
    expect((error as AiError).message).toMatch(/did not answer/);
  });
});
