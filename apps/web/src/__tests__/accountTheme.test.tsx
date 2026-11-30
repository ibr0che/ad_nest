import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountTheme } from '@/auth/AccountTheme';
import { AuthContext, type AuthContextValue } from '@/auth/AuthContext';
import { ThemeProvider, useTheme } from '@/components/theme-provider';

const supabaseAuth = vi.hoisted(() => ({ getUser: vi.fn(), updateUser: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: supabaseAuth } }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

const root = document.documentElement;
const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const isDark = () => root.classList.contains('dark');

const signedOut: AuthContextValue = { status: 'signedOut', session: null, signOut: async () => {} };
const signedIn = (metadata: Record<string, unknown>, id = USER): AuthContextValue => ({
  status: 'signedIn',
  session: { user: { id, user_metadata: metadata } } as unknown as Session,
  signOut: async () => {},
});
/** What Supabase says the account holds right now. */
const account = (metadata: Record<string, unknown>, id = USER) =>
  supabaseAuth.getUser.mockResolvedValue({ data: { user: { id, user_metadata: metadata } } });

/** Stands in for the Mode choice in Settings. */
function ModeButtons() {
  const { setTheme } = useTheme();
  return (
    <>
      <button type="button" onClick={() => setTheme('light')}>
        Light
      </button>
      <button type="button" onClick={() => setTheme('dark')}>
        Dark
      </button>
    </>
  );
}

const tree = (auth: AuthContextValue) => (
  <ThemeProvider>
    <AuthContext.Provider value={auth}>
      <AccountTheme />
      <ModeButtons />
    </AuthContext.Provider>
  </ThemeProvider>
);

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  window.localStorage.clear();
  delete root.dataset.theme;
  root.classList.remove('dark');
  supabaseAuth.getUser.mockReset();
  supabaseAuth.updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
  toastError.mockReset();
  account({});
});
afterEach(() => vi.unstubAllGlobals());

describe('the mode follows the account', () => {
  it('applies the account’s mode on a device that had another', async () => {
    window.localStorage.setItem('adnest-theme', 'light');
    account({ theme_mode: 'dark' });
    render(tree(signedIn({ theme_mode: 'dark' })));

    await waitFor(() => expect(isDark()).toBe(true));
    // Remembered here too, so the next visit starts in it before anyone has signed in.
    expect(window.localStorage.getItem('adnest-theme')).toBe('dark');
    expect(supabaseAuth.updateUser).not.toHaveBeenCalled();
  });

  it('picks up a change made on another device since this one last signed in', async () => {
    account({ theme_mode: 'dark' });
    render(tree(signedIn({ theme_mode: 'light' })));

    await waitFor(() => expect(isDark()).toBe(true));
  });

  it('saves a pick to the account, and applies it at once', async () => {
    render(tree(signedIn({})));
    await waitFor(() => expect(supabaseAuth.getUser).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(isDark()).toBe(true);
    expect(supabaseAuth.updateUser).toHaveBeenCalledWith({ data: { theme_mode: 'dark' } });
  });

  it('keeps the device’s mode for an account that has never picked one', async () => {
    window.localStorage.setItem('adnest-theme', 'dark');
    render(tree(signedIn({})));

    await waitFor(() => expect(supabaseAuth.getUser).toHaveBeenCalled());
    await act(async () => {});
    expect(isDark()).toBe(true);
    expect(supabaseAuth.updateUser).not.toHaveBeenCalled();
  });

  it('does not let a late answer from the account undo a pick just made', async () => {
    let answer: (value: unknown) => void = () => {};
    supabaseAuth.getUser.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(tree(signedIn({})));

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    await act(async () => {
      answer({ data: { user: { id: USER, user_metadata: { theme_mode: 'light' } } } });
    });
    expect(isDark()).toBe(true);
  });

  it('ignores values it does not know, including colour themes that no longer exist', async () => {
    account({ color_theme: 'blue', theme_mode: 'sepia' });
    render(tree(signedIn({ color_theme: 'blue' })));

    await waitFor(() => expect(supabaseAuth.getUser).toHaveBeenCalled());
    await act(async () => {});
    expect(root.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem('adnest-theme')).toBeNull();
    expect(window.localStorage.getItem('adnest-color-theme')).toBeNull();
  });

  it('asks and saves nothing while signed out', () => {
    render(tree(signedOut));
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));

    expect(isDark()).toBe(true);
    expect(supabaseAuth.getUser).not.toHaveBeenCalled();
    expect(supabaseAuth.updateUser).not.toHaveBeenCalled();
  });

  it('switches to the next person’s mode when another account signs in', async () => {
    account({ theme_mode: 'dark' });
    const view = render(tree(signedIn({ theme_mode: 'dark' })));
    await waitFor(() => expect(isDark()).toBe(true));

    const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    account({ theme_mode: 'light' }, other);
    view.rerender(tree(signedIn({ theme_mode: 'light' }, other)));
    await waitFor(() => expect(isDark()).toBe(false));
  });

  it('says so when the pick could not be saved, and keeps it on this device', async () => {
    supabaseAuth.updateUser.mockResolvedValue({ data: {}, error: new Error('offline') });
    render(tree(signedIn({})));

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(isDark()).toBe(true);
  });
});
