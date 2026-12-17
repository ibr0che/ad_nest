import { AuthClient } from '@supabase/auth-js';
import { env } from '@/config/env';

// Only Supabase Auth is used in the browser, so only its client is loaded: the full
// supabase-js client also brings the database, storage, realtime and functions clients.
// These settings are the ones supabase-js gave its auth client (2.119), so sessions saved by
// earlier versions of AdNest are found and kept: same address, storage key and flow.
const base = new URL(env.VITE_SUPABASE_URL.trim().replace(/\/?$/, '/'));

/** Browser Supabase Auth client. Uses the public anon key only. */
export const supabase = {
  auth: new AuthClient({
    url: new URL('auth/v1', base).href,
    headers: {
      Authorization: `Bearer ${env.VITE_SUPABASE_ANON_KEY}`,
      apikey: env.VITE_SUPABASE_ANON_KEY,
    },
    storageKey: `sb-${base.hostname.split('.')[0]}-auth-token`,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'implicit',
  }),
};
