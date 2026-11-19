import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signUpSchema } from '@/lib/formSchemas';
import { SignUpPage } from '@/pages/public/SignUpPage';

const signUp = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { signUp } } }));

const VALID = {
  fullName: 'Ada Lovelace',
  organizationName: 'Analytical Engines',
  email: 'ada@example.com',
  password: 'correct-horse',
  confirm: 'correct-horse',
};

function renderPage() {
  const router = createMemoryRouter(
    [
      { path: '/signup', element: <SignUpPage /> },
      { path: '/login', element: <p>login page</p> },
    ],
    { initialEntries: ['/signup'] },
  );
  render(<RouterProvider router={router} />);
}

function fillAndSubmit(values: typeof VALID) {
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  type('Your name', values.fullName);
  type('Company or organization', values.organizationName);
  type('Email', values.email);
  type('Password', values.password);
  type('Confirm password', values.confirm);
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('signUpSchema', () => {
  it('accepts a complete form', () => {
    expect(signUpSchema.safeParse(VALID).success).toBe(true);
  });

  it('requires an organization name', () => {
    expect(signUpSchema.safeParse({ ...VALID, organizationName: '   ' }).success).toBe(false);
  });

  it('rejects short and mismatched passwords', () => {
    expect(signUpSchema.safeParse({ ...VALID, password: 'short', confirm: 'short' }).success).toBe(
      false,
    );
    expect(signUpSchema.safeParse({ ...VALID, confirm: 'something-else' }).success).toBe(false);
  });
});

describe('SignUpPage', () => {
  beforeEach(() => signUp.mockReset());

  it('sends the name and organization as user metadata and asks to confirm the email', async () => {
    signUp.mockResolvedValue({ data: { user: {}, session: null }, error: null });
    renderPage();
    fillAndSubmit(VALID);

    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(signUp).toHaveBeenCalledWith({
      email: VALID.email,
      password: VALID.password,
      options: {
        data: { full_name: VALID.fullName, organization_name: VALID.organizationName },
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
  });

  it('does not call Supabase when the form is invalid', async () => {
    renderPage();
    fillAndSubmit({ ...VALID, confirm: 'different-password' });

    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('shows the error when Supabase rejects the sign-up', async () => {
    signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { status: 422, message: 'User already registered' },
    });
    renderPage();
    fillAndSubmit(VALID);

    await waitFor(() => expect(screen.getByText('User already registered')).toBeInTheDocument());
    expect(screen.queryByText('Check your email')).not.toBeInTheDocument();
  });
});
