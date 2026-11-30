import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse, Role } from '@adnest/shared';
import { AuthContext, type AuthContextValue } from '@/auth/AuthContext';
import { PublicOnly, RequireAuth, RequireRole, RoleHomeRedirect } from '@/auth/guards';
import { ApiError } from '@/lib/api';
import type * as ApiModule from '@/lib/api';

const getMe = vi.hoisted(() => vi.fn<() => Promise<MeResponse>>());

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, getMe } };
});

const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function meAs(role: Role): MeResponse {
  return {
    user: {
      id: USER_ID,
      organization_id: null,
      email: 'user@example.com',
      full_name: 'Test User',
      role,
      org_role: 'member',
      disabled_at: null,
      avatar_path: null,
      created_at: '2026-01-01T00:00:00.000Z',
    },
    organization: null,
  };
}

const signedIn: AuthContextValue = {
  status: 'signedIn',
  session: { user: { id: USER_ID } } as Session,
  signOut: async () => {},
};
const signedOut: AuthContextValue = { status: 'signedOut', session: null, signOut: async () => {} };
const loading: AuthContextValue = { status: 'loading', session: null, signOut: async () => {} };

/** A cut-down copy of the real route tree with text markers instead of pages. */
function renderAt(path: string, auth: AuthContextValue) {
  const router = createMemoryRouter(
    [
      {
        element: <PublicOnly />,
        children: [{ path: '/login', element: <p>login page</p> }],
      },
      {
        element: <RequireAuth />,
        children: [
          { path: '/', element: <RoleHomeRedirect /> },
          {
            element: <RequireRole role="customer" />,
            children: [{ path: '/app', element: <p>customer area</p> }],
          },
          {
            element: <RequireRole role="admin" />,
            children: [{ path: '/admin', element: <p>admin area</p> }],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  getMe.mockReset();
});

describe('route guards', () => {
  it('sends a signed-out visitor to login without calling the API', async () => {
    const router = renderAt('/admin', signedOut);
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(getMe).not.toHaveBeenCalled();
  });

  it('shows a loader, not protected content, while the session is restoring', () => {
    renderAt('/admin', loading);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText('admin area')).not.toBeInTheDocument();
  });

  it('keeps a customer out of the admin area', async () => {
    getMe.mockResolvedValue(meAs('customer'));
    const router = renderAt('/admin', signedIn);
    expect(await screen.findByText('customer area')).toBeInTheDocument();
    expect(screen.queryByText('admin area')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/app');
  });

  it('lets an admin into the admin area', async () => {
    getMe.mockResolvedValue(meAs('admin'));
    renderAt('/admin', signedIn);
    expect(await screen.findByText('admin area')).toBeInTheDocument();
  });

  it('sends an admin away from the customer area', async () => {
    getMe.mockResolvedValue(meAs('admin'));
    const router = renderAt('/app', signedIn);
    expect(await screen.findByText('admin area')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin');
  });

  it.each([
    ['customer', '/app'],
    ['admin', '/admin'],
  ] as const)('sends a %s from / to %s', async (role, expected) => {
    getMe.mockResolvedValue(meAs(role));
    const router = renderAt('/', signedIn);
    await screen.findByText(`${role} area`);
    expect(router.state.location.pathname).toBe(expected);
  });

  it('redirects a signed-in user away from the login page', async () => {
    getMe.mockResolvedValue(meAs('customer'));
    renderAt('/login', signedIn);
    expect(await screen.findByText('customer area')).toBeInTheDocument();
  });

  it('shows a disabled-account screen instead of the app', async () => {
    getMe.mockRejectedValue(
      new ApiError(403, 'account_disabled', 'This account has been disabled'),
    );
    renderAt('/app', signedIn);
    expect(await screen.findByText('Account disabled')).toBeInTheDocument();
    expect(screen.queryByText('customer area')).not.toBeInTheDocument();
  });

  it('shows an error with a retry when the account cannot be loaded', async () => {
    getMe.mockRejectedValue(new ApiError(500, 'internal_error', 'Something went wrong'));
    renderAt('/app', signedIn);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your account');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
