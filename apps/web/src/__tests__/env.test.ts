import { describe, expect, it } from 'vitest';
import { isPrivilegedSupabaseKey, validateWebEnv } from '@/config/envSchema';

const valid = {
  VITE_SUPABASE_URL: 'https://abc.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'public-anon-key',
  VITE_API_URL: 'http://localhost:4000/',
};

/** Builds an unsigned JWT-shaped string with the given payload. */
function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

function problemsOf(source: Record<string, unknown>): string[] {
  const result = validateWebEnv(source);
  if (result.ok) throw new Error('expected validation to fail');
  return result.problems;
}

describe('validateWebEnv', () => {
  it('accepts a complete environment and trims the trailing slash from the API URL', () => {
    const result = validateWebEnv(valid);
    expect(result).toEqual({
      ok: true,
      env: { ...valid, VITE_API_URL: 'http://localhost:4000' },
    });
  });

  it.each(['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_API_URL'])(
    'names %s when it is missing',
    (name) => {
      expect(problemsOf({ ...valid, [name]: undefined })).toEqual([`${name} is missing`]);
    },
  );

  it('reports every missing variable at once', () => {
    expect(problemsOf({})).toEqual([
      'VITE_SUPABASE_URL is missing',
      'VITE_SUPABASE_ANON_KEY is missing',
      'VITE_API_URL is missing',
    ]);
  });

  it('names a variable that is present but invalid', () => {
    expect(problemsOf({ ...valid, VITE_API_URL: 'localhost' })[0]).toMatch(/^VITE_API_URL must be/);
  });

  it('accepts an anon JWT', () => {
    const result = validateWebEnv({ ...valid, VITE_SUPABASE_ANON_KEY: fakeJwt({ role: 'anon' }) });
    expect(result.ok).toBe(true);
  });

  it('rejects a privileged JWT in the anon key slot', () => {
    const key = fakeJwt({ role: ['service', 'role'].join('_') });
    expect(isPrivilegedSupabaseKey(key)).toBe(true);
    expect(problemsOf({ ...valid, VITE_SUPABASE_ANON_KEY: key })[0]).toMatch(
      /^VITE_SUPABASE_ANON_KEY must be the public anon key/,
    );
  });

  it('rejects a secret-format key in the anon key slot', () => {
    expect(isPrivilegedSupabaseKey(['sb', 'secret', 'abc123'].join('_'))).toBe(true);
  });
});
