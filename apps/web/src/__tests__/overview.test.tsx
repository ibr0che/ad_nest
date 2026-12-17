import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { Session } from '@supabase/auth-js';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BusinessOutcome,
  Campaign,
  CampaignPerformance,
  Connection,
  MeResponse,
  Pulse,
} from '@adnest/shared';
import { AuthContext, CurrentUserContext, type AuthContextValue } from '@/auth/AuthContext';
import { ThemeProvider } from '@/components/theme-provider';
import { CustomerLayout } from '@/layouts/CustomerLayout';
import type * as ApiModule from '@/lib/api';
import { OverviewPage, OverviewSummary } from '@/pages/customer/OverviewPage';

const org = vi.hoisted(() => ({
  getSuggestionStatus: vi.fn(),
  listApprovals: vi.fn(),
  listCampaigns: vi.fn(),
  listConnections: vi.fn(),
  getPerformance: vi.fn(),
  getBusinessOutcome: vi.fn(),
  getPulse: vi.fn(),
  getMarketResearch: vi.fn(),
  getCompetitiveMap: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, ...org } } };
});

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
    business_setup_completed_at: '2026-01-01T00:00:00.000Z',
    created_at: '2026-01-01T00:00:00.000Z',
  },
};
const auth: AuthContextValue = {
  status: 'signedIn',
  session: { user: { id: owner.user.id } } as Session,
  signOut: async () => {},
};

const campaign = (overrides: Partial<Campaign> = {}): Campaign => ({
  id: '44444444-4444-4444-8444-444444444444',
  organization_id: ORG_ID,
  source: 'google_ads',
  external_id: '1',
  name: 'Brand search',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 612_400_000,
  clicks_month: 1840,
  conversions_month: 0,
  synced_at: '2026-06-02T00:00:00.000Z',
  created_at: '2026-06-01T00:00:00.000Z',
  ...overrides,
});
const googleAds: Connection = {
  id: '88888888-8888-4888-8888-888888888888',
  organization_id: ORG_ID,
  provider: 'google_ads',
  status: 'connected',
  external_account_id: '1234567890',
  account_name: 'My account',
  pending_account_ids: [],
  connected_by: owner.user.id,
  account_options: [],
  login_account_id: null,
  last_synced_at: null,
  connected_at: '2026-07-01T00:00:00.000Z',
  updated_at: '2026-07-01T00:00:00.000Z',
};
const pulse: Pulse = {
  generated_at: '2026-12-15T10:00:00.000Z',
  has_google_ads: true,
  includes_samples: false,
  currency: 'USD',
  doing: {
    verdict: 'steady',
    headline: 'Your ads ran all week.',
    this_week: null,
    last_week: null,
  },
  changed: [],
  worked: [],
  attention: [
    {
      kind: 'sync_failed',
      severity: 'warning',
      title: 'A minor thing',
      detail: null,
      review: 'connections',
    },
    {
      kind: 'google_account_stopped',
      severity: 'urgent',
      title: 'Brand search stopped serving',
      detail: null,
      review: 'connections',
    },
  ],
  recommending: [],
  tracking: { status: 'not_working', detail: 'No conversion tracking.' },
  campaigns: { running: 1, paused: 0, not_serving: 0 },
  approvals_waiting: 0,
  recent_actions: [],
};
// No results measured: the account runs for visibility, without conversion tracking.
const noResults: BusinessOutcome = {
  model: 'general',
  model_guessed: true,
  period: { from: '2026-11-16', to: '2026-12-15', days: 30 },
  includes_samples: false,
  stages: [],
  primary_result: null,
  primary_value: null,
  missing: [{ label: 'Sales or leads', how: 'Set up conversion tracking in Google Ads.' }],
};

const page = <T,>(data: T[], total = data.length) => ({ data, total });

