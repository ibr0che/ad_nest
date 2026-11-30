import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditLogEntry, ShopifyStoreLogEntry } from '@adnest/shared';
import { AuditLogPage } from '@/pages/admin/AuditLogPage';
import type * as ApiModule from '@/lib/api';

const listAuditLog = vi.hoisted(() => vi.fn());
const listUsers = vi.hoisted(() => vi.fn());
const listShopifyStores = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      admin: { ...actual.api.admin, listAuditLog, listUsers, listShopifyStores },
    },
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

const STORE: ShopifyStoreLogEntry = {
  id: '44444444-4444-4444-8444-444444444444',
  organization_id: '55555555-5555-4555-8555-555555555555',
  organization_name: 'Test shop',
  shop: 'test-shop.myshopify.com',
  first_connected_at: '2026-11-20T10:00:00.000Z',
  last_connected_at: '2026-11-28T10:00:00.000Z',
  times_connected: 2,
  last_connected_by: CUSTOMER,
  disconnected_at: '2026-11-29T10:00:00.000Z',
  status: 'disconnected',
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
  listShopifyStores.mockReset().mockResolvedValue({ data: [STORE], total: 1 });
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
  it('is called Audits, and its Stores connected card swaps in the Shopify stores table', async () => {
    renderPage();

    expect(screen.getByRole('heading', { level: 1, name: 'Audits' })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Logged events' })).toBeInTheDocument();
    const card = screen.getByRole('button', { name: /Stores connected/ });
    expect(await within(card).findByText('1')).toBeInTheDocument();

    fireEvent.click(card);
    const table = await screen.findByRole('table', { name: 'Shopify stores' });
    expect(screen.queryByRole('table', { name: 'Logged events' })).not.toBeInTheDocument();
    expect(card).toHaveAttribute('aria-pressed', 'true');
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).toEqual(['Last connected', 'Store', 'Organization', 'Details']);
    expect(within(table).getByText(STORE.shop)).toBeInTheDocument();
    expect(within(table).getByText('Test shop')).toBeInTheDocument();
    expect(within(table).queryByText('Disconnected')).not.toBeInTheDocument();

    fireEvent.click(within(table).getByRole('button', { name: 'Store details' }));
    const popup = await screen.findByRole('dialog', { name: 'Store details' });
    expect(within(popup).getAllByText('Disconnected')).toHaveLength(2); // the status, and the date's label
    expect(within(popup).getByText('shop@example.com')).toBeInTheDocument();
  });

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

    fireEvent.click(within(popup).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Entry details' })).not.toBeInTheDocument(),
    );
  });
});
