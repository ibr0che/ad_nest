import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import type { MeResponse } from '@adnest/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, CurrentUserContext, type AuthContextValue } from '@/auth/AuthContext';
import { WhatsNew } from '@/components/WhatsNew';
import { RELEASE_NOTES, unseenNotes, type ReleaseNote } from '@/lib/releaseNotes';

const supabaseAuth = vi.hoisted(() => ({ getUser: vi.fn(), updateUser: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: supabaseAuth } }));

const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const NOTES: ReleaseNote[] = [
  { id: '2026-12-10-plans', date: '2026-12-10', title: 'Plans', points: ['Newest.'] },
  {
    id: '2026-12-05-team',
    date: '2026-12-05',
    title: 'Team tools',
    points: ['For customers.'],
    for: 'customers',
  },
  { id: '2026-12-02-graphs', date: '2026-12-02', title: 'Graphs', points: ['Oldest.'] },
];

describe('unseenNotes', () => {
  const who = { accountCreated: '2026-06-01T08:00:00.000Z', role: 'customer' as const };

  it('gives someone who never closed one every note since their account was made', () => {
    expect(unseenNotes(NOTES, { ...who, seen: null }).map((n) => n.title)).toEqual([
      'Plans',
      'Team tools',
      'Graphs',
    ]);
    // Someone who signed up on the 5th is not shown news from that day or before.
    expect(
      unseenNotes(NOTES, { ...who, seen: null, accountCreated: '2026-12-05T23:00:00.000Z' }).map(
        (n) => n.title,
      ),
    ).toEqual(['Plans']);
  });

  it('gives only the notes newer than the last one closed', () => {
    expect(unseenNotes(NOTES, { ...who, seen: '2026-12-02-graphs' }).map((n) => n.title)).toEqual([
      'Plans',
      'Team tools',
    ]);
    expect(unseenNotes(NOTES, { ...who, seen: '2026-12-10-plans' })).toEqual([]);
    // The note they closed has since been deleted from the list: still only newer ones.
    expect(unseenNotes(NOTES, { ...who, seen: '2026-12-07-gone' }).map((n) => n.title)).toEqual([
      'Plans',
    ]);
  });

  it('leaves out notes meant for the other role', () => {
    expect(unseenNotes(NOTES, { ...who, seen: null, role: 'admin' }).map((n) => n.title)).toEqual([
      'Plans',
      'Graphs',
    ]);
  });
});

describe('the release notes', () => {
  it('are newest first, each with an id of its own that starts with its date', () => {
    const ids = RELEASE_NOTES.map((note) => note.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort().reverse()).toEqual(ids);
    for (const note of RELEASE_NOTES) {
      expect(note.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(note.id.startsWith(`${note.date}-`)).toBe(true);
      expect(note.title.trim()).not.toBe('');
      expect(note.points.length).toBeGreaterThanOrEqual(1);
      expect(note.points.length).toBeLessThanOrEqual(5);
    }
  });
});

describe('the What’s new pop-up', () => {
  const me = (role: 'customer' | 'admin' = 'customer'): MeResponse => ({
    user: {
      id: USER,
      organization_id: role === 'admin' ? null : 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      email: 'a@example.com',
      full_name: 'Test Person',
      role,
      org_role: 'owner',
      disabled_at: null,
      avatar_path: null,
      created_at: '2026-06-01T08:00:00.000Z',
    },
    organization: null,
  });
  const signedIn = (metadata: Record<string, unknown> = {}): AuthContextValue => ({
    status: 'signedIn',
    session: { user: { id: USER, user_metadata: metadata } } as unknown as Session,
    signOut: async () => {},
  });
  /** What Supabase says the account holds right now. */
  const account = (metadata: Record<string, unknown>) =>
    supabaseAuth.getUser.mockResolvedValue({
      data: { user: { id: USER, user_metadata: metadata } },
    });
  const show = (auth = signedIn(), role: 'customer' | 'admin' = 'customer') =>
    render(
      <AuthContext.Provider value={auth}>
        <CurrentUserContext.Provider value={me(role)}>
          <WhatsNew notes={NOTES} />
        </CurrentUserContext.Provider>
      </AuthContext.Provider>,
    );

  beforeEach(() => {
    window.localStorage.clear();
    supabaseAuth.getUser.mockReset();
    supabaseAuth.updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
    account({});
  });

  it('lists every note not seen yet in one pop-up, and remembers the newest on closing', async () => {
    account({ whats_new_seen: '2026-12-02-graphs' });
    show();

    const dialog = await screen.findByRole('dialog', { name: "What's new" });
    expect(dialog).toHaveTextContent('Plans');
    expect(dialog).toHaveTextContent('Team tools');
    expect(dialog).not.toHaveTextContent('Graphs');

    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(supabaseAuth.updateUser).toHaveBeenCalledWith({
      data: { whats_new_seen: '2026-12-10-plans' },
    });
  });

  it('counts closing with the X as seen too', async () => {
    show();
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(supabaseAuth.updateUser).toHaveBeenCalledTimes(1);
  });

  it('shows nothing once the account has seen the newest, even if this session’s copy is old', async () => {
    // Closed on another device: the stored session here still has the older marker.
    account({ whats_new_seen: '2026-12-10-plans' });
    show(signedIn({ whats_new_seen: '2026-12-02-graphs' }));

    await waitFor(() => expect(supabaseAuth.getUser).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(supabaseAuth.updateUser).not.toHaveBeenCalled();
  });

  it('waits for the account before showing anything', () => {
    supabaseAuth.getUser.mockReturnValue(new Promise(() => {}));
    show();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays closed on this device when saving to the account fails', async () => {
    supabaseAuth.updateUser.mockRejectedValue(new Error('offline'));
    const first = show();
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    first.unmount();

    // The next visit: the account still knows nothing, this device does.
    show();
    await waitFor(() => expect(supabaseAuth.getUser).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('goes by the session and this device when the account cannot be asked', async () => {
    supabaseAuth.getUser.mockRejectedValue(new Error('offline'));
    show(signedIn({ whats_new_seen: '2026-12-05-team' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Plans');
    expect(dialog).not.toHaveTextContent('Team tools');
  });

  it('does not show an admin a note written for customers', async () => {
    show(signedIn(), 'admin');
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Plans');
    expect(dialog).toHaveTextContent('Graphs');
    expect(dialog).not.toHaveTextContent('Team tools');
  });
});
