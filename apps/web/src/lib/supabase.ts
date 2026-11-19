import { createClient } from '@supabase/supabase-js';
import { env } from '@/config/env';

/** Browser Supabase client. Uses the public anon key only; used for authentication only. */
export const supabase = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
