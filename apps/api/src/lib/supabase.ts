import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../config/env';

/**
 * Service-role client. It bypasses Row Level Security, so it must only ever be
 * created here in the API, and every query made with it must be scoped explicitly.
 */
export function createSupabaseAdmin(
  env: Pick<Env, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY'>,
): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
