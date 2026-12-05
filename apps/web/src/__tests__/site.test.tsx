import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/auth/AuthContext';
import { AuthProvider } from '@/auth/AuthProvider';
import { VisitorsOnly } from '@/auth/guards';
import { ThemeProvider } from '@/components/theme-provider';
import { CenteredCard, PublicLayout } from '@/layouts/PublicLayout';
import { queryClient } from '@/lib/queryClient';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { AboutPage } from '@/pages/public/AboutPage';
import { ContactPage } from '@/pages/public/ContactPage';
import { DataDeletionPage } from '@/pages/public/DataDeletionPage';
import { ForgotPasswordPage } from '@/pages/public/ForgotPasswordPage';
import { LandingPage } from '@/pages/public/LandingPage';
import { PrivacyPage } from '@/pages/public/PrivacyPage';
import { TermsPage } from '@/pages/public/TermsPage';
import { routes } from '@/routes';

type AuthListener = (event: string, session: Session | null) => void;
const supabaseAuth = vi.hoisted(() => ({
  listener: null as AuthListener | null,
  resetPasswordForEmail: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: (listener: AuthListener) => {
        supabaseAuth.listener = listener;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      resetPasswordForEmail: supabaseAuth.resetPasswordForEmail,
      signOut: supabaseAuth.signOut,
    },
  },
}));

const signedOut: AuthContextValue = { status: 'signedOut', session: null, signOut: async () => {} };
const signedIn: AuthContextValue = {
  status: 'signedIn',
  session: { user: { id: 'user-1' } } as Session,
  signOut: async () => {},
};

function renderSite(path: string, auth: AuthContextValue = signedOut) {
  const router = createMemoryRouter(
    [
      {
        element: <PublicLayout />,
        children: [
          {
            element: <CenteredCard />,
            children: [{ path: '/forgot-password', element: <ForgotPasswordPage /> }],
          },
          { element: <VisitorsOnly />, children: [{ path: '/', element: <LandingPage /> }] },
          { path: '/home', element: <p>app home</p> },
          { path: '/about', element: <AboutPage /> },
          { path: '/privacy', element: <PrivacyPage /> },
          { path: '/terms', element: <TermsPage /> },
          { path: '/contact', element: <ContactPage /> },
          { path: '/data-deletion', element: <DataDeletionPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>
          <RouterProvider router={router} />
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // jsdom has no matchMedia; the theme provider asks it for the system colour scheme.
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  );
  supabaseAuth.resetPasswordForEmail.mockReset();
  document.title = 'AdNest';
});

describe('the public site', () => {
  it('frames every page with a header, the page, and a footer linking the policies', () => {
    renderSite('/about');

    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'AdNest' })).toHaveAttribute('href', '/');
    expect(within(header).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(within(header).getByRole('link', { name: 'Get started' })).toHaveAttribute(
      'href',
      '/signup',
    );
    expect(screen.getByRole('main')).toContainElement(
      screen.getByRole('heading', { level: 1, name: 'About AdNest' }),
    );
    const footer = screen.getByRole('contentinfo');
    expect(
      within(footer)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['About', '/about'],
      ['Privacy', '/privacy'],
      ['Data deletion', '/data-deletion'],
      ['Terms', '/terms'],
      ['Contact', '/contact'],
    ]);
    expect(footer).toHaveTextContent(`© ${new Date().getFullYear()} AdNest`);
  });

  it('offers the way back into the app to someone who is signed in', () => {
    renderSite('/privacy', signedIn);

    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'Open the app' })).toHaveAttribute(
      'href',
      '/home',
    );
    expect(within(header).queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it.each([
    ['/privacy', 'Privacy Policy', 'What we collect'],
    ['/terms', 'Terms of Service', 'Your advertising and your money'],
    ['/contact', 'Contact', 'Support'],
  ])('%s has one h1, sections under it, and names itself in the tab', (path, title, section) => {
    renderSite(path);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: section })).toBeInTheDocument();
    expect(document.title).toBe(`${title} · AdNest`);
  });

  it('dates the policies and makes the Google data commitment', () => {
    renderSite('/privacy');

    expect(screen.getByText(/^Last updated /)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Google API Services User Data Policy' }),
    ).toHaveAttribute('href', 'https://developers.google.com/terms/api-services-user-data-policy');
    expect(screen.getByText(/Limited Use requirements/)).toBeInTheDocument();
  });

  it('explains Meta data and how to delete it, at the address given to Meta', () => {
    renderSite('/privacy');

    // Meta's app settings link to /privacy#delete-your-data as the deletion instructions.
    const deletion = document.getElementById('delete-your-data');
    expect(deletion).not.toBeNull();
    expect(
      within(deletion!).getByRole('heading', { level: 2, name: 'Deleting your data' }),
    ).toBeInTheDocument();
    expect(within(deletion!).getByText(/Remove AdNest from Facebook:/)).toBeInTheDocument();
    expect(screen.getByText(/Meta \(Facebook and Instagram\) ads,/)).toBeInTheDocument();
    expect(screen.getByText(/What we receive from Meta is used only/)).toBeInTheDocument();
    // What the deletion callback keeps is stated, and the status page is linked.
    expect(screen.getByText(/When Facebook sends us a deletion request/)).toBeInTheDocument();
    expect(within(deletion!).getByRole('link', { name: 'data deletion page' })).toHaveAttribute(
      'href',
      '/data-deletion',
    );
  });

  it.each(['/contact', '/privacy', '/terms'])('gives the contact address on %s', (path) => {
    renderSite(path);

    const links = screen.getAllByRole('link', { name: 'contact@adnesthub.com' });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute('href', 'mailto:contact@adnesthub.com');
    }
    expect(screen.queryByText(/contact address .* \(not yet available\)/)).not.toBeInTheDocument();
  });

  it('shows "page not found" inside the same frame', () => {
    renderSite('/no-such-page');

    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(document.title).toBe('Page not found · AdNest');
  });

  it('has a route for every page the footer links to', () => {
    const paths = JSON.stringify(routes);
    for (const path of ['/about', '/privacy', '/data-deletion', '/terms', '/contact']) {
      expect(paths).toContain(`"${path}"`);
    }
  });
});