function show(path: string, children = VIEW_STUBS) {
  const router = createMemoryRouter(
    [
      {
        path: '/app',
        element: <CustomerLayout />,
        children: [
          { element: <OverviewPage />, children },
          { path: 'campaigns', element: <p>campaigns page</p> },
          { path: 'activity', element: <p>activity page</p> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={auth}>
          <CurrentUserContext.Provider value={owner}>
            <RouterProvider router={router} />
          </CurrentUserContext.Provider>
        </AuthContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return router;
}
const VIEW_STUBS = [
  { index: true, element: <p>summary view</p> },
  { path: 'performance', element: <p>performance view</p> },
  { path: 'insights', element: <p>insights view</p> },
];

const current = (nav: string, name: string) =>
  within(screen.getByRole('navigation', { name: nav })).getByRole('link', { name });

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  for (const call of Object.values(org)) call.mockReset();
  org.getSuggestionStatus.mockResolvedValue({ enabled: false });
  org.listApprovals.mockResolvedValue(page([]));
  org.listCampaigns.mockResolvedValue(page([campaign()]));
  org.listConnections.mockResolvedValue({ ...page([googleAds]), connectable: [], latest_runs: [] });
  // The daily figures never arrive: the tiles must not wait for them.
  org.getPerformance.mockReturnValue(new Promise(() => {}));
  org.getBusinessOutcome.mockResolvedValue(noResults);
  org.getPulse.mockResolvedValue(pulse);
});
afterEach(() => vi.unstubAllGlobals());

describe('the Overview views', () => {
  it('opens a view from its own address, with both navigations showing it', () => {
    show('/app/insights');
    expect(screen.getByText('insights view')).toBeInTheDocument();
    expect(current('Main', 'Overview')).toHaveAttribute('aria-current', 'page');
    expect(current('Main', 'Campaigns')).not.toHaveAttribute('aria-current');
    expect(current('Overview views', 'Insights')).toHaveAttribute('aria-current', 'page');
    expect(current('Overview views', 'Summary')).not.toHaveAttribute('aria-current');
  });

  it('moves between views as ordinary links, and Back returns to Summary', async () => {
    const router = show('/app');
    expect(current('Overview views', 'Summary')).toHaveAttribute('href', '/app');
    fireEvent.click(current('Overview views', 'Performance'));
    expect(await screen.findByText('performance view')).toBeInTheDocument();
    expect(current('Overview views', 'Performance')).toHaveAttribute('aria-current', 'page');

    await act(() => router.navigate(-1));
    expect(screen.getByText('summary view')).toBeInTheDocument();
    expect(current('Overview views', 'Summary')).toHaveAttribute('aria-current', 'page');
  });

  it('chooses only Campaigns on the Campaigns page', () => {
    show('/app/campaigns');
    expect(current('Main', 'Campaigns')).toHaveAttribute('aria-current', 'page');
    expect(current('Main', 'Overview')).not.toHaveAttribute('aria-current');
  });

  it('marks Overview in the phone menu on a deep link too', async () => {
    show('/app/performance');
    fireEvent.keyDown(within(screen.getByRole('banner')).getByRole('button', { name: 'Menu' }), {
      key: 'Enter',
    });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});

describe('the Summary', () => {
  const summary = (path = '/app') => show(path, [{ index: true, element: <OverviewSummary /> }]);

  it('gives a new owner one way forward: connect Google Ads', async () => {
    org.listCampaigns.mockResolvedValue(page([]));
    org.listConnections.mockResolvedValue({ ...page([]), connectable: [], latest_runs: [] });
    summary();
    expect(await screen.findByText('Google Ads is not connected yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Connect Google Ads' })).toHaveAttribute(
      'href',
      '/settings/connections',
    );
    expect(screen.queryByText('Spend this month')).not.toBeInTheDocument();
    expect(screen.queryByText('AdNest Pulse')).not.toBeInTheDocument();
    expect(org.getPulse).not.toHaveBeenCalled();
  });

  it('shows spend and running campaigns without conversion tracking, never a made-up zero', async () => {
    summary();
    expect(await screen.findByText('Spend this month')).toBeInTheDocument();
    expect(screen.getByText('$612.40')).toBeInTheDocument();
    // The tile itself opens its breakdown.
    expect(screen.getByRole('link', { name: /Spend this month/ })).toHaveAttribute(
      'href',
      '/app/performance',
    );
    expect(await screen.findByText('Not measured')).toBeInTheDocument();
    expect(screen.getByText('Set up conversion tracking in Google Ads.')).toBeInTheDocument();
    expect(screen.getByText(/All caught up/)).toBeInTheDocument();
    // The Pulse's verdict and its most urgent point, with the rest on Insights.
    expect(await screen.findByText('Brand search stopped serving')).toBeInTheDocument();
    expect(screen.queryByText('A minor thing')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the full Pulse' })).toHaveAttribute(
      'href',
      '/app/insights',
    );
    // The research is not loaded for the Summary.
    expect(org.getMarketResearch).not.toHaveBeenCalled();
    expect(org.getCompetitiveMap).not.toHaveBeenCalled();
  });

  it("falls back to Google's sales or leads when the business's results cannot be read", async () => {
    org.getBusinessOutcome.mockRejectedValue(new Error('Out of order'));
    const day = (conversions: number) => ({
      totals: { cost_micros: 10_000_000, conversions },
      campaigns: [],
    });
    org.getPerformance.mockResolvedValue({
      has_google_ads: true,
      includes_samples: false,
      campaigns: [],
      buckets: [day(1.5), day(2)],
    } as unknown as CampaignPerformance);
    summary();
    expect(await screen.findByText('Sales or leads')).toBeInTheDocument();
    expect(await screen.findByText('3.5')).toBeInTheDocument();
    expect(screen.getByText('last 30 days · from Google Ads')).toBeInTheDocument();
    expect(screen.queryByText('Not measured')).not.toBeInTheDocument();
  });

  it('opens the waiting changes in one click', async () => {
    org.listApprovals.mockResolvedValue({ data: [], total: 3 });
    summary();
    expect(await screen.findByText('3 changes are waiting for your decision')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review changes' })).toHaveAttribute(
      'href',
      '/app/campaigns?view=waiting',
    );
  });
});
