import { createContext, useContext } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { MeResponse } from '@adnest/shared';

export type AuthState =
  | { status: 'loading'; session: null }
  | { status: 'signedOut'; session: null }
  | { status: 'signedIn'; session: Session };

export type AuthContextValue = AuthState & { signOut: () => Promise<void> };

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** The signed-in user's profile and organization, as loaded from GET /me. */
export const CurrentUserContext = createContext<MeResponse | null>(null);

export function useCurrentUser(): MeResponse {
  const value = useContext(CurrentUserContext);
  if (!value) throw new Error('useCurrentUser must be used inside <RequireAuth>');
  return value;
}
