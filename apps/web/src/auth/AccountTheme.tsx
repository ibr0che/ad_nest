import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useTheme } from '@/components/theme-provider';
import { supabase } from '@/lib/supabase';
import { useAuth } from './AuthContext';

/**
 * Makes the light/dark mode and the colour theme follow the signed-in person from device to
 * device. Renders nothing.
 *
 * The choice is kept with the person's Supabase account, in its `user_metadata`
 * (`theme_mode`, `color_theme`): a place a person may write for themselves, so no table, no
 * migration and no API route are involved. It holds nothing but these two names, and the
 * theme provider ignores any value it does not know.
 *
 * - Signing in, or opening the app while signed in, applies the account's choice here. The
 *   copy inside the stored session can be up to an hour old, so the account is asked once
 *   per visit as well.
 * - Picking a mode or theme applies it at once, as before, and saves it to the account.
 * - An account that has never picked keeps whatever this device was using.
 *
 * The device still remembers the last choice (see theme-provider), which is what the page
 * uses before anyone has signed in.
 */
export function AccountTheme() {
  const { session } = useAuth();
  const { applySaved, onChoice } = useTheme();
  const userId = session?.user.id ?? null;
  const savedMode: unknown = session?.user.user_metadata?.theme_mode;
  const savedColor: unknown = session?.user.user_metadata?.color_theme;

  // What the session already knows, applied once when someone signs in or the app opens.
  // Not again when the session's copy changes: that is this device's own save coming back,
  // and applying it could undo a newer pick made while it was on its way.
  const appliedFor = useRef<string | null>(null);
  useEffect(() => {
    if (userId && appliedFor.current !== userId) {
      applySaved({ theme_mode: savedMode, color_theme: savedColor });
    }
    appliedFor.current = userId;
  }, [userId, savedMode, savedColor, applySaved]);

  // The account's current choice, which another device may have changed since. Dropped if
  // the person picks something here while the answer is on its way.
  const picked = useRef(false);
  useEffect(() => {
    if (!userId) return;
    let current = true;
    picked.current = false;
    void supabase.auth
      .getUser()
      .then(({ data }) => {
        const metadata = data.user?.user_metadata;
        if (current && !picked.current && data.user?.id === userId && metadata) {
          applySaved(metadata);
        }
      })
      // Offline or refused: the device's own choice stays.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [userId, applySaved]);

  // A pick made while signed in is saved to the account.
  useEffect(() => {
    if (!userId) return;
    return onChoice((choice) => {
      picked.current = true;
      void supabase.auth
        .updateUser({ data: choice })
        .then(({ error }) => {
          if (error) throw error;
        })
        .catch(() =>
          toast.error('Your theme is set on this device, but could not be saved to your account.'),
        );
    });
  }, [userId, onChoice]);

  return null;
}
