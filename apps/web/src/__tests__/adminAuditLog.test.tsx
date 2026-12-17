import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalRequest, AuditLogEntry, ShopifyStoreLogEntry } from '@adnest/shared';
import { AuditLogPage } from '@/pages/admin/AuditLogPage';
import type * as ApiModule from '@/lib/api';

const listAuditLog = vi.hoisted(() => vi.fn());
const listUsers = vi.hoisted(() => vi.fn());
const listShopifyStores = vi.hoisted(() => vi.fn());
const listAutomaticChanges = vi.hoisted(() => vi.fn());
const listOrganizations = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      admin: {
        ...actual.api.admin,
        listAuditLog,
        listUsers,
        listShopifyStores,
        listAutomaticChanges,
        listOrganizations,
      },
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

function renderPage(path = '/admin/audit-log') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/admin/audit-log', element: <AuditLogPage /> }], {
    initialEntries: [path],
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

// An automatic change: AdNest's rules proposed it, and Autopilot applied it.
const AUTOMATIC = {
  id: '66666666-6666-4666-8666-666666666666',
  organization_id: STORE.organization_id,
  campaign_id: '77777777-7777-4777-8777-777777777777',
  campaign_name: 'Brand search',
  kind: 'campaign.set_status',
  previous: { status: 'enabled' },
  proposed: { status: 'paused' },
  status: 'approved',
  source: 'rule',
  requested_by: null,
  decided_mode: 'autopilot',
  created_at: '2026-11-29T10:00:00.000Z',
} as unknown as ApprovalRequest;

beforeEach(() => {
  listAutomaticChanges.mockReset().mockResolvedValue({ data: [AUTOMATIC], total: 1 });
  listOrganizations.mockReset().mockResolvedValue({
    data: [{ id: STORE.organization_id, name: 'Test shop', created_at: STORE.first_connected_at }],
    total: 1,
  });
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
  it('opens on what customers did, and splits off admins, automatic work and stores', async () => {
    renderPage();

    expect(screen.getByRole('heading', { level: 1, name: 'Audits' })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Logged events' })).toBeInTheDocument();
    const views = screen.getByRole('navigation', { name: 'Audit views' });
    expect(within(views).getByRole('link', { name: 'Customers' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(listAuditLog).toHaveBeenCalledWith({ limit: 25, offset: 0, by: 'customers' });
    expect(within(views).getByRole('link', { name: 'Admins' })).toHaveAttribute(
      'href',
      '/admin/audit-log?view=admins',
    );
  });

  it("shows admins' entries on their own", async () => {
    renderPage('/admin/audit-log?view=admins');
    expect(await screen.findByRole('table', { name: 'Logged events' })).toBeInTheDocument();
    expect(listAuditLog).toHaveBeenCalledWith({ limit: 25, offset: 0, by: 'admins' });
  });

  it('shows what Autopilot and AdNest did without a person, with who proposed it and the outcome', async () => {
    renderPage('/admin/audit-log?view=automatic');

    const table = await screen.findByRole('table', { name: 'Automatic changes' });
    const row = within(table).getByText('Brand search').closest('tr')!;
    expect(within(row).getByText("AdNest's rules")).toBeInTheDocument();
    expect(within(row).getByText('Applied by Autopilot')).toBeInTheDocument();
    expect(await within(row).findByText('Test shop')).toBeInTheDocument();
    expect(listAuditLog).not.toHaveBeenCalled();
  });

  it('keeps the Shopify stores table under the Customers tab', async () => {
    renderPage('/admin/audit-log?view=stores');

    const tabs = screen.getByRole('navigation', { name: 'Audit views' });
    expect(within(tabs).queryByRole('link', { name: 'Shopify stores' })).not.toBeInTheDocument();
    expect(within(tabs).getByRole('link', { name: 'Customers' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const customerViews = screen.getByRole('navigation', { name: 'Customer audits' });
    expect(within(customerViews).getByRole('link', { name: 'Shopify stores' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    const table = await screen.findByRole('table', { name: 'Shopify stores' });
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
    // The day is a heading above its rows; each row shows only the time.
    expect(headers).toEqual(['Time', 'Action', 'By', 'Details']);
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
