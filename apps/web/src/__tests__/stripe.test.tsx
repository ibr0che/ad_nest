import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection, MeResponse, StripeRevenueResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { StripeRevenueCard } from '@/components/StripeRevenueCard';
import { ApiError } from '@/lib/api';
import type * as ApiModule from '@/lib/api';
import { formatMinor } from '@/lib/money';
import { ConnectionsPage } from '@/pages/customer/ConnectionsPage';
import { OverviewPerformance } from '@/pages/customer/OverviewViews';

/** Only what these tests need: every other card on the pages shows its error state. */
const org = vi.hoisted(() => ({
  listConnections: vi.fn(),
  finishConnection: vi.fn(),
  startStripe: vi.fn(),
  syncStripe: vi.fn(),
  disconnectStripe: vi.fn(),
  stripeRevenue: vi.fn(),
  listCampaigns: vi.fn(),
  listApprovals: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org } };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const owner: MeResponse = {
  user: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    organization_id: ORG_ID,
    email: 'me@example.com',
    full_name: 'Me Myself',
    role: 'customer',
    org_role: 'owner',
    disabled_at: null,
    avatar_path: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  organization: {
    id: ORG_ID,
    name: 'Org A',
    created_at: '2026-01-01T00:00:00.000Z',
    business_setup_completed_at: null,
  },
};
const member: MeResponse = { ...owner, user: { ...owner.user, org_role: 'member' } };

const account = (overrides: Partial<Connection> = {}): Connection => ({
  id: '66666666-6666-4666-8666-666666666666',
  organization_id: ORG_ID,
  provider: 'stripe',
  status: 'connected',
  external_account_id: 'acct_1AdNest',
  account_name: null,
  pending_account_ids: [],
  account_options: [],
  login_account_id: null,
  connected_by: owner.user.id,
  last_synced_at: null,
  connected_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
});
const connections = (data: Connection[], connectable: string[] = ['stripe']) =>
  org.listConnections.mockResolvedValue({ data, total: data.length, connectable, latest_runs: [] });

function show(ui: React.ReactNode, as: MeResponse = owner, path = '/settings/connections') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <CurrentUserContext.Provider value={as}>{ui}</CurrentUserContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const button = (name: string) => screen.findByRole('button', { name });

beforeEach(() => {
  vi.resetAllMocks();
  connections([account()]);
});
afterEach(() => vi.unstubAllGlobals());

// shortcut: skipped while the Stripe card is hidden on Connections; un-skip with the card.
describe.skip('the Stripe card on Connections', () => {
  it('sends an owner to Stripe, and a member nowhere', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    connections([]);
    org.startStripe.mockResolvedValue({ url: 'https://marketplace.stripe.com/oauth/v2/authorize' });
    const first = show(<ConnectionsPage />);
    expect(await screen.findByText(/You will be sent to Stripe/)).toBeInTheDocument();
    fireEvent.click(await button('Connect Stripe'));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://marketplace.stripe.com/oauth/v2/authorize'),
    );
    first.unmount();

    show(<ConnectionsPage />, member);
    expect(await button('Connect Stripe')).toBeDisabled();
  });

  it('is left out while the server cannot connect Stripe', async () => {
    connections([], ['google_ads']);
    show(<ConnectionsPage />);
    expect(await screen.findByText('Google Ads')).toBeInTheDocument();
    expect(screen.queryByText('Stripe')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect Stripe' })).not.toBeInTheDocument();
  });

  it('shows that it is syncing, then how much was copied', async () => {
    let finish!: (result: { count: number }) => void;
    org.syncStripe.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    show(<ConnectionsPage />);
    expect(await screen.findByText(/acct_1AdNest/)).toBeInTheDocument();
    expect(screen.getByText('Payments have not been synced yet.')).toBeInTheDocument();
    fireEvent.click(await button('Sync Stripe data'));
    expect(await button('Syncing…')).toBeDisabled();
    finish({ count: 12 });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('12 transactions synced from Stripe'),
    );
    expect(await button('Sync Stripe data')).toBeEnabled();
    expect(org.syncStripe).toHaveBeenCalledTimes(1);
  });

  it('says when there was nothing to copy', async () => {
    org.syncStripe.mockResolvedValue({ count: 0 });
    show(<ConnectionsPage />);
    fireEvent.click(await button('Sync Stripe data'));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Stripe synced. There are no payments to copy yet.',
      ),
    );
  });

  it.each([
    [403, 'forbidden', 'Stripe has not given AdNest the permission it needs to read this.'],
    [429, 'rate_limited', 'Stripe is limiting requests right now. Try again in a few minutes.'],
  ])('shows the API’s reason when a sync answers %i', async (status, code, message) => {
    org.syncStripe.mockRejectedValue(new ApiError(status, code, message));
    show(<ConnectionsPage />);
    fireEvent.click(await button('Sync Stripe data'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers to connect again once a sync found the access gone', async () => {
    const message = 'Stripe access has expired or was removed.';
    org.syncStripe.mockImplementation(async () => {
      connections([account({ status: 'error' })]);
      throw new ApiError(409, 'conflict', message);
    });
    show(<ConnectionsPage />);
    fireEvent.click(await button('Sync Stripe data'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(await button('Connect Stripe again')).toBeEnabled();
    expect(screen.getByText(/AdNest can no longer read this Stripe account/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync Stripe data' })).not.toBeInTheDocument();
  });

  it.each(['connected', 'error'] as const)('gives a member no buttons (%s)', async (status) => {
    connections([account({ status })]);
    show(<ConnectionsPage />, member);
    expect(await screen.findByText(/acct_1AdNest/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Sync Stripe|Disconnect|Connect Stripe/ }),
    ).not.toBeInTheDocument();
  });

  it('asks before disconnecting', async () => {
    org.disconnectStripe.mockResolvedValue(undefined);
    show(<ConnectionsPage />);
    fireEvent.click(await button('Disconnect'));
    const dialog = await screen.findByRole('alertdialog');
    expect(org.disconnectStripe).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect Stripe' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Stripe disconnected'));
    expect(org.disconnectStripe).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['connected', 'Stripe is connected. Sync it to bring in your payments.'],
    ['denied', 'Stripe was not connected because access was not approved.'],
    ['failed', 'Stripe could not be connected. Please try again.'],
  ])('reports the outcome "%s"', async (outcome, text) => {
    org.finishConnection.mockResolvedValue({ provider: 'stripe', outcome });
    show(<ConnectionsPage />, owner, '/settings/connections?finish=v1.ticket');
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(org.finishConnection).toHaveBeenCalledWith('v1.ticket');
  });
});

const usd = {
  currency: 'USD',
  transactions: 1234,
  customers: 2,
  gross_minor: 1_234_567,
  refunds_minor: 1_000,
  disputes_minor: 0,
  fees_minor: 2_345,
  net_minor: 1_231_222,
  average_order_minor: 4_999,
  subscription_minor: 50_000,
  revenue_per_ad_spend: 3.4,
  days: [
    { date: '2026-12-11', gross_minor: 0, net_minor: 0 },
    { date: '2026-12-12', gross_minor: 7_777, net_minor: 7_000 },
  ],
};
const revenue = (overrides: Partial<StripeRevenueResponse> = {}): StripeRevenueResponse => ({
  period: { from: '2026-11-13', to: '2026-12-12', days: 30 },
  last_synced_at: '2026-12-12T12:00:00.000Z',
  active_subscriptions: 7,
  currencies: [usd],
  ...overrides,
});
const figure = (label: string) => screen.getByText(label).nextElementSibling;

describe('the Stripe revenue card', () => {
  it('shows the figures, and only the days with activity', async () => {
    org.stripeRevenue.mockResolvedValue(revenue());
    show(<StripeRevenueCard />);
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(await screen.findByText('Gross revenue')).toBeInTheDocument();
    for (const [label, value] of [
      ['Gross revenue', '$12,345.67'],
      ['Refunds', '$10.00'],
      ['Stripe fees', '$23.45'],
      ['Net revenue', '$12,312.22'],
      ['Transactions', '1,234'],
      ['Average order value', '$49.99'],
      ['Subscription revenue', '$500.00'],
      ['Revenue per 1 spent on Google Ads', '3.4'],
    ] as const) {
      expect(figure(label)).toHaveTextContent(value);
    }
    expect(screen.queryByText('Disputes')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Paid in/)).not.toBeInTheDocument();
    expect(screen.getByText(/Active subscriptions/)).toHaveTextContent('7');
    const table = screen.getByRole('table', { name: 'Revenue by day in USD', hidden: true });
    const rows = within(table).getAllByRole('row', { hidden: true });
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent('Dec 12, 2026');
    expect(rows[1]).toHaveTextContent('$77.77');
  });

  it('keeps two currencies apart, and leaves out what is not known', async () => {
    const jpy = {
      ...usd,
      currency: 'JPY',
      gross_minor: 5_000,
      disputes_minor: 300,
      average_order_minor: null,
      revenue_per_ad_spend: null,
    };
    org.stripeRevenue.mockResolvedValue(revenue({ currencies: [jpy, usd] }));
    show(<StripeRevenueCard />);
    const section = (await screen.findByText('Paid in JPY')).closest('section')!;
    expect(within(section).getByText('¥5,000')).toBeInTheDocument();
    expect(within(section).getByText('¥300')).toBeInTheDocument();
    expect(within(section).getByText('None')).toBeInTheDocument();
    expect(within(section).queryByText(/spent on Google Ads/)).not.toBeInTheDocument();
    expect(screen.getByText('Paid in USD')).toBeInTheDocument();
  });

  it.each([
    ['USD', /12[.]34/],
    ['JPY', /1,234(?![.\d])/],
    ['KWD', /1[.]234/],
    ['ISK', /\b12\b/],
  ])('writes 1234 smallest units of %s with its own decimals', (currency, text) => {
    expect(formatMinor(1234, currency)).toMatch(text);
  });

  it.each([
    ['2026-12-12T12:00:00.000Z', 'Your Stripe account had no payments in the last 30 days.'],
    [null, /An owner can bring them in with Sync Stripe data/],
  ])('says why there is nothing to show (last sync %s)', async (last_synced_at, text) => {
    org.stripeRevenue.mockResolvedValue(revenue({ currencies: [], last_synced_at }));
    show(<StripeRevenueCard />);
    expect(await screen.findByText('No payments to show')).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('shows why it could not load, and tries again', async () => {
    org.stripeRevenue.mockRejectedValueOnce(new ApiError(500, 'internal_error', 'Out of order'));
    show(<StripeRevenueCard />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Out of order');
    org.stripeRevenue.mockResolvedValue(revenue());
    fireEvent.click(await button('Try again'));
    expect(await screen.findByText('Gross revenue')).toBeInTheDocument();
  });

  it.each([
    ['is on Overview → Performance once Stripe is connected', [account()], true],
    ['is not there without Stripe', [], false],
  ])('%s', async (_what, data, shown) => {
    connections(data);
    org.listCampaigns.mockResolvedValue({ data: [], total: 0 });
    org.listApprovals.mockResolvedValue({ data: [], total: 0 });
    org.stripeRevenue.mockResolvedValue(revenue());
    show(<OverviewPerformance />);
    expect(await screen.findByText('Spend by campaign')).toBeInTheDocument();
    // The spend shows first; the Stripe card follows once the connections are known.
    if (shown) expect(await screen.findByText('Stripe revenue, last 30 days')).toBeInTheDocument();
    else expect(await screen.findByText(/No campaigns yet/)).toBeInTheDocument();
    expect(screen.queryAllByText('Stripe revenue, last 30 days')).toHaveLength(shown ? 1 : 0);
    expect(org.stripeRevenue).toHaveBeenCalledTimes(shown ? 1 : 0);
  });
});
