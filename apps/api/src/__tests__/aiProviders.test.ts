import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../config/env';
import { createAiClientFromEnv } from '../lib/ai';

const env = (extra: Record<string, string> = {}) =>
  parseEnv({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-placeholder',
    CORS_ORIGIN: 'http://localhost:5173',
    ...extra,
  });

const OLLAMA = { OLLAMA_MODEL: 'llama3.1:8b' };
const ANTHROPIC = { ANTHROPIC_API_KEY: 'test-key' };
const OPENAI = { OPENAI_MODEL: 'gpt-test', OPENAI_API_KEY: 'test-key' };
const OPENROUTER = { OPENROUTER_API_KEY: 'or-test-key' };

describe('createAiClientFromEnv', () => {
  it('switches AI off when no provider is configured', () => {
    expect(createAiClientFromEnv(env())).toBeNull();
  });

  it.each([
    ['openrouter', OPENROUTER, 'openai/gpt-oss-120b', false],
    ['ollama', OLLAMA, 'llama3.1:8b', true],
    ['anthropic', { ...ANTHROPIC, ANTHROPIC_MODEL: 'claude-test' }, 'claude-test', false],
    ['openai_compatible', OPENAI, 'gpt-test', false],
  ] as const)('uses %s when only it is configured', (provider, settings, model, local) => {
    const client = createAiClientFromEnv(env(settings))!;
    expect(client.provider).toBe(provider);
    expect(client.model).toBe(model);
    expect(client.local).toBe(local);
  });

  it('prefers Ollama, then Anthropic, when several are configured and none is named', () => {
    expect(createAiClientFromEnv(env({ ...OLLAMA, ...ANTHROPIC, ...OPENAI }))!.provider).toBe(
      'ollama',
    );
    expect(createAiClientFromEnv(env({ ...ANTHROPIC, ...OPENAI }))!.provider).toBe('anthropic');
  });

  it('uses OpenRouter ahead of a local model once its key is set', () => {
    const client = createAiClientFromEnv(env({ ...OLLAMA, ...ANTHROPIC, ...OPENROUTER }))!;
    expect(client.provider).toBe('openrouter');
    expect(client.model).toBe('openai/gpt-oss-120b');
  });

  it('uses the OpenRouter model that is named', () => {
    const client = createAiClientFromEnv(
      env({ ...OPENROUTER, OPENROUTER_MODEL: 'openai/gpt-oss-20b' }),
    )!;
    expect(client.model).toBe('openai/gpt-oss-20b');
  });

  it('still uses the local model when AI_PROVIDER says so', () => {
    const client = createAiClientFromEnv(env({ ...OLLAMA, ...OPENROUTER, AI_PROVIDER: 'ollama' }))!;
    expect(client.provider).toBe('ollama');
  });

  it('uses the provider AI_PROVIDER names, whatever else is configured', () => {
    const client = createAiClientFromEnv(
      env({ ...OLLAMA, ...ANTHROPIC, ...OPENAI, AI_PROVIDER: 'openai_compatible' }),
    )!;
    expect(client.provider).toBe('openai_compatible');
  });

  it('stops the server when AI_PROVIDER names a provider that is not filled in', () => {
    expect(() => createAiClientFromEnv(env({ ...OLLAMA, AI_PROVIDER: 'anthropic' }))).toThrow(
      /AI_PROVIDER is "anthropic"/,
    );
  });

  it('refuses an unknown AI_PROVIDER and treats an empty one as not set', () => {
    expect(() => env({ AI_PROVIDER: 'gemini' })).toThrow(/AI_PROVIDER/);
    expect(createAiClientFromEnv(env({ ...OLLAMA, AI_PROVIDER: '' }))!.provider).toBe('ollama');
  });

  it('treats a local OpenAI-compatible server as local', () => {
    const client = createAiClientFromEnv(
      env({ OPENAI_MODEL: 'qwen', OPENAI_BASE_URL: 'http://localhost:1234/v1' }),
    )!;
    expect(client.local).toBe(true);
  });
});

describe('provider independence', () => {
  it('nothing outside lib/ai imports a specific provider', () => {
    const src = path.resolve(import.meta.dirname, '..');
    const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => file.replaceAll('\\', '/'))
      // The providers themselves, and the tests written for each one.
      .filter((file) => !file.startsWith('lib/ai/') && !file.startsWith('__tests__/'))
      .filter((file) =>
        /from '[^']*(lib\/ai\/(?!index)|@anthropic-ai|\/ollama|\/openaiCompatible|\/openrouter)/.test(
          readFileSync(path.join(src, file), 'utf8'),
        ),
      );
    expect(offenders).toEqual([]);
  });
});
