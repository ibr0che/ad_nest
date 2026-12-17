import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Session } from '@supabase/auth-js';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '@adnest/shared';
import { AuthContext, CurrentUserContext, type AuthContextValue } from '@/auth/AuthContext';
import { ProfilePicture } from '@/components/AccountCards';
import { Avatar } from '@/components/Avatar';
import { ThemeProvider } from '@/components/theme-provider';
import type * as ApiModule from '@/lib/api';
import type * as AvatarModule from '@/lib/avatar';
import {
  OldConnectionsRedirect,
  OldSettingsRedirect,
  SettingsLayout,
} from '@/pages/settings/SettingsLayout';
import { SettingsHome } from '@/pages/settings/SettingsPages';

const calls = vi.hoisted(() => ({
  setAvatar: vi.fn(),
  removeAvatar: vi.fn(),
  listApprovals: vi.fn(),
  shrinkPicture: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      setAvatar: calls.setAvatar,
      removeAvatar: calls.removeAvatar,
      org: { ...actual.api.org, listApprovals: calls.listApprovals },
    },
  };
});

// The browser's canvas is not available here; the shrinking itself is the browser's work.
vi.mock('@/lib/avatar', async (importOriginal) => {
  const actual = await importOriginal<typeof AvatarModule>();
  return { ...actual, shrinkPicture: calls.shrinkPicture };
});

const ORG = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Org A',
  created_at: '',
  business_setup_completed_at: null,
};
const person = (overrides: Partial<MeResponse['user']> = {}): MeResponse['user'] => ({
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  organization_id: ORG.id,
  email: 'me@example.com',
  full_name: 'Me Myself',
  role: 'customer',
  org_role: 'owner',
  disabled_at: null,
  avatar_path: null,
  created_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});
const owner: MeResponse = { user: person(), organization: ORG };
const member: MeResponse = { user: person({ org_role: 'member' }), organization: ORG };
const admin: MeResponse = {
  user: person({ role: 'admin', organization_id: null, org_role: 'member' }),
  organization: null,
};

const auth: AuthContextValue = {
  status: 'signedIn',
  session: { user: { id: owner.user.id } } as Session,
  signOut: async () => {},
};

function Where() {
  const { pathname, search } = useLocation();
  return <p>at {pathname + search}</p>;
}

function renderAt(path: string, as: MeResponse, page = <Where />) {
  const router = createMemoryRouter(
    [
      {
        path: '/settings',
        element: <SettingsLayout />,
        children: [
          { index: true, element: page },
          { path: '*', element: page },
        ],
      },
      { path: '/app/settings', element: <OldSettingsRedirect /> },
      { path: '/app/connections', element: <OldConnectionsRedirect /> },
      { path: '/admin/settings', element: <OldSettingsRedirect /> },
    ],
    { initialEntries: [path] },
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
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  for (const call of Object.values(calls)) call.mockReset();
  calls.listApprovals.mockResolvedValue({ data: [], total: 0 });
});

