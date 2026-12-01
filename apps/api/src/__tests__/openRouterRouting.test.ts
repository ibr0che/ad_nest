import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { EnvValidationError, parseEnv } from '../config/env';
import { createAiClientFromEnv } from '../lib/ai';
import { describeRouting, providerRouting } from '../lib/ai/openrouter';

const base = {
  SUPABASE_URL: 'https://abc.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  CORS_ORIGIN: 'http://localhost:5173',
  OPENROUTER_API_KEY: 'or-test-key',
};

function problemsOf(extra: Record<string, string>): string[] {
  try {
    parseEnv({ ...base, ...extra });
  } catch (error) {
    if (error instanceof EnvValidationError) return error.problems;
    throw error;
  }
  throw new Error('expected parseEnv to throw');
}

/** What the client would send as `provider`, for these settings. */
async function sentProvider(extra: Record<string, string> = {}) {
  const fetchMock = vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify({
          model: 'm',
          choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
        }),
        { status: 200 },
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  try {
    const client = createAiClientFromEnv(parseEnv({ ...base, ...extra }))!;
    await client.generate({ system: 's', user: 'u', schema: z.object({ ok: z.boolean() }) });
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, unknown>;
    return { body, client };
  } finally {
    vi.unstubAllGlobals();
  }
}

