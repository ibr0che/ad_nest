import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from '../config/env';

const valid = {
  PORT: '4000',
  NODE_ENV: 'production',
  SUPABASE_URL: 'https://abc.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  CORS_ORIGIN: 'http://localhost:5173, https://app.example.com',
};

function problemsOf(source: Record<string, string | undefined>): string[] {
  try {
    parseEnv(source);
  } catch (error) {
    if (error instanceof EnvValidationError) return error.problems;
    throw error;
  }
  throw new Error('expected parseEnv to throw');
}

describe('parseEnv', () => {
  it('accepts a complete environment and parses types', () => {
    const env = parseEnv(valid);
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('production');
    expect(env.CORS_ORIGIN).toEqual(['http://localhost:5173', 'https://app.example.com']);
  });

  it('applies defaults for PORT and NODE_ENV', () => {
    const env = parseEnv({ ...valid, PORT: undefined, NODE_ENV: undefined });
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('development');
  });

  it('trusts no proxy unless told how many there are', () => {
    expect(parseEnv(valid).TRUST_PROXY).toBe(0);
    expect(parseEnv({ ...valid, TRUST_PROXY: '' }).TRUST_PROXY).toBe(0);
    expect(parseEnv({ ...valid, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
    expect(problemsOf({ ...valid, TRUST_PROXY: 'true' })).toHaveLength(1);
  });

  it.each(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'CORS_ORIGIN'])(
    'names %s when it is missing',
    (name) => {
      expect(problemsOf({ ...valid, [name]: undefined })).toEqual([`${name} is missing`]);
    },
  );

  it('treats an empty string as missing', () => {
    expect(problemsOf({ ...valid, SUPABASE_SERVICE_ROLE_KEY: '' })).toEqual([
      'SUPABASE_SERVICE_ROLE_KEY is missing',
    ]);
  });

  it('reports every missing variable at once', () => {
    const problems = problemsOf({});
    expect(problems).toContain('SUPABASE_URL is missing');
    expect(problems).toContain('SUPABASE_SERVICE_ROLE_KEY is missing');
    expect(problems).toContain('CORS_ORIGIN is missing');
  });

  it('names a variable that is present but invalid', () => {
    const [problem] = problemsOf({ ...valid, SUPABASE_URL: 'not-a-url' });
    expect(problem).toMatch(/^SUPABASE_URL /);
    expect(problem).not.toMatch(/missing/);
  });

  it('rejects an out-of-range PORT', () => {
    expect(problemsOf({ ...valid, PORT: '99999' })[0]).toMatch(/^PORT /);
  });
});
