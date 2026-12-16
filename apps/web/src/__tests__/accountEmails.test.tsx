import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '@adnest/shared';
import { AuthContext, CurrentUserContext, type AuthContextValue } from '@/auth/AuthContext';
import { EmailSection } from '@/components/AccountCards';
import { NewPasswordForm } from '@/components/NewPasswordForm';
import { AuthCallbackPage } from '@/pages/public/AuthCallbackPage';

const supabaseAuth = vi.hoisted(() => ({
  getUser: vi.fn(),
  updateUser: vi.fn(),
  reauthenticate: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: supabaseAuth } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const me: MeResponse = {
  user: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    organization_id: null,
    email: 'me@example.com',
    full_name: 'Me',
    role: 'customer',
    org_role: 'owner',
    disabled_at: null,
    avatar_path: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  organization: null,
};

const authError = (code: string, message = code) => ({ code, message, name: 'AuthApiError' });

beforeEach(() => {
  supabaseAuth.getUser.mockReset().mockResolvedValue({ data: { user: { new_email: null } } });
  supabaseAuth.updateUser.mockReset().mockResolvedValue({ data: { user: {} }, error: null });
  supabaseAuth.reauthenticate.mockReset().mockResolvedValue({ data: {}, error: null });
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

function renderEmailCard() {
  return render(
    <CurrentUserContext.Provider value={me}>
      <EmailSection />
    </CurrentUserContext.Provider>,
  );
}

describe('changing the email address', () => {
  it('asks Supabase to send the change email and shows the change as waiting', async () => {
    supabaseAuth.updateUser.mockResolvedValue({
      data: { user: { new_email: 'new@example.com' } },
      error: null,
    });
    renderEmailCard();

    // The field stays hidden until the person chooses to change the address.
    expect(screen.queryByLabelText('New email address')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('New email address'), {
      target: { value: 'new@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));

    await waitFor(() =>
      expect(supabaseAuth.updateUser).toHaveBeenCalledWith(
        { email: 'new@example.com' },
        { emailRedirectTo: `${window.location.origin}/auth/callback` },
      ),
    );
    expect(await screen.findByText(/Waiting for you to confirm new@example.com/)).toBeVisible();
  });

  it('shows a change already waiting when the card opens', async () => {
    supabaseAuth.getUser.mockResolvedValue({ data: { user: { new_email: 'later@example.com' } } });
    renderEmailCard();
    expect(await screen.findByText(/Waiting for you to confirm later@example.com/)).toBeVisible();
  });

  it('refuses the address already in use without asking Supabase', async () => {
    renderEmailCard();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('New email address'), {
      target: { value: 'ME@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));

    expect(await screen.findByText('That is already your email address')).toBeVisible();
    expect(supabaseAuth.updateUser).not.toHaveBeenCalled();
  });
});

describe('changing the password when Supabase asks to reauthenticate', () => {
  function fillPasswords() {
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'longpassword' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'longpassword' },
    });
  }

  it('sends a code, then saves the password with it as the nonce', async () => {
    const onDone = vi.fn();
    supabaseAuth.updateUser
      .mockResolvedValueOnce({ data: { user: null }, error: authError('reauthentication_needed') })
      .mockResolvedValueOnce({ data: { user: {} }, error: null });
    render(<NewPasswordForm submitLabel="Update password" onDone={onDone} />);

    fillPasswords();
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    const codeField = await screen.findByLabelText('Code from your email');
    expect(supabaseAuth.reauthenticate).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/We emailed you a code/)).toBeVisible();

    fireEvent.change(codeField, { target: { value: ' 123456 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(supabaseAuth.updateUser).toHaveBeenLastCalledWith({
      password: 'longpassword',
      nonce: '123456',
    });
  });

  it('says so when the code is wrong', async () => {
    supabaseAuth.updateUser
      .mockResolvedValueOnce({ data: { user: null }, error: authError('reauthentication_needed') })
      .mockResolvedValueOnce({
        data: { user: null },
        error: authError('reauthentication_not_valid'),
      });
    render(<NewPasswordForm submitLabel="Update password" onDone={vi.fn()} />);

    fillPasswords();
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
    fireEvent.change(await screen.findByLabelText('Code from your email'), {
      target: { value: '000000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    expect(await screen.findByText(/That code is wrong or has expired/)).toBeVisible();
  });

  it('saves straight away when no code is needed', async () => {
    const onDone = vi.fn();
    render(<NewPasswordForm submitLabel="Update password" onDone={onDone} />);
    fillPasswords();
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(supabaseAuth.updateUser).toHaveBeenCalledWith({ password: 'longpassword' });
    expect(supabaseAuth.reauthenticate).not.toHaveBeenCalled();
  });
});

describe('the link landing page', () => {
  it("shows Supabase's note after the first of two email-change links", () => {
    window.history.replaceState(
      null,
      '',
      '/auth/callback#message=Confirmation+link+accepted.+Please+proceed+to+confirm+link+sent+to+the+other+email',
    );
    const auth: AuthContextValue = {
      status: 'signedIn',
      session: { user: { id: me.user.id } } as Session,
      signOut: async () => {},
    };
    const router = createMemoryRouter([{ path: '/auth/callback', element: <AuthCallbackPage /> }], {
      initialEntries: ['/auth/callback'],
    });
    render(
      <AuthContext.Provider value={auth}>
        <RouterProvider router={router} />
      </AuthContext.Provider>,
    );

    expect(screen.getByRole('heading', { name: 'Link accepted' })).toBeVisible();
    expect(screen.getByText(/confirm link sent to the other email/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to Settings' })).toHaveAttribute(
      'href',
      '/settings/profile',
    );
  });
});
