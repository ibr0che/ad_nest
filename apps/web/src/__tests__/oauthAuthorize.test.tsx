import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse, OAuthConsent, Profile } from '@adnest/shared';
import { AuthContext, type AuthContextValue } from '@/auth/AuthContext';
import { PublicOnly, RequireAuth } from '@/auth/guards';
import { ApiError } from '@/lib/api';
import type * as ApiModule from '@/lib/api';
import { OAuthAuthorizePage } from '@/pages/public/OAuthAuthorizePage';
import { routes } from '@/routes';

const mocks = vi.hoisted(() => ({
  getMe: vi.fn(),
  getOAuthConsent: vi.fn(),
  decideOAuth: vi.fn(),
  leaveTo: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getMe: mocks.getMe,
      org: {
        ...actual.api.org,
        getOAuthConsent: mocks.getOAuthConsent,
        decideOAuth: mocks.decideOAuth,
      },
    },
  };
});
vi.mock('@/lib/leave', () => ({ leaveTo: mocks.leaveTo }));
// The pop-up has its own tests; here it would only reach for the account's saved state.
vi.mock('@/components/WhatsNew', () => ({ WhatsNew: () => null }));

const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const REDIRECT_URI = 'https://zapier.com/dashboard/auth/oauth/return/App123CLIAPI/';
const REQUEST = {
  response_type: 'code',
  client_id: 'zapier',
  redirect_uri: REDIRECT_URI,
  state: 'st@te/1',
} as const;
const ADDRESS = `/oauth/authorize?${new URLSearchParams(REQUEST).toString()}`;
const BACK_TO_ZAPIER = `${REDIRECT_URI}?code=abc&state=st%40te%2F1`;

function me(orgRole: Profile['org_role'], role: Profile['role'] = 'customer'): MeResponse {
  const admin = role === 'admin';
  return {
    user: {
      id: USER_ID,
      organization_id: admin ? null : ORG_ID,
      email: 'me@example.com',
      full_name: null,
      role,
      org_role: orgRole,
      disabled_at: null,
      avatar_path: null,
      created_at: '2026-01-01T00:00:00.000Z',
    },
    organization: admin
      ? null
      : {
          id: ORG_ID,
          name: 'Org A',
          created_at: '2026-01-01T00:00:00.000Z',
          business_setup_completed_at: null,
        },
  };
}

const CONSENT: OAuthConsent = {
  client_name: 'Zapier',
  organization_name: 'Org A',
  scopes: ['events:write', 'events:read'],
  can_authorize: true,
};

const signedIn: AuthContextValue = {
  status: 'signedIn',
  session: { user: { id: USER_ID } } as Session,
  signOut: async () => {},
};
const signedOut: AuthContextValue = { status: 'signedOut', session: null, signOut: async () => {} };

/** The real guards around the real page, with a marker for the sign-in page. */
const TREE: RouteObject[] = [
  { element: <PublicOnly />, children: [{ path: '/login', element: <p>login page</p> }] },
  {
    element: <RequireAuth />,
    children: [
      { path: '/oauth/authorize', element: <OAuthAuthorizePage /> },
      { path: '/', element: <p>home</p> },
    ],
  },
];