describe('the Settings page', () => {
  it('has its own navigation with every section for someone in an organization', () => {
    renderAt('/settings/profile', owner);

    const nav = screen.getByRole('navigation', { name: 'Settings' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/settings/connections',
      '/settings/business',
      '/settings/autopilot',
      '/settings/organization',
      '/settings/profile',
      '/settings/security',
      '/settings/appearance',
    ]);
    expect(within(nav).getByRole('link', { name: 'Profile' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      within(screen.getByRole('banner')).getByRole('link', { name: 'AdNest' }),
    ).toBeInTheDocument();
  });

  it('shows an admin only their own account sections', () => {
    renderAt('/settings/profile', admin);

    const nav = screen.getByRole('navigation', { name: 'Settings' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Profile', 'Security', 'Appearance']);
    // An admin goes back to the admin area, not the customers' app.
    expect(screen.getByRole('link', { name: 'Back to admin' })).toHaveAttribute('href', '/admin');
  });

  it('always shows the way to all settings and back to the app inside a section', () => {
    renderAt('/settings/security', owner);
    expect(screen.getByRole('link', { name: 'All settings' })).toHaveAttribute('href', '/settings');
    expect(screen.getByRole('link', { name: 'Back to Overview' })).toHaveAttribute('href', '/app');
    // From `md` up only: phones use "All settings" instead of a sideways strip of tabs.
    expect(screen.getByRole('navigation', { name: 'Settings' }).parentElement).toHaveClass(
      'hidden',
      'md:block',
    );
  });
});

describe('the Settings home', () => {
  it('lists the sections in two groups, each with what it is for, and no side list', async () => {
    renderAt('/settings', owner, <SettingsHome />);
    const business = await screen.findByRole('region', { name: 'Business and advertising' });
    expect(
      within(business)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/settings/connections',
      '/settings/business',
      '/settings/autopilot',
      '/settings/organization',
    ]);
    expect(within(business).getByRole('link', { name: /AdNest Control/ })).toHaveTextContent(
      'Set spending limits and approval rules',
    );
    const account = screen.getByRole('region', { name: 'Your account' });
    expect(within(account).getAllByRole('link')).toHaveLength(3);
    expect(screen.queryByRole('navigation', { name: 'Settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'All settings' })).not.toBeInTheDocument();
  });

  it('gives a member cues for what they can do there', async () => {
    renderAt('/settings', member, <SettingsHome />);
    expect(await screen.findByRole('link', { name: /Organization & team/ })).toHaveTextContent(
      'Your organization and teammates',
    );
  });

  it('shows an admin only their own account', async () => {
    renderAt('/settings', admin, <SettingsHome />);
    expect(await screen.findByRole('region', { name: 'Your account' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Business and advertising' })).toBeNull();
  });

  const search = (text: string) =>
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a setting' }), {
      target: { value: text },
    });
  const results = () =>
    within(screen.getByRole('region', { name: 'Search results' }))
      .queryAllByRole('link')
      .map((link) => link.getAttribute('href'));

  it.each([
    ['password', ['/settings/security#password', '/settings/security']],
    ['Google Ads', ['/settings/connections']],
    ['reconnect', ['/settings/connections']],
    ['invite', ['/settings/organization#invite', '/settings/organization']],
    [
      'budget',
      [
        '/settings/business#monthly-ad-budget',
        '/settings/autopilot#spending-limits',
        '/settings/business',
      ],
    ],
  ])('finds "%s" for an owner', async (text, found) => {
    renderAt('/settings', owner, <SettingsHome />);
    search(text);
    expect(results()).toEqual(found);
  });

  it('tells the two budgets apart', () => {
    renderAt('/settings', owner, <SettingsHome />);
    search('budget');
    const region = screen.getByRole('region', { name: 'Search results' });
    expect(within(region).getByRole('link', { name: /Monthly ad budget/ })).toHaveTextContent(
      'In Business',
    );
    expect(within(region).getByRole('link', { name: /Spending limits/ })).toHaveTextContent(
      'In AdNest Control',
    );
  });

  it('offers a member no invite, and an admin no organization result', () => {
    const first = renderAt('/settings', member, <SettingsHome />);
    search('invite');
    expect(results()).toEqual(['/settings/organization']);
    first.unmount();

    renderAt('/settings', admin, <SettingsHome />);
    search('invite');
    expect(results()).toEqual([]);
    search('password');
    expect(results()).toEqual(['/settings/security#password', '/settings/security']);
  });

  it('says when nothing matches, and clears the search', () => {
    renderAt('/settings', owner, <SettingsHome />);
    search('zzz');
    expect(screen.getByText('No setting matches “zzz”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('searchbox', { name: 'Find a setting' })).toHaveValue('');
    expect(screen.getByRole('region', { name: 'Your account' })).toBeInTheDocument();
  });

  it('sends the old Settings addresses, even an old upgrade link, to the profile', async () => {
    renderAt('/app/settings?upgrade=growth&return=%2Fapp%2Fapprovals#plan', owner);
    expect(await screen.findByText('at /settings/profile')).toBeInTheDocument();
  });

  it('sends the old Connections address to its Settings section, keeping what came back', async () => {
    const first = renderAt('/app/connections?google_ads=connected', owner);
    expect(
      await screen.findByText('at /settings/connections?google_ads=connected'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: 'Settings' })).getByRole('link', {
        name: 'Connections',
      }),
    ).toHaveAttribute('aria-current', 'page');
    first.unmount();

    renderAt('/app/connections?shop=my-store.myshopify.com&hmac=abc', owner);
    expect(
      await screen.findByText('at /settings/connections?shop=my-store.myshopify.com&hmac=abc'),
    ).toBeInTheDocument();
  });

  it('sends any other old Settings address to the profile', async () => {
    renderAt('/admin/settings', admin);
    expect(await screen.findByText('at /settings/profile')).toBeInTheDocument();
  });
});

describe('the profile picture', () => {
  const renderCard = (as: MeResponse = owner) =>
    renderAt('/settings/profile', as, <ProfilePicture />);
  const pick = (file: File) =>
    fireEvent.change(screen.getByLabelText('Profile picture file'), { target: { files: [file] } });

  it('shrinks the chosen picture and uploads it', async () => {
    const shrunk = new Blob(['x'], { type: 'image/webp' });
    calls.shrinkPicture.mockResolvedValue(shrunk);
    calls.setAvatar.mockResolvedValue({ ...owner.user, avatar_path: 'a/b.webp' });
    renderCard();

    const file = new File(['photo'], 'me.jpg', { type: 'image/jpeg' });
    pick(file);

    await waitFor(() => expect(calls.setAvatar).toHaveBeenCalledWith(shrunk));
    expect(calls.shrinkPicture).toHaveBeenCalledWith(file);
  });

  it('says plainly when the picture cannot be used, and uploads nothing', async () => {
    const { AvatarPictureError } = await vi.importActual<typeof AvatarModule>('@/lib/avatar');
    calls.shrinkPicture.mockRejectedValue(
      new AvatarPictureError('Choose a picture file (PNG, JPEG or WebP).'),
    );
    renderCard();

    pick(new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' }));

    expect(await screen.findByText('Choose a picture file (PNG, JPEG or WebP).')).toBeVisible();
    expect(calls.setAvatar).not.toHaveBeenCalled();
  });

  it('offers to remove a picture only when there is one', async () => {
    calls.removeAvatar.mockResolvedValue({ ...owner.user, avatar_path: null });
    const first = renderCard();
    expect(screen.getByRole('button', { name: 'Upload picture' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    first.unmount();

    renderCard({ ...owner, user: person({ avatar_path: 'a/b.webp' }) });
    expect(screen.getByRole('button', { name: 'Change picture' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(calls.removeAvatar).toHaveBeenCalledTimes(1));
  });
});

describe('an avatar', () => {
  it('shows the picture from storage, or the first letter when there is none', () => {
    const { container, rerender } = render(<Avatar name="Mia" path="u/p.webp" />);
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(
      /\/storage\/v1\/object\/public\/avatars\/u\/p\.webp$/,
    );

    rerender(<Avatar name="Mia" path={null} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container).toHaveTextContent('M');
  });
});
