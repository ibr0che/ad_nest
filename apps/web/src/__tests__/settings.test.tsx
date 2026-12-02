import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '@adnest/shared';
import { AuthContext, CurrentUserContext, type AuthContextValue } from '@/auth/AuthContext';
import { ProfilePictureCard } from '@/components/AccountCards';
import { Avatar } from '@/components/Avatar';
import { ThemeProvider } from '@/components/theme-provider';
import type * as ApiModule from '@/lib/api';
import type * as AvatarModule from '@/lib/avatar';
import {
  OldConnectionsRedirect,
  OldSettingsRedirect,
  SettingsLayout,
} from '@/pages/settings/SettingsLayout';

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

const ORG = { id: '11111111-1111-4111-8111-111111111111', name: 'Org A', created_at: '' };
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
        children: [{ path: '*', element: page }],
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
      '/home',
      '/settings/profile',
      '/settings/appearance',
      '/settings/security',
      '/settings/organization',
      '/settings/connections',
      '/settings/business',
      '/settings/plan',
      '/settings/autopilot',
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
    ).toEqual(['Back to the appBack', 'Profile', 'Appearance', 'Security']);
  });

  it('sends the old Settings addresses to the right section, keeping an upgrade or Stripe return', async () => {
    renderAt('/app/settings?upgrade=growth&return=%2Fapp%2Fapprovals#plan', owner);
    expect(
      await screen.findByText('at /settings/plan?upgrade=growth&return=%2Fapp%2Fapprovals'),
    ).toBeInTheDocument();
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

  it('sends a returning Stripe customer to Plan & billing, and anything else to the profile', async () => {
    const first = renderAt('/app/settings?billing=success', owner);
    expect(await screen.findByText('at /settings/plan?billing=success')).toBeInTheDocument();
    first.unmount();

    renderAt('/admin/settings', admin);
    expect(await screen.findByText('at /settings/profile')).toBeInTheDocument();
  });
});

describe('the profile picture', () => {
  const renderCard = (as: MeResponse = owner) =>
    renderAt('/settings/profile', as, <ProfilePictureCard />);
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
