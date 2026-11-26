import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '@adnest/shared';
import { AuthContext, CurrentUserContext, type AuthContextValue } from '@/auth/AuthContext';
import { ThemeProvider } from '@/components/theme-provider';
import { CustomerLayout } from '@/layouts/CustomerLayout';
import type * as ApiModule from '@/lib/api';
import { routes } from '@/routes';

const org = vi.hoisted(() => ({ getSuggestionStatus: vi.fn(), listAiRequests: vi.fn() }));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, ...org } } };
});

const owner: MeResponse = {
  user: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    organization_id: '11111111-1111-4111-8111-111111111111',
    email: 'me@example.com',
    full_name: 'Me Myself',
    role: 'customer',
    org_role: 'owner',
    disabled_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  organization: {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Org A',
    created_at: '2026-01-01T00:00:00.000Z',
  },
};

const auth: AuthContextValue = {
  status: 'signedIn',
  session: { user: { id: owner.user.id } } as Session,
  signOut: async () => {},
};

/** Pretends the window is (or is not) wide enough for the docked assistant. */
function setWide(wide: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('80rem') ? wide : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    })),
  );
}

function renderShell(as: MeResponse) {
  const router = createMemoryRouter(
    [
      {
        path: '/app',
        element: <CustomerLayout />,
        children: [{ index: true, element: <p>page</p> }],
      },
    ],
    { initialEntries: ['/app'] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={auth}>
          <CurrentUserContext.Provider value={as}>
            <RouterProvider router={router} />
          </CurrentUserContext.Provider>
        </AuthContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  org.getSuggestionStatus.mockReset().mockResolvedValue({
    enabled: true,
    provider: 'openrouter',
    local: false,
    model: 'openai/gpt-oss-120b',
    last_review: null,
  });
  org.listAiRequests.mockReset().mockResolvedValue({ data: [] });
});
afterEach(() => vi.unstubAllGlobals());

describe('the customer shell', () => {
  it('has a navigation rail without Budget or Settings entries', async () => {
    setWide(true);
    renderShell(owner);

    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Overview', 'Campaigns', 'Products', 'Connections', 'Approvals', 'Activity']);
    expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('keeps Settings and Sign out under the account button', async () => {
    setWide(true);
    renderShell(owner);

    fireEvent.keyDown(screen.getByRole('button', { name: 'Account and settings' }), {
      key: 'Enter',
    });

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('me@example.com')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/app/settings',
    );
    expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('has a header naming the workspace and a footer linking the policies', () => {
    setWide(true);
    renderShell(owner);

    expect(within(screen.getByRole('banner')).getByText('Org A')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveTextContent('page');
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  });

  it('no longer has a Budget page to go to', () => {
    const paths = JSON.stringify(routes);
    expect(paths).not.toContain('"budget"');
    expect(paths).toContain('"approvals"');
  });

  it('carries no AI chat: that lives on the Approvals page', async () => {
    setWide(true);
    renderShell(owner);

    expect(await screen.findByText('page')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'AdNest AI' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask AdNest AI' })).not.toBeInTheDocument();
    expect(org.getSuggestionStatus).not.toHaveBeenCalled();
    expect(org.listAiRequests).not.toHaveBeenCalled();
  });

  it('sends the brand link into the app, not to the landing page', () => {
    setWide(true);
    renderShell(owner);

    for (const link of screen.getAllByRole('link', { name: 'AdNest' })) {
      expect(link).toHaveAttribute('href', '/home');
    }
  });
});
