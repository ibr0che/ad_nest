import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditLogEntry } from '@adnest/shared';
import { AuditLogPage } from '@/pages/admin/AuditLogPage';
import type * as ApiModule from '@/lib/api';

const listAuditLog = vi.hoisted(() => vi.fn());
const listUsers = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: { ...actual.api, admin: { ...actual.api.admin, listAuditLog, listUsers } },
  };
});

const ADMIN = '11111111-1111-4111-8111-111111111111';
const CUSTOMER = '22222222-2222-4222-8222-222222222222';

const ENTRY: AuditLogEntry = {
  id: '33333333-3333-4333-8333-333333333333',
  organization_id: null,
  actor_id: ADMIN,
  action: 'user.role_changed',
  target_type: 'user',
  target_id: CUSTOMER,
  metadata: { from: 'customer', to: 'admin' },
  created_at: '2026-11-29T10:00:00.000Z',
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AuditLogPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  listAuditLog.mockReset().mockResolvedValue({ data: [ENTRY], total: 1 });
  listUsers.mockReset().mockResolvedValue({
    data: [
      { id: ADMIN, email: 'admin@example.com' },
      { id: CUSTOMER, email: 'shop@example.com' },
    ],
    total: 2,
  });
});

describe('the admin audit log', () => {
  it('shows when, what and who in each row, and keeps the target and details out of the table', async () => {
    renderPage();

    expect(await screen.findByText('user.role_changed')).toBeInTheDocument();
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers).toEqual(['When', 'Action', 'By', 'Details']);
    expect(await screen.findByText('admin@example.com')).toBeInTheDocument();
    expect(screen.queryByText('shop@example.com')).not.toBeInTheDocument();
    expect(screen.queryByText(/from:/)).not.toBeInTheDocument();
  });

  it('opens the target and details from the info button on the row', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Entry details' }));
    const popup = await screen.findByRole('dialog', { name: 'Entry details' });
    expect(await within(popup).findByText('shop@example.com')).toBeInTheDocument();
    expect(within(popup).getByText('from:')).toBeInTheDocument();
    expect(within(popup).getByText(/admin$/)).toBeInTheDocument();
  });
});
