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
import { AI_CHAT } from './aiChatFixture';
import { routes } from '@/routes';

const org = vi.hoisted(() => ({
  getSuggestionStatus: vi.fn(),
  listAiRequests: vi.fn(),
  listAiChats: vi.fn(),
  createAiChat: vi.fn(),
  listApprovals: vi.fn(),
}));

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
    avatar_path: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  organization: {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Org A',
    created_at: '2026-01-01T00:00:00.000Z',
  },
};

const signOut = vi.fn(async () => {});
const auth: AuthContextValue = {
  status: 'signedIn',
  session: { user: { id: owner.user.id } } as Session,
  signOut,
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
      { path: '/settings', element: <p>settings page</p> },
      { path: '/settings/profile', element: <p>profile settings</p> },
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
  });
  org.listAiRequests.mockReset().mockResolvedValue({ data: [] });
  org.listAiChats
    .mockReset()
    .mockResolvedValue({ folders: [], chats: [], remembers: false, separate_folders: false });
  org.createAiChat.mockReset().mockResolvedValue(AI_CHAT);
  org.listApprovals.mockReset().mockResolvedValue({ data: [], total: 0 });
  signOut.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('the customer shell', () => {
  it('has a navigation rail with the pages, Settings last, and no Budget', async () => {
    setWide(true);
    renderShell(owner);

    const nav = screen.getByRole('navigation', { name: 'Main' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Overview',
      'AdNest AI',
      'Campaigns',
      'Activity',
      'Settings',
    ]);
    const settings = links.at(-1)!;
    expect(settings).toHaveAccessibleName('Settings');
    expect(settings).toHaveAttribute('title', 'Settings');
    expect(settings).toHaveAttribute('href', '/settings');
    expect(settings.querySelector('svg')).not.toBeNull();
    expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('goes to the profile in Settings from the account button, with no menu in between', async () => {
    setWide(true);
    renderShell(owner);

    const account = screen.getByRole('link', { name: 'Your profile' });
    expect(account).toHaveAttribute('href', '/settings/profile');
    fireEvent.click(account);
    expect(await screen.findByText('profile settings')).toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('signs out from under Settings on wider screens, and from the header on phones', () => {
    setWide(true);
    renderShell(owner);

    expect(screen.queryByRole('button', { name: 'Change mode' })).not.toBeInTheDocument();
    // Both are in the page; the screen width decides which one shows.
    const [inHeader, inRail] = screen.getAllByRole('button', { name: 'Sign out' });
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Sign out' })).toBe(
      inHeader,
    );
    expect(inHeader).toHaveClass('md:hidden');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    // Straight after the navigation, whose last item is Settings.
    expect(nav.nextElementSibling).toBe(inRail);
    expect(inRail).toHaveClass('hidden', 'md:inline-flex');

    fireEvent.click(inRail!);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('has a bell that counts the changes waiting and lists the newest', async () => {
    setWide(true);
    org.listApprovals.mockResolvedValue({
      data: [
        {
          id: '55555555-5555-4555-8555-555555555555',
          organization_id: owner.organization!.id,
          campaign_id: '44444444-4444-4444-8444-444444444444',
          campaign_name: 'Brand search',
          kind: 'campaign.set_status',
          source: 'user',
          proposed: { status: 'paused' },
          previous: { status: 'enabled' },
          status: 'pending',
          requested_by: owner.user.id,
          note: null,
          reason: null,
          evidence: null,
          decided_by: null,
          decided_at: null,
          decision_note: null,
          apply_error: null,
          created_at: '2026-06-01T00:00:00.000Z',
        },
      ],
      total: 7,
    });
    renderShell(owner);

    const bell = await screen.findByRole('button', { name: 'Notifications: 7 waiting' });
    expect(org.listApprovals).toHaveBeenCalledWith({ state: 'pending', limit: 5, offset: 0 });
    // Before the account button.
    expect(
      bell.compareDocumentPosition(screen.getByRole('link', { name: 'Your profile' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.keyDown(bell, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Pause the campaign')).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'See all 7 on Campaigns' })).toHaveAttribute(
      'href',
      '/app/campaigns?view=waiting',
    );
  });

  it('says so in the bell when nothing is waiting', async () => {
    setWide(true);
    renderShell(owner);

    const bell = await screen.findByRole('button', { name: 'Notifications' });
    fireEvent.keyDown(bell, { key: 'Enter' });
    expect(await screen.findByText('Nothing is waiting for you.')).toBeInTheDocument();
  });

  it('has a header with the logo and name but not the workspace, and a footer linking the policies', () => {
    setWide(true);
    renderShell(owner);

    const header = screen.getByRole('banner');
    const home = within(header).getByRole('link', { name: 'AdNest' });
    expect(home).toHaveAttribute('href', '/home');
    // The logo comes first, before the name.
    expect(home.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(within(header).queryByText('Org A')).not.toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveTextContent('page');
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  });

  it('keeps the name, the bell and the account button in the header, not the rail', async () => {
    setWide(true);
    renderShell(owner);

    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'AdNest' })).toBeInTheDocument();
    expect(
      await within(header).findByRole('button', { name: 'Notifications' }),
    ).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: 'Your profile' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('button')).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'AdNest' })).not.toBeInTheDocument();
  });

  it('no longer has a Budget page to go to', () => {
    const paths = JSON.stringify(routes);
    expect(paths).not.toContain('"budget"');
    expect(paths).toContain('"approvals"');
    expect(paths).toContain('"assistant"');
  });

  it('links owners to the AdNest AI page, and leaves it out for members', () => {
    setWide(true);
    const { unmount } = renderShell(owner);
    expect(
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
        name: 'AdNest AI',
      }),
    ).toHaveAttribute('href', '/app/assistant');
    unmount();

    renderShell({ ...owner, user: { ...owner.user, org_role: 'member' } });
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('link', { name: 'AdNest AI' })).not.toBeInTheDocument();
    // Approvals are decided on the Campaigns page: there is no page of their own.
    expect(within(nav).queryByRole('link', { name: 'Approvals' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Campaigns' })).toBeInTheDocument();
  });

  it('carries no AI chat: that lives on the Assistant page', async () => {
    setWide(true);
    renderShell(owner);

    expect(await screen.findByText('page')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'AdNest AI' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask AdNest AI' })).not.toBeInTheDocument();
    expect(org.getSuggestionStatus).not.toHaveBeenCalled();
    expect(org.listAiRequests).not.toHaveBeenCalled();
  });

  it('on phones, hides the rail and lists the pages in a menu at the end of the header', async () => {
    setWide(true);
    renderShell(owner);

    expect(screen.getByRole('navigation', { name: 'Main' }).parentElement).toHaveClass(
      'hidden',
      'md:flex',
    );
    const menuButton = within(screen.getByRole('banner')).getByRole('button', { name: 'Menu' });
    expect(menuButton).toHaveClass('md:hidden');

    fireEvent.keyDown(menuButton, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Overview',
      'AdNest AI',
      'Campaigns',
      'Activity',
      'Settings',
    ]);
    expect(items[0]).toHaveAttribute('href', '/app');
    expect(items.at(-1)).toHaveAttribute('href', '/settings');
  });

  it('collapses the rail to icons, keeps the names as labels, and remembers the choice', () => {
    window.localStorage.removeItem('adnest-nav-collapsed');
    setWide(true);
    const { unmount } = renderShell(owner);

    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Campaigns' })).toHaveTextContent('');
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveTextContent('');
    expect(screen.getByRole('button', { name: 'Expand navigation' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    unmount();
    renderShell(owner);
    expect(screen.getByRole('button', { name: 'Expand navigation' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand navigation' }));
    expect(
      within(screen.getByRole('navigation', { name: 'Main' })).getByText('Campaigns'),
    ).toBeInTheDocument();
    window.localStorage.removeItem('adnest-nav-collapsed');
  });

  it('sends the brand link into the app, not to the landing page', () => {
    setWide(true);
    renderShell(owner);

    for (const link of screen.getAllByRole('link', { name: 'AdNest' })) {
      expect(link).toHaveAttribute('href', '/home');
    }
  });
});