describe('the data deletion page', () => {
  beforeEach(() => queryClient.clear());

  it('explains every way to have data deleted, without asking for a sign-in', () => {
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);
    renderSite('/data-deletion');
    expect(screen.getByRole('heading', { level: 1, name: 'Data deletion' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Remove AdNest from Facebook' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Your request' })).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("shows a request's status from its confirmation code, asked without a token", async () => {
    const fetchSpy = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            confirmation_code: 'ABC123DEF456',
            status: 'completed',
            requested_at: '2026-12-04T12:00:00.000Z',
            completed_at: '2026-12-04T12:00:00.000Z',
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetchSpy);
    renderSite('/data-deletion?code=ABC123DEF456');
    expect(await screen.findByText('complete')).toBeInTheDocument();
    expect(screen.getByText('ABC123DEF456')).toBeInTheDocument();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toMatch(/\/api\/v1\/meta\/data-deletion\/ABC123DEF456$/);
    expect(JSON.stringify(init?.headers ?? {})).not.toContain('Authorization');
    vi.unstubAllGlobals();
  });

  it('says when no request has that code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ error: { code: 'not_found', message: 'No request' } }), {
            status: 404,
          }),
      ),
    );
    renderSite('/data-deletion?code=NOPE12345');
    expect(
      await screen.findByText(/We have no request with this confirmation code/),
    ).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe('the landing page', () => {
  const loading: AuthContextValue = { status: 'loading', session: null, signOut: async () => {} };

  it('tells a visitor what AdNest is and offers the two ways in', () => {
    renderSite('/');

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/asks before it acts/);
    const main = screen.getByRole('main');
    expect(
      within(main)
        .getAllByRole('link', { name: 'Get started' })
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/signup', '/signup']);
    expect(within(main).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    for (const section of [
      'How it works',
      'What it does for you',
      'You stay in control',
      'More places to advertise',
      'Common questions',
    ]) {
      expect(screen.getByRole('heading', { level: 2, name: section })).toBeInTheDocument();
    }
    // No plans or prices on the landing page (the owner, 2026-11-30).
    expect(screen.queryByRole('heading', { name: 'Grow into it' })).not.toBeInTheDocument();
    expect(within(main).queryByRole('link', { name: /plans and prices/ })).not.toBeInTheDocument();
    expect(document.title).toBe('AI-assisted Google Ads for small businesses · AdNest');
  });

  it('labels its sample suggestion as an example, with nothing to press', () => {
    renderSite('/');

    const example = screen.getByLabelText('Example of a suggestion');
    expect(within(example).getByText('Example')).toBeInTheDocument();
    expect(within(example).queryByRole('button')).not.toBeInTheDocument();
  });

  it('says TikTok accounts can be connected and the other ad channels are only planned', () => {
    renderSite('/');

    const coming = screen
      .getByRole('heading', { level: 2, name: 'More places to advertise' })
      .closest('section')!;
    for (const channel of ['YouTube ads', 'TikTok ads', 'Instagram ads']) {
      expect(within(coming).getByRole('heading', { level: 3, name: channel })).toBeInTheDocument();
    }
    const tiktok = within(coming).getByRole('heading', {
      level: 3,
      name: 'TikTok ads',
    }).parentElement!;
    expect(within(tiktok).getByText('Connect now')).toBeInTheDocument();
    expect(within(coming).getAllByText('Planned')).toHaveLength(2);
    expect(within(coming).getByText(/not yet available/)).toBeInTheDocument();
  });

  it('sends someone who is signed in straight to their app', async () => {
    renderSite('/', signedIn);

    expect(await screen.findByText('app home')).toBeInTheDocument();
    expect(screen.queryByText(/asks before it acts/)).not.toBeInTheDocument();
  });

  it('shows neither page while it is still finding out who is there', () => {
    renderSite('/', loading);

    expect(screen.queryByText(/asks before it acts/)).not.toBeInTheDocument();
    expect(screen.queryByText('app home')).not.toBeInTheDocument();
  });

  it('is the route at /, with the app home behind sign-in at /home', () => {
    const paths = JSON.stringify(routes);
    expect(paths).toContain('"/"');
    expect(paths).toContain('"/home"');
  });

  it('keeps Pricing for visitors: behind the same guard as /, so signed-in people go home', () => {
    type Route = { path?: string; element?: unknown; children?: Route[] };
    const visitorsOnly = (list: Route[]): Route | undefined =>
      list
        .flatMap((r) => [r, ...(r.children ? [visitorsOnly(r.children)] : [])])
        .find(
          (r): r is Route =>
            Boolean(r) &&
            (r as Route).element !== undefined &&
            ((r as Route).element as { type?: unknown }).type === VisitorsOnly,
        );
    const guard = visitorsOnly(routes as Route[]);
    expect(guard?.children?.map((r) => r.path)).toEqual(['/']);
    // The pricing page is gone (the owner, 2026-11-30): old links go to the home page.
    const pricing = (routes as Route[])
      .flatMap((r) => [r, ...(r.children ?? [])])
      .find((r) => r.path === '/pricing');
    expect((pricing?.element as { props?: { to?: string } } | undefined)?.props?.to).toBe('/');
  });
});

describe('asking for a password reset', () => {
  const submit = async () => {
    renderSite('/forgot-password');
    expect(screen.getByRole('heading', { level: 1, name: 'Reset your password' })).toBeVisible();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'me@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(supabaseAuth.resetPasswordForEmail).toHaveBeenCalledTimes(1));
  };

  it('does not claim an email is on its way when the request never arrived', async () => {
    supabaseAuth.resetPasswordForEmail.mockResolvedValue({
      error: { status: 0, message: 'Failed to fetch' },
    });
    await submit();

    expect(await screen.findByText(/could not be sent/)).toBeInTheDocument();
    expect(screen.queryByText(/me@example.com/)).not.toBeInTheDocument();
  });

  it('gives the same neutral answer whether or not the account exists', async () => {
    supabaseAuth.resetPasswordForEmail.mockResolvedValue({
      error: { status: 400, message: 'User not found' },
    });
    await submit();

    expect(await screen.findByText(/me@example.com/)).toBeInTheDocument();
    expect(screen.queryByText(/could not be sent/)).not.toBeInTheDocument();
  });
});

describe('AuthProvider', () => {
  const session = (userId: string) => ({ user: { id: userId } }) as Session;
  const emit = (event: string, next: Session | null) =>
    act(() => supabaseAuth.listener!(event, next));

  it('drops cached data when the account changes, and keeps it when it does not', () => {
    const clear = vi.spyOn(queryClient, 'clear');
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <p>app</p>
        </AuthProvider>
      </QueryClientProvider>,
    );

    emit('INITIAL_SESSION', session('user-1'));
    emit('TOKEN_REFRESHED', session('user-1'));
    expect(clear).not.toHaveBeenCalled();

    // Another account's magic link opened in the same browser: no sign-out in between.
    emit('SIGNED_IN', session('user-2'));
    expect(clear).toHaveBeenCalledTimes(1);

    emit('SIGNED_OUT', null);
    expect(clear).toHaveBeenCalledTimes(2);
    clear.mockRestore();
  });
});
