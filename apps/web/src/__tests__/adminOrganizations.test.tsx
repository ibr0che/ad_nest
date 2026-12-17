import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse, Organization, Profile } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { OrganizationPage } from '@/pages/admin/OrganizationPage';
import { OrganizationsPage } from '@/pages/admin/OrganizationsPage';
import type * as ApiModule from '@/lib/api';

const listOrganizations = vi.hoisted(() => vi.fn());
const listUsers = vi.hoisted(() => vi.fn());
const createOrganization = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      admin: { ...actual.api.admin, listOrganizations, listUsers, createOrganization },
    },
  };
});

const organization = (id: string, name: string): Organization => ({
  id,
  name,
  created_at: '2026-11-29T10:00:00.000Z',
  business_setup_completed_at: null,
});
const person = (overrides: Partial<Profile>): Profile => ({
  id: '00000000-0000-4000-8000-000000000000',
  organization_id: null,
  email: 'someone@example.com',
  full_name: null,
  role: 'customer',
  org_role: 'member',
  disabled_at: null,
  avatar_path: null,
  created_at: '2026-11-29T10:00:00.000Z',
  ...overrides,
});

const ACME = organization('11111111-1111-4111-8111-111111111111', 'Acme');
const EMPTY = organization('22222222-2222-4222-8222-222222222222', 'Leftover Ltd');
const ADMIN = person({
  id: '33333333-3333-4333-8333-333333333333',
  email: 'admin@adnest.test',
  role: 'admin',
});
const MEMBER = person({
  id: '44444444-4444-4444-8444-444444444444',
  organization_id: ACME.id,
  email: 'member@acme.test',
});
const OWNER = person({
  id: '55555555-5555-4555-8555-555555555555',
  organization_id: ACME.id,
  email: 'owner@acme.test',
  org_role: 'owner',
});

const me = { user: ADMIN, organization: null } as unknown as MeResponse;

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CurrentUserContext.Provider value={me}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/admin/organizations" element={<OrganizationsPage />} />
            <Route path="/admin/organizations/:id" element={<OrganizationPage />} />
          </Routes>
        </MemoryRouter>
      </CurrentUserContext.Provider>
    </QueryClientProvider>,
  );
}
const renderPage = () => renderAt('/admin/organizations');

beforeEach(() => {
  listOrganizations.mockReset().mockResolvedValue({ data: [ACME, EMPTY], total: 2 });
  listUsers.mockReset().mockResolvedValue({ data: [MEMBER, ADMIN, OWNER], total: 3 });
  createOrganization.mockReset();
});

describe('the admin Organizations page', () => {
  it('lists each organization with its owner and head count, and no admins', async () => {
    renderPage();

    const table = await screen.findByRole('table', { name: 'Organizations' });
    const acme = within(table).getByRole('link', { name: 'Acme' }).closest('tr')!;
    expect(await within(acme).findByText('owner@acme.test')).toBeInTheDocument();
    expect(within(acme).getByText('2')).toBeInTheDocument();
    const leftover = within(table).getByRole('link', { name: 'Leftover Ltd' }).closest('tr')!;
    expect(within(leftover).getByText('No owner')).toBeInTheDocument();

    expect(screen.queryByText('admin@adnest.test')).not.toBeInTheDocument();
    // The count is of the people listed: two customers, not the admin.
    expect(screen.getByText(/organizations ·/).textContent).toBe('2 organizations · 2 people');
  });

  it("opens an organization's page with its people, owners first", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('link', { name: 'Acme' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Acme' })).toBeInTheDocument();
    const people = await screen.findByRole('table', { name: 'People in Acme' });
    const rows = within(people).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getByText(/@acme\.test/).textContent)).toEqual([
      'owner@acme.test',
      'member@acme.test',
    ]);
    expect(screen.getByRole('button', { name: 'Invite someone' })).toBeInTheDocument();
    expect(screen.queryByText('No owner.')).not.toBeInTheDocument();
  });

  it('says when an organization has no owner, and when it does not exist', async () => {
    const { unmount } = renderAt(`/admin/organizations/${EMPTY.id}`);
    expect(await screen.findByText('No owner.')).toBeInTheDocument();
    unmount();

    renderAt('/admin/organizations/77777777-7777-4777-8777-777777777777');
    expect(await screen.findByText('Organization not found')).toBeInTheDocument();
  });

  it('creates an organization only together with its owner', async () => {
    createOrganization.mockResolvedValue({
      organization: organization('66666666-6666-4666-8666-666666666666', 'Newco'),
      owner: person({ email: 'boss@newco.test', org_role: 'owner' }),
    });
    renderPage();

    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Newco' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and invite owner' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(createOrganization).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Owner's email"), {
      target: { value: 'boss@newco.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create and invite owner' }));
    await waitFor(() =>
      expect(createOrganization).toHaveBeenCalledWith({
        name: 'Newco',
        owner: { email: 'boss@newco.test' },
      }),
    );
  });
});
