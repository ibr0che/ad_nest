import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiError } from '../lib/ai';
import { DEFAULT_OPENROUTER_MODEL, createOpenRouterClient } from '../lib/ai/openrouter';

const schema = z.object({ summary: z.string() });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const reply = (content: string | null, choice: Record<string, unknown> = {}) => ({
  model: 'openai/gpt-oss-120b',
  choices: [
    {
      finish_reason: 'stop',
      // gpt-oss is a reasoning model: its thinking arrives beside the answer and is ignored.
      message: { role: 'assistant', content, reasoning: 'Let me look at the figures.' },
      ...choice,
    },
  ],
  usage: { prompt_tokens: 900, completion_tokens: 140, total_tokens: 1040, cost: 0.0001 },
});

function clientAnswering(respond: () => Response | Promise<Response>, model?: string) {
  const fetchMock = vi.fn<typeof fetch>(async () => respond());
  const client = createOpenRouterClient({ apiKey: 'or-test-key', model, fetch: fetchMock });
  const sentBody = () =>
    JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
  return { client, fetchMock, sentBody };
}

const ask = (client: ReturnType<typeof createOpenRouterClient>) =>
  client.generate({ system: 'Be brief.', user: 'How is the account?', schema });
const errorOf = async (client: ReturnType<typeof createOpenRouterClient>) => {
  const error = await ask(client).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiError);
  return error as AiError;
};

describe('createOpenRouterClient', () => {
  it('asks OpenRouter for gpt-oss-120b by default, as JSON in a fixed shape', async () => {
    const { client, fetchMock, sentBody } = clientAnswering(() =>
      json(reply('{"summary":"All fine."}')),
    );
    const result = await ask(client);

    expect(result).toEqual({
      output: { summary: 'All fine.' },
      model: 'openai/gpt-oss-120b',
      // OpenRouter's own charge (usage.cost, credits at $1 each): 0.0001 → 100 micros.
      usage: { input_tokens: 900, output_tokens: 140, estimated_cost_micros: 100 },
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    // The key, and nothing that names this app.
    expect(init!.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer or-test-key',
    });
    const body = sentBody();
    expect(DEFAULT_OPENROUTER_MODEL).toBe('openai/gpt-oss-120b');
    expect(body.model).toBe('openai/gpt-oss-120b');
    expect(body.tools).toBeUndefined();
    expect(body.response_format).toMatchObject({
      type: 'json_schema',
      json_schema: { name: 'answer', strict: true },
    });
    expect(client.provider).toBe('openrouter');
    expect(client.local).toBe(false);
    expect(client.model).toBe('openai/gpt-oss-120b');
  });

  it('only uses hosts that honour the JSON shape and do not keep the data', async () => {
    const { client, sentBody } = clientAnswering(() => json(reply('{"summary":"ok"}')));
    await ask(client);

    // By default: no data collection, and zero data retention required.
    expect(sentBody().provider).toEqual({
      require_parameters: true,
      data_collection: 'deny',
      zdr: true,
    });
  });

  it('uses another model when one is named', async () => {
    const { client, sentBody } = clientAnswering(
      () => json(reply('{"summary":"ok"}')),
      'meta-llama/llama-4-70b-instruct',
    );
    await ask(client);

    expect(sentBody().model).toBe('meta-llama/llama-4-70b-instruct');
    expect(client.model).toBe('meta-llama/llama-4-70b-instruct');
  });

  it.each([
    [
      'the key is wrong',
      () => json({ error: { code: 401, message: 'No auth' } }, 401),
      'not_authorized',
    ],
    [
      'the account is out of credits',
      () => json({ error: { code: 402, message: 'Insufficient credits' } }, 402),
      'out_of_credit',
    ],
    [
      'the rate limit is reached',
      () => json({ error: { code: 429, message: 'Slow down' } }, 429),
      'rate_limited',
    ],
    [
      'no host meets the routing rules',
      () =>
        json(
          {
            error: {
              code: 503,
              message: 'There is no available model provider that meets your routing requirements',
            },
          },
          503,
        ),
      'no_eligible_provider',
    ],
    [
      'the service is down for another reason',
      () => json({ error: { code: 503, message: 'Service unavailable' } }, 503),
      'unavailable',
    ],
    [
      'an error arrives inside a 200 reply',
      () => json({ error: { code: 502, message: 'Upstream failed' } }),
      'unavailable',
    ],
    [
      'the model fails part-way through',
      () =>
        json(
          reply('{"summ', {
            finish_reason: 'error',
            error: { code: 502, message: 'Stream broke' },
          }),
        ),
      'unavailable',
    ],
    [
      'reasoning used up the whole answer',
      () => json(reply('', { finish_reason: 'length' })),
      'cut_off',
    ],
    ['the answer is not JSON', () => json(reply('Here are my thoughts')), 'invalid_output'],
  ] as const)('reports a failure when %s', async (_name, respond, failure) => {
    const { client } = clientAnswering(respond);
    expect((await errorOf(client)).failure).toBe(failure);
  });

  it('keeps OpenRouter’s own words for the log, and never the key', async () => {
    const out = clientAnswering(() =>
      json({ error: { code: 402, message: 'Insufficient credits' } }, 402),
    );
    expect((await errorOf(out.client)).message).toBe(
      'Model server error 402: Insufficient credits',
    );

    const inside = clientAnswering(() =>
      json({ error: { code: 502, message: 'Upstream failed' } }),
    );
    const error = await errorOf(inside.client);
    expect(error.message).toBe('Model server error: Upstream failed');
    expect(error.message).not.toContain('or-test-key');
  });
});
