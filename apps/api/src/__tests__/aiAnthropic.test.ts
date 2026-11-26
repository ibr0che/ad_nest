import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiError } from '../lib/ai';
import { DEFAULT_ANTHROPIC_MODEL, createAnthropicClient } from '../lib/ai/anthropic';

const schema = z.object({ summary: z.string() });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const message = (overrides: Record<string, unknown> = {}) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text: '{"summary":"All fine."}' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5 },
  ...overrides,
});

function clientAnswering(response: () => Response, model?: string) {
  const fetchMock = vi.fn<typeof fetch>(async () => response());
  const client = createAnthropicClient({ apiKey: 'test-key', model, fetch: fetchMock });
  const sentBody = () =>
    JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
  return { client, fetchMock, sentBody };
}

const ask = (client: ReturnType<typeof createAnthropicClient>) =>
  client.generate({ system: 'Be brief.', user: 'How is the account?', schema });

describe('createAnthropicClient', () => {
  it('sends one request with a fixed answer shape and no tools', async () => {
    const { client, fetchMock, sentBody } = clientAnswering(() => json(message()));
    const result = await ask(client);

    expect(result).toEqual({
      output: { summary: 'All fine.' },
      model: 'claude-opus-5-5',
      usage: { input_tokens: 105, output_tokens: 20 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/v1/messages');
    const body = sentBody();
    expect(body.model).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(body.system).toBe('Be brief.');
    expect(body.messages).toEqual([{ role: 'user', content: 'How is the account?' }]);
    expect(body.tools).toBeUndefined();
    expect(body.output_config).toEqual({
      format: expect.objectContaining({ type: 'json_schema' }),
    });
    expect(body.fallbacks).toBe('default');
  });

  it('uses the configured model, and asks for no fallback where the model has none', async () => {
    const { client, sentBody } = clientAnswering(() => json(message()), 'claude-haiku-5-5');
    await ask(client);

    expect(client.provider).toBe('anthropic');
    expect(client.model).toBe('claude-haiku-5-5');
    expect(sentBody().model).toBe('claude-haiku-5-5');
    expect(sentBody().fallbacks).toBeUndefined();
  });

  it.each([
    [
      'a rejected key',
      () => json({ type: 'error', error: { type: 'authentication_error', message: 'no' } }, 401),
      'not_authorized',
    ],
    [
      'a bad request',
      () => json({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }, 400),
      'unavailable',
    ],
    ['a refusal', () => json(message({ stop_reason: 'refusal', content: [] })), 'refused'],
    [
      // The SDK cannot read half a JSON document, so this surfaces as an unreadable answer.
      'an answer cut off mid-way by the token limit',
      () =>
        json(message({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"summ' }] })),
      'invalid_output',
    ],
  ] as const)('turns %s into an AiError', async (_name, response, failure) => {
    const { client } = clientAnswering(response);
    const error = await ask(client).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AiError);
    expect((error as AiError).failure).toBe(failure);
    expect((error as AiError).message).not.toContain('test-key');
  });
});