function renderAt(path: string, auth: AuthContextValue = signedIn) {
  const router = createMemoryRouter(TREE, { initialEntries: [path] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (value: AuthContextValue) => (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={value}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree(auth));
  return { router, signIn: () => view.rerender(tree(signedIn)) };
}

beforeEach(() => {
  mocks.getMe.mockReset().mockResolvedValue(me('owner'));
  mocks.getOAuthConsent.mockReset().mockResolvedValue(CONSENT);
  mocks.decideOAuth.mockReset().mockResolvedValue({ redirect_to: BACK_TO_ZAPIER });
  mocks.leaveTo.mockReset();
});

describe('the OAuth consent page', () => {
  it('shows who is asking, for which organization, and what it may and may not do', async () => {
    renderAt(ADDRESS);
    expect(
      await screen.findByRole('heading', { name: 'Allow Zapier to connect to Org A?' }),
    ).toBeInTheDocument();
    expect(mocks.getOAuthConsent).toHaveBeenCalledWith(REQUEST);
    expect(
      screen.getByText('Send business events such as leads, sales and bookings to AdNest'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Read what happened in AdNest: campaign changes, alerts and recommendations waiting',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Approve, change or pause anything')).toBeInTheDocument();
    expect(screen.getByText('See passwords or connection credentials')).toBeInTheDocument();
    expect(screen.getByText('Signed in as me@example.com.')).toBeInTheDocument();
    expect(mocks.leaveTo).not.toHaveBeenCalled();
  });

  it('lists only the permissions that were asked for', async () => {
    mocks.getOAuthConsent.mockResolvedValue({ ...CONSENT, scopes: ['events:write'] });
    renderAt(ADDRESS);
    await screen.findByText(/Send business events/);
    expect(screen.queryByText(/Read what happened in AdNest/)).toBeNull();
  });

  it('sends "allow" and goes where the API says', async () => {
    renderAt(ADDRESS);
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    await waitFor(() =>
      expect(mocks.decideOAuth).toHaveBeenCalledWith({ ...REQUEST, decision: 'allow' }),
    );
    await waitFor(() => expect(mocks.leaveTo).toHaveBeenCalledWith(BACK_TO_ZAPIER));
    expect(mocks.leaveTo).toHaveBeenCalledTimes(1);
    // On its way out: nothing can be pressed twice.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('sends "deny" on Cancel and goes where the API says', async () => {
    const denied = `${REDIRECT_URI}?error=access_denied&state=st%40te%2F1`;
    mocks.decideOAuth.mockResolvedValue({ redirect_to: denied });
    renderAt(ADDRESS);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(mocks.decideOAuth).toHaveBeenCalledWith({ ...REQUEST, decision: 'deny' }),
    );
    await waitFor(() => expect(mocks.leaveTo).toHaveBeenCalledWith(denied));
  });

  it('passes the PKCE challenge and scope through untouched', async () => {
    const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    const extra = {
      ...REQUEST,
      scope: 'events:write events:read',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    } as const;
    renderAt(`/oauth/authorize?${new URLSearchParams(extra).toString()}&utm_source=ignored`);
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    await waitFor(() =>
      expect(mocks.decideOAuth).toHaveBeenCalledWith({ ...extra, decision: 'allow' }),
    );
    expect(mocks.getOAuthConsent).toHaveBeenCalledWith(extra);
  });

  it('gives a member no Allow button, only Cancel', async () => {
    mocks.getMe.mockResolvedValue(me('member'));
    mocks.getOAuthConsent.mockResolvedValue({ ...CONSENT, can_authorize: false });
    renderAt(ADDRESS);
    expect(await screen.findByText('Only an owner of Org A can allow this.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it.each([
    ['no client', '/oauth/authorize?response_type=code&redirect_uri=https%3A%2F%2Fzapier.com'],
    ['another response type', ADDRESS.replace('response_type=code', 'response_type=token')],
    ['no query at all', '/oauth/authorize'],
    ['a bad challenge', `${ADDRESS}&code_challenge=short`],
  ])('shows an error for an address with %s, and asks the API nothing', async (_name, path) => {
    renderAt(path);
    expect(
      await screen.findByRole('heading', { name: 'This connection link is not valid' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(mocks.getOAuthConsent).not.toHaveBeenCalled();
    expect(mocks.decideOAuth).not.toHaveBeenCalled();
    expect(mocks.leaveTo).not.toHaveBeenCalled();
  });

  it('shows the API’s refusal of an unknown client or address, and goes nowhere', async () => {
    mocks.getOAuthConsent.mockRejectedValue(
      new ApiError(400, 'invalid_request', 'This address is not registered for Zapier.'),
    );
    const { router } = renderAt(ADDRESS);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This address is not registered for Zapier.',
    );
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(mocks.decideOAuth).not.toHaveBeenCalled();
    expect(mocks.leaveTo).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/oauth/authorize');
  });

  it('shows a failed decision and stays, with the buttons usable again', async () => {
    mocks.decideOAuth.mockRejectedValue(
      new ApiError(403, 'forbidden', 'Only an owner can allow this.'),
    );
    renderAt(ADDRESS);
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    expect(await screen.findByText('Only an owner can allow this.')).toBeInTheDocument();
    expect(mocks.leaveTo).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
  });

  it('tells an admin there is no organization to connect, and asks the API nothing', async () => {
    mocks.getMe.mockResolvedValue(me('member', 'admin'));
    renderAt(ADDRESS);
    expect(await screen.findByText(/Admins have no organization to connect/)).toBeInTheDocument();
    expect(mocks.getOAuthConsent).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('sends a signed-out visitor to sign in, and brings them back with the query intact', async () => {
    const { router, signIn } = renderAt(ADDRESS, signedOut);
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(mocks.getMe).not.toHaveBeenCalled();
    expect(mocks.getOAuthConsent).not.toHaveBeenCalled();

    signIn();
    expect(
      await screen.findByRole('heading', { name: 'Allow Zapier to connect to Org A?' }),
    ).toBeInTheDocument();
    const { pathname, search } = router.state.location;
    expect(`${pathname}${search}`).toBe(ADDRESS);
    expect(mocks.getOAuthConsent).toHaveBeenCalledWith(REQUEST);
    expect(mocks.leaveTo).not.toHaveBeenCalled();
  });

  it('is routed behind sign-in only, outside the visitor and role guards', () => {
    const parents = (list: RouteObject[], trail: RouteObject[]): RouteObject[] | null => {
      for (const route of list) {
        if (route.path === '/oauth/authorize') return trail;
        const found = route.children ? parents(route.children, [...trail, route]) : null;
        if (found) return found;
      }
      return null;
    };
    const trail = parents(routes, []);
    expect(trail).toHaveLength(1);
    expect((trail![0]!.element as { type: unknown }).type).toBe(RequireAuth);
  });
});
