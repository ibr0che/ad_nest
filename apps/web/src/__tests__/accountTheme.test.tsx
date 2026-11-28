import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountTheme } from '@/auth/AccountTheme';
import { AuthContext, type AuthContextValue } from '@/auth/AuthContext';
import { ThemeProvider } from '@/components/theme-provider';
import { ColorThemePicker } from '@/components/ThemeToggle';

const supabaseAuth = vi.hoisted(() => ({ getUser: vi.fn(), updateUser: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: supabaseAuth } }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

const root = document.documentElement;
const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const signedOut: AuthContextValue = { status: 'signedOut', session: null, signOut: async () => {} };
const signedIn = (metadata: Record<string, unknown>, id = USER): AuthContextValue => ({
  status: 'signedIn',
  session: { user: { id, user_metadata: metadata } } as unknown as Session,
  signOut: async () => {},
});
/** What Supabase says the account holds right now. */
const account = (metadata: Record<string, unknown>, id = USER) =>
  supabaseAuth.getUser.mockResolvedValue({ data: { user: { id, user_metadata: metadata } } });

const tree = (auth: AuthContextValue) => (
  <ThemeProvider>
    <AuthContext.Provider value={auth}>
      <AccountTheme />
      <ColorThemePicker />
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

describe('themes that follow the account', () => {
  it('applies the account’s theme and mode on a device that had others', async () => {
    window.localStorage.setItem('adnest-color-theme', 'sunset');
    account({ color_theme: 'rainforest', theme_mode: 'dark' });
    render(tree(signedIn({ color_theme: 'rainforest', theme_mode: 'dark' })));

    await waitFor(() => expect(root.dataset.theme).toBe('rainforest'));
    expect(root.classList.contains('dark')).toBe(true);
    // Remembered here too, so the next visit starts in it before anyone has signed in.
    expect(window.localStorage.getItem('adnest-color-theme')).toBe('rainforest');
    expect(window.localStorage.getItem('adnest-theme')).toBe('dark');
    expect(supabaseAuth.updateUser).not.toHaveBeenCalled();
  });

  it('picks up a change made on another device since this one last signed in', async () => {
    account({ color_theme: 'sunset' });
    render(tree(signedIn({ color_theme: 'rainforest' })));

    await waitFor(() => expect(root.dataset.theme).toBe('sunset'));
  });

  it('saves a pick to the account, and applies it at once', async () => {
    render(tree(signedIn({})));
    await waitFor(() => expect(supabaseAuth.getUser).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('radio', { name: 'Sunset' }));
    expect(root.dataset.theme).toBe('sunset');
    expect(supabaseAuth.updateUser).toHaveBeenCalledWith({ data: { color_theme: 'sunset' } });
  });

  it('keeps the device’s theme for an account that has never picked one', async () => {
    window.localStorage.setItem('adnest-color-theme', 'sunset');
    render(tree(signedIn({})));

    await waitFor(() => expect(supabaseAuth.getUser).toHaveBeenCalled());
    await act(async () => {});
    expect(root.dataset.theme).toBe('sunset');
    expect(supabaseAuth.updateUser).not.toHaveBeenCalled();
  });

  it('does not let a late answer from the account undo a pick just made', async () => {
    let answer: (value: unknown) => void = () => {};
    supabaseAuth.getUser.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(tree(signedIn({})));

    fireEvent.click(screen.getByRole('radio', { name: 'Sunset' }));
    await act(async () => {
      answer({ data: { user: { id: USER, user_metadata: { color_theme: 'rainforest' } } } });
    });
    expect(root.dataset.theme).toBe('sunset');
  });

  it('ignores a value it does not know', async () => {
    account({ color_theme: 'neon', theme_mode: 'sepia' });
    render(tree(signedIn({ color_theme: 'neon' })));

    await waitFor(() => expect(supabaseAuth.getUser).toHaveBeenCalled());
    await act(async () => {});
    expect(root.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem('adnest-theme')).toBeNull();
  });

  it('asks and saves nothing while signed out', () => {
    render(tree(signedOut));
    fireEvent.click(screen.getByRole('radio', { name: 'Sunset' }));

    expect(root.dataset.theme).toBe('sunset');
    expect(supabaseAuth.getUser).not.toHaveBeenCalled();
    expect(supabaseAuth.updateUser).not.toHaveBeenCalled();
  });

  it('switches to the next person’s theme when another account signs in', async () => {
    account({ color_theme: 'sunset' });
    const view = render(tree(signedIn({ color_theme: 'sunset' })));
    await waitFor(() => expect(root.dataset.theme).toBe('sunset'));

    const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    account({ color_theme: 'rainforest' }, other);
    view.rerender(tree(signedIn({ color_theme: 'rainforest' }, other)));
    await waitFor(() => expect(root.dataset.theme).toBe('rainforest'));
  });

  it('says so when the pick could not be saved, and keeps it on this device', async () => {
    supabaseAuth.updateUser.mockResolvedValue({ data: {}, error: new Error('offline') });
    render(tree(signedIn({})));

    fireEvent.click(screen.getByRole('radio', { name: 'Rainforest' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(root.dataset.theme).toBe('rainforest');
  });
});
