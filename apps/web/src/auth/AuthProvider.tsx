import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { queryClient } from '@/lib/queryClient';
import { supabase } from '@/lib/supabase';
import { AuthContext, type AuthContextValue, type AuthState } from './AuthContext';

/** Tracks the Supabase session and exposes it to the app. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading', session: null });
  /** Who the cached data belongs to; null while nobody is signed in. */
  const cachedFor = useRef<string | null>(null);

  useEffect(() => {
    let active = true;

    // Fires immediately with INITIAL_SESSION, then on every sign-in, sign-out and token refresh.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setState(session ? { status: 'signedIn', session } : { status: 'signedOut', session: null });
      // Never show one user's cached data to the next person on this browser: clear it on
      // sign-out, and when another account takes over without one (a magic link or a
      // reset link for a different account opened in the same browser).
      const userId = session?.user.id ?? null;
      if (cachedFor.current !== null && cachedFor.current !== userId) queryClient.clear();
      cachedFor.current = userId;
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const signOut = useCallback(async () => {
    // "local" always clears this browser's session, even if the server call fails
    // (for example when the account has just been disabled).
    await supabase.auth.signOut({ scope: 'local' });
    queryClient.clear();
  }, []);

  const value = useMemo<AuthContextValue>(() => ({ ...state, signOut }), [state, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
