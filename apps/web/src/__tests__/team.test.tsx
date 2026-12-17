import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditLogEntry, MeResponse, Profile } from '@adnest/shared';
import { MemoryRouter } from 'react-router';
import { CurrentUserContext } from '@/auth/AuthContext';
import { TeamCard } from '@/components/TeamCard';
import { ApiError, createApiClient } from '@/lib/api';
import type * as ApiModule from '@/lib/api';
import { ActivityPage } from '@/pages/customer/ActivityPage';

const org = vi.hoisted(() => ({
  listMembers: vi.fn(),
  inviteMember: vi.fn(),
  updateMember: vi.fn(),
  listActivity: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org } };
});

const ORG_ID = '11111111-1111-4111-8111-111111111111';

function member(
  id: string,
  email: string,
  fullName: string | null = null,
  orgRole: Profile['org_role'] = 'member',
): Profile {
  return {
    id,
    organization_id: ORG_ID,
    email,
    full_name: fullName,
    role: 'customer',
    org_role: orgRole,
    disabled_at: null,
    avatar_path: null,
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

const ME = member('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'me@example.com', 'Me Myself', 'owner');
const COLLEAGUE = member('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'colleague@example.com');
const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const current: MeResponse = {
  user: ME,
  organization: {
    id: ORG_ID,
    name: 'Org A',
    created_at: '2026-01-01T00:00:00.000Z',
    business_setup_completed_at: null,
  },
};

function renderWithUser(ui: React.ReactNode, as: MeResponse = current) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CurrentUserContext.Provider value={as}>
        <MemoryRouter>{ui}</MemoryRouter>
      </CurrentUserContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  org.listMembers.mockReset().mockResolvedValue({ data: [ME, COLLEAGUE], total: 2 });
  org.inviteMember.mockReset();
  org.updateMember.mockReset();
  org.listActivity.mockReset();
});

describe('TeamCard', () => {
  it('lists the team and marks the current user', async () => {
    renderWithUser(<TeamCard />);
    expect(await screen.findByText('colleague@example.com')).toBeInTheDocument();
    expect(screen.getByText('Me Myself')).toBeInTheDocument();
    expect(screen.getByText('(you)')).toBeInTheDocument();
  });

  it('sends an invitation with only an email, never an organization', async () => {
    org.inviteMember.mockResolvedValue(member('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'n@x.com'));
    renderWithUser(<TeamCard />);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

    await waitFor(() => expect(org.inviteMember).toHaveBeenCalledTimes(1));
    expect(org.inviteMember).toHaveBeenCalledWith({ email: 'new@example.com' });
  });

  it('shows the API error when the invitation is refused', async () => {
    org.inviteMember.mockRejectedValue(
      new ApiError(409, 'conflict', 'That email address already has an account'),
    );
    renderWithUser(<TeamCard />);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'taken@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

    expect(
      await screen.findByText('That email address already has an account'),
    ).toBeInTheDocument();
  });

  it('lets an owner make a colleague an owner, but offers no control for themselves', async () => {
    org.updateMember.mockResolvedValue({ ...COLLEAGUE, org_role: 'owner' });
    renderWithUser(<TeamCard />);

    const buttons = await screen.findAllByRole('button', { name: /Make owner/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);

    await waitFor(() =>
      expect(org.updateMember).toHaveBeenCalledWith(COLLEAGUE.id, { org_role: 'owner' }),
    );
  });

  it('shows a member no invite form and no role controls', async () => {
    const asMember: MeResponse = { ...current, user: { ...ME, org_role: 'member' } };
    renderWithUser(<TeamCard />, asMember);

    expect(await screen.findByText('colleague@example.com')).toBeInTheDocument();
    expect(screen.getByText(/Only an owner can invite people/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send invitation' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Make owner|Make member/ }),
    ).not.toBeInTheDocument();
  });

  it('shows an error state when the team cannot be loaded', async () => {
    org.listMembers.mockRejectedValue(new ApiError(500, 'internal_error', 'Server is down'));
    renderWithUser(<TeamCard />);
    expect(await screen.findByText('Server is down')).toBeInTheDocument();
  });
});

describe('ActivityPage', () => {
  const entry = (overrides: Partial<AuditLogEntry>): AuditLogEntry => ({
    id: '00000000-0000-4000-8000-000000000001',
    organization_id: ORG_ID,
    actor_id: ME.id,
    action: 'user.invited',
    target_type: 'user',
    target_id: COLLEAGUE.id,
    metadata: { email: COLLEAGUE.email },
    created_at: '2026-03-01T10:00:00.000Z',
    ...overrides,
  });

  it('shows the empty state when nothing has happened', async () => {
    org.listActivity.mockResolvedValue({ data: [], total: 0 });
    renderWithUser(<ActivityPage />);
    expect(await screen.findByText('No activity yet')).toBeInTheDocument();
  });

  it('describes entries in plain language and hides staff identities', async () => {
    org.listActivity.mockResolvedValue({
      data: [
        entry({}),
        entry({
          id: '00000000-0000-4000-8000-000000000002',
          actor_id: ADMIN_ID,
          actor_kind: 'admin',
          action: 'user.disabled',
          metadata: {},
        }),
      ],
      total: 2,
    });
    renderWithUser(<ActivityPage />);

    expect(await screen.findByText('Team member invited')).toBeInTheDocument();
    expect(screen.getByText('Access disabled')).toBeInTheDocument();
    expect(screen.getByText('Me Myself')).toBeInTheDocument();
    // Staff are shown as Admin, never by name or id.
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.queryByText(ADMIN_ID)).not.toBeInTheDocument();
  });

  it('puts entries under one heading per day', async () => {
    org.listActivity.mockResolvedValue({
      data: [
        entry({}),
        entry({ id: '00000000-0000-4000-8000-000000000002', action: 'user.disabled' }),
        entry({
          id: '00000000-0000-4000-8000-000000000003',
          created_at: '2026-02-20T10:00:00.000Z',
        }),
      ],
      total: 3,
    });
    renderWithUser(<ActivityPage />);

    expect(await screen.findByText('Access disabled')).toBeInTheDocument();
    const days = screen
      .getAllByRole('cell')
      .filter((cell) => cell.getAttribute('colspan') === '4')
      .map((cell) => cell.textContent);
    expect(days).toHaveLength(2);
  });

  it('shows an error state when activity cannot be loaded', async () => {
    org.listActivity.mockRejectedValue(new ApiError(403, 'forbidden', 'No access'));
    renderWithUser(<ActivityPage />);
    expect(await screen.findByText('No access')).toBeInTheDocument();
  });
});

describe('api client writes', () => {
  const clientWith = (fetchImpl: typeof fetch) =>
    createApiClient({
      baseUrl: 'http://api.test',
      getToken: async () => 'token',
      fetch: fetchImpl,
    });

  it('resolves a 204 No Content response', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    await expect(clientWith(fetchMock).admin.deleteOrganization(ORG_ID)).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(`http://api.test/api/v1/admin/organizations/${ORG_ID}`);
    expect(init?.method).toBe('DELETE');
  });

  it('surfaces the API error from a refused delete', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ error: { code: 'conflict', message: 'Still has users' } }), {
          status: 409,
        }),
    );
    await expect(clientWith(fetchMock).admin.deleteOrganization(ORG_ID)).rejects.toMatchObject({
      status: 409,
      code: 'conflict',
      message: 'Still has users',
    });
  });

  it('posts JSON when creating an organization with its owner', async () => {
    const created = {
      organization: {
        id: ORG_ID,
        name: 'Acme',
        created_at: '2026-01-01T00:00:00.000Z',
        business_setup_completed_at: null,
      },
      owner: { ...ME, organization_id: ORG_ID, org_role: 'owner' },
    };
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify(created), { status: 201 }),
    );
    const input = { name: 'Acme', owner: { email: 'owner@acme.test' } };
    await expect(clientWith(fetchMock).admin.createOrganization(input)).resolves.toEqual(created);
    const init = fetchMock.mock.calls[0]![1];
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify(input));
  });
});
