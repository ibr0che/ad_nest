import { describe, expect, it } from 'vitest';
import { supabase } from '@/lib/supabase';

// Sessions saved by the supabase-js client (AdNest before 2026-12-16) must still be found:
// same storage key (sb-<project ref>-auth-token), same auth address and flow.
describe('the browser auth client', () => {
  const settings = supabase.auth as unknown as {
    storageKey: string;
    url: string;
    flowType: string;
    autoRefreshToken: boolean;
    persistSession: boolean;
    detectSessionInUrl: boolean;
  };

  it('keeps the storage key, address and flow supabase-js used', () => {
    expect(settings.storageKey).toBe('sb-test-project-auth-token');
    expect(settings.url).toBe('https://test-project.supabase.co/auth/v1');
    expect(settings.flowType).toBe('implicit');
  });

  it('keeps sessions, refreshes tokens and reads sign-in links', () => {
    expect(settings.persistSession).toBe(true);
    expect(settings.autoRefreshToken).toBe(true);
    expect(settings.detectSessionInUrl).toBe(true);
  });
});