describe('OpenRouter settings', () => {
  it('defaults: gpt-oss-120b, no data collection, zero data retention, the rest left to OpenRouter', async () => {
    const env = parseEnv(base);
    expect(env).toMatchObject({
      OPENROUTER_DATA_COLLECTION: 'deny',
      OPENROUTER_ZDR: true,
    });
    expect(env.OPENROUTER_PROVIDER_ORDER).toBeUndefined();
    expect(env.OPENROUTER_PROVIDER_ONLY).toBeUndefined();
    expect(env.OPENROUTER_PROVIDER_SORT).toBeUndefined();
    expect(env.OPENROUTER_ALLOW_FALLBACKS).toBeUndefined();

    const { body } = await sentProvider();
    expect(body.model).toBe('openai/gpt-oss-120b');
    // Nothing that was not configured is sent.
    expect(body.provider).toEqual({ require_parameters: true, data_collection: 'deny', zdr: true });
  });

  it('uses the model named in OPENROUTER_MODEL', async () => {
    const { body } = await sentProvider({ OPENROUTER_MODEL: 'meta-llama/llama-4-70b-instruct' });
    expect(body.model).toBe('meta-llama/llama-4-70b-instruct');
  });

  it('reads the provider order and allowlist, ignoring spaces and empty entries', () => {
    const env = parseEnv({
      ...base,
      OPENROUTER_PROVIDER_ORDER: ' deepinfra , ,google-vertex,',
      OPENROUTER_PROVIDER_ONLY: 'deepinfra,google-vertex, deepinfra/turbo',
    });
    expect(env.OPENROUTER_PROVIDER_ORDER).toEqual(['deepinfra', 'google-vertex']);
    expect(env.OPENROUTER_PROVIDER_ONLY).toEqual(['deepinfra', 'google-vertex', 'deepinfra/turbo']);
  });

  it('treats a blank value as not set', () => {
    const env = parseEnv({
      ...base,
      OPENROUTER_PROVIDER_ORDER: '   ',
      OPENROUTER_PROVIDER_SORT: '',
      OPENROUTER_ALLOW_FALLBACKS: '',
      OPENROUTER_ZDR: '',
    });
    expect(env.OPENROUTER_PROVIDER_ORDER).toBeUndefined();
    expect(env.OPENROUTER_PROVIDER_SORT).toBeUndefined();
    expect(env.OPENROUTER_ALLOW_FALLBACKS).toBeUndefined();
    expect(env.OPENROUTER_ZDR).toBe(true);
  });

  it('refuses a list that names no provider, or a name that is not a slug', () => {
    expect(problemsOf({ OPENROUTER_PROVIDER_ONLY: ', ,' })).toEqual([
      'OPENROUTER_PROVIDER_ONLY lists no provider',
    ]);
    expect(problemsOf({ OPENROUTER_PROVIDER_ORDER: 'DeepInfra' })[0]).toMatch(
      /OPENROUTER_PROVIDER_ORDER must be provider slugs/,
    );
  });

  it('reads fallbacks as a real true or false, and refuses anything else', () => {
    expect(
      parseEnv({ ...base, OPENROUTER_ALLOW_FALLBACKS: 'true' }).OPENROUTER_ALLOW_FALLBACKS,
    ).toBe(true);
    expect(
      parseEnv({ ...base, OPENROUTER_ALLOW_FALLBACKS: 'false' }).OPENROUTER_ALLOW_FALLBACKS,
    ).toBe(false);
    expect(problemsOf({ OPENROUTER_ALLOW_FALLBACKS: 'yes' })).toEqual([
      'OPENROUTER_ALLOW_FALLBACKS must be true or false',
    ]);
  });

  it('accepts price, throughput and latency, and refuses any other sort', () => {
    for (const sort of ['price', 'throughput', 'latency']) {
      expect(parseEnv({ ...base, OPENROUTER_PROVIDER_SORT: sort }).OPENROUTER_PROVIDER_SORT).toBe(
        sort,
      );
    }
    expect(problemsOf({ OPENROUTER_PROVIDER_SORT: 'cheapest' })).toEqual([
      'OPENROUTER_PROVIDER_SORT must be price, throughput or latency',
    ]);
  });

  it('turns zero data retention off only when told to, and refuses a malformed value', async () => {
    expect(parseEnv({ ...base, OPENROUTER_ZDR: 'false' }).OPENROUTER_ZDR).toBe(false);
    expect(problemsOf({ OPENROUTER_ZDR: '1' })).toEqual(['OPENROUTER_ZDR must be true or false']);
    const { body } = await sentProvider({ OPENROUTER_ZDR: 'false' });
    expect(body.provider).toEqual({ require_parameters: true, data_collection: 'deny' });
  });

  it('allows data collection only when told to, and refuses a malformed value', async () => {
    const { body } = await sentProvider({ OPENROUTER_DATA_COLLECTION: 'allow' });
    expect(body.provider).toMatchObject({ data_collection: 'allow' });
    expect(problemsOf({ OPENROUTER_DATA_COLLECTION: 'no' })).toEqual([
      'OPENROUTER_DATA_COLLECTION must be deny or allow',
    ]);
  });

  it('refuses a preferred provider that the allowlist would forbid', () => {
    expect(
      problemsOf({
        OPENROUTER_PROVIDER_ORDER: 'deepinfra,groq',
        OPENROUTER_PROVIDER_ONLY: 'deepinfra',
      }),
    ).toEqual(['OPENROUTER_PROVIDER_ORDER names groq, which is not in OPENROUTER_PROVIDER_ONLY']);
  });

  it('sends every configured routing field, as OpenRouter names them', async () => {
    const { body, client } = await sentProvider({
      OPENROUTER_PROVIDER_ORDER: 'deepinfra,google-vertex',
      OPENROUTER_PROVIDER_ONLY: 'deepinfra,google-vertex',
      OPENROUTER_PROVIDER_SORT: 'throughput',
      OPENROUTER_ALLOW_FALLBACKS: 'false',
    });
    expect(body.provider).toEqual({
      require_parameters: true,
      data_collection: 'deny',
      zdr: true,
      order: ['deepinfra', 'google-vertex'],
      only: ['deepinfra', 'google-vertex'],
      sort: 'throughput',
      allow_fallbacks: false,
    });
    // The request itself is unchanged: model, JSON shape, messages.
    expect(body).toMatchObject({
      model: 'openai/gpt-oss-120b',
      response_format: { type: 'json_schema' },
    });
    expect(body.messages).toHaveLength(2);
    // The start-up log line says the routing in words, and never holds the key.
    expect(client.settings).toBe(
      'routine openai/gpt-oss-120b, complex openai/gpt-oss-120b, reviewer openai/gpt-oss-120b; only deepinfra, google-vertex; order deepinfra > google-vertex; sorted by throughput; fallbacks off; data collection denied; zero data retention required',
    );
    expect(client.settings).not.toContain('or-test-key');
  });

  it('builds the routing the same way when used directly', () => {
    expect(providerRouting({ dataCollection: 'deny', zdr: false, order: [] })).toEqual({
      require_parameters: true,
      data_collection: 'deny',
    });
    expect(describeRouting({ dataCollection: 'allow', zdr: false })).toBe(
      'OpenRouter’s default order; fallbacks on; data collection allowed; zero data retention not required',
    );
  });
});
