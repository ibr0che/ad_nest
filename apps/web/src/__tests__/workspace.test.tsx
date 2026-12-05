import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SyncRun,
  AiSuggestionStatus,
  ApprovalListItem,
  ApprovalRequest,
  Campaign,
  Connection,
  MeResponse,
  Profile,
} from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { ProfileCard } from '@/components/AccountCards';
import { ConnectionsNote } from '@/components/ConnectionsNote';
import { TeamCard } from '@/components/TeamCard';
import { ApiError } from '@/lib/api';
import type * as ApiModule from '@/lib/api';
import { describeApproval } from '@/lib/approvals';
import { ApprovalHistory, WaitingApprovals } from '@/pages/customer/ApprovalLists';
import { AssistantPage } from '@/pages/customer/AssistantPage';
import { AdIdeasPanel } from '@/pages/customer/AdIdeasPanel';
import { LandingPagesPanel } from '@/pages/customer/LandingPagesPanel';
import { ActivityPage } from '@/pages/customer/ActivityPage';
import { AdsAndProductsPage, OldApprovalsRedirect } from '@/pages/customer/AdsAndProductsPage';
import { CreatePage } from '@/pages/customer/CreatePage';
import { CampaignsPanel } from '@/pages/customer/CampaignsPage';
import { usePrefetchAdmin, usePrefetchWorkspace } from '@/hooks/queries';
import { ProductsPanel } from '@/pages/customer/ProductsPage';
import { CONNECTION_OPTIONS, ConnectionsPage } from '@/pages/customer/ConnectionsPage';
import { OrganizationCard } from '@/pages/settings/SettingsPages';

const mocks = vi.hoisted(() => ({
  org: {
    listMembers: vi.fn(),
    inviteMember: vi.fn(),
    updateMember: vi.fn(),
    removeMember: vi.fn(),
    listCampaigns: vi.fn(),
    listCampaignPlans: vi.fn(),
    getCampaignDetails: vi.fn(),
    listApprovals: vi.fn(),
    createApproval: vi.fn(),
    decideApproval: vi.fn(),
    suggestApprovals: vi.fn(),
    getSuggestionStatus: vi.fn(),
    listAiRequests: vi.fn(),
    askAi: vi.fn(),
    listConnections: vi.fn(),
    finishConnection: vi.fn(),
    startGoogleAds: vi.fn(),
    selectGoogleAdsAccount: vi.fn(),
    disconnectGoogleAds: vi.fn(),
    syncGoogleAds: vi.fn(),
    startShopify: vi.fn(),
    syncShopify: vi.fn(),
    disconnectShopify: vi.fn(),
    startTikTok: vi.fn(),
    disconnectTikTok: vi.fn(),
    startMeta: vi.fn(),
    metaStatus: vi.fn(),
    metaAccounts: vi.fn(),
    selectMetaAccount: vi.fn(),
    metaCampaigns: vi.fn(),
    disconnectMeta: vi.fn(),
    listProducts: vi.fn(),
    listAdDrafts: vi.fn(),
    generateAdDrafts: vi.fn(),
    discardAdDraft: vi.fn(),
    proposeAdDraft: vi.fn(),
    getAttention: vi.fn(),
    listLandingPages: vi.fn(),
    generateLandingPages: vi.fn(),
    discardLandingPage: vi.fn(),
  },
  admin: {
    listOrganizations: vi.fn(),
    listUsers: vi.fn(),
    listAuditLog: vi.fn(),
  },
  updateMe: vi.fn(),
  updateOrg: vi.fn(),
}));
const { org } = mocks;

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, ...mocks } };
});

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const profile = (id: string, email: string, orgRole: Profile['org_role']): Profile => ({
  id,
  organization_id: ORG_ID,
  email,
  full_name: null,
  role: 'customer',
  org_role: orgRole,
  disabled_at: null,
  avatar_path: null,
  created_at: '2026-01-01T00:00:00.000Z',
});
const ME = {
  ...profile('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'me@example.com', 'owner'),
  full_name: 'Me Myself',
};
const COLLEAGUE = profile(
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'colleague@example.com',
  'member',
);

const owner: MeResponse = {
  user: ME,
  organization: { id: ORG_ID, name: 'Org A', created_at: '2026-01-01T00:00:00.000Z' },
};
const member: MeResponse = { ...owner, user: { ...ME, org_role: 'member' } };

const campaign = (overrides: Partial<Campaign> = {}): Campaign => ({
  id: '44444444-4444-4444-8444-444444444444',
  organization_id: ORG_ID,
  source: 'sample',
  external_id: 'sample-1',
  name: 'Brand search',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 612_400_000,
  clicks_month: 1840,
  conversions_month: 96,
  synced_at: '2026-06-02T00:00:00.000Z',
  created_at: '2026-06-01T00:00:00.000Z',
  ...overrides,
});

const approval = (overrides: Partial<ApprovalListItem> = {}): ApprovalListItem => ({
  id: '55555555-5555-4555-8555-555555555555',
  organization_id: ORG_ID,
  campaign_id: campaign().id,
  campaign_name: 'Brand search',
  kind: 'campaign.set_daily_budget',
  proposed: { daily_budget_micros: 80_000_000 },
  previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
  note: 'Q4 push',
  source: 'person',
  reason: null,
  evidence: null,
  status: 'pending',
  requested_by: COLLEAGUE.id,
  decided_by: null,
  decided_at: null,
  decision_note: null,
  created_at: '2026-06-03T00:00:00.000Z',
  attempts: [],
  ...overrides,
});

const aiStatus = (overrides: Partial<AiSuggestionStatus> = {}): AiSuggestionStatus => ({
  enabled: true,
  provider: 'ollama',
  local: true,
  model: 'llama3.1:8b',
  last_review: null,
  ...overrides,
});

/**
 * The two approval lists together: the waiting changes (shown on the Campaigns page) and the
 * decided ones (shown on the Activity page).
 */
function ApprovalsPage() {
  return (
    <>
      <WaitingApprovals />
      <ApprovalHistory />
    </>
  );
}

function renderAs(as: MeResponse, ui: React.ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <CurrentUserContext.Provider value={as}>{ui}</CurrentUserContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const page = <T,>(data: T[]) => ({ data, total: data.length });

const connectionsPage = (
  data: Connection[],
  connectable: string[] = [],
  latestRuns: SyncRun[] = [],
) => ({
  ...page(data),
  connectable,
  latest_runs: latestRuns,
});

beforeEach(() => {
  for (const fn of [...Object.values(org), mocks.updateMe, mocks.updateOrg]) fn.mockReset();
  org.listMembers.mockResolvedValue(page([ME, COLLEAGUE]));
  org.listCampaigns.mockResolvedValue(page([]));
  org.listCampaignPlans.mockResolvedValue({ data: [] });
  org.listApprovals.mockResolvedValue(page([]));
  org.getSuggestionStatus.mockResolvedValue(aiStatus());
  org.listAiRequests.mockResolvedValue({ data: [] });
  org.listConnections.mockResolvedValue(connectionsPage([]));
});

describe('the campaigns list', () => {
  it('shows an empty state pointing to Connections when there are no campaigns', async () => {
    renderAs(owner, <CampaignsPanel />);
    expect(await screen.findByText('No campaigns yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View connections' })).toHaveAttribute(
      'href',
      '/settings/connections',
    );
  });

  it('asks for the campaign list once', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    renderAs(owner, <AdsAndProductsPage />);

    await screen.findByText('Brand search');
    expect(org.listCampaigns).toHaveBeenCalledTimes(1);
    expect(org.listCampaigns).toHaveBeenCalledWith({ limit: 100, offset: 0 });
  });

  it('lists campaigns with money and marks sample data', async () => {
    org.listCampaigns.mockResolvedValue(
      page([
        campaign(),
        campaign({
          id: '44444444-4444-4444-8444-444444444445',
          name: 'Old one',
          status: 'paused',
          daily_budget_micros: null,
        }),
      ]),
    );
    renderAs(member, <CampaignsPanel />);

    const row = (await screen.findByText('Brand search')).closest('li')!;
    expect(within(row).getByText('Running')).toHaveAttribute('data-variant', 'success');
    expect(within(row).getByText('$50.00')).toBeInTheDocument();
    expect(within(row).getByText('$612.40')).toBeInTheDocument();
    expect(within(row).getByText('1,840')).toBeInTheDocument();
    const paused = within(screen.getByRole('region', { name: /^Paused/ }));
    expect(paused.getByText('Old one')).toBeInTheDocument();
    expect(screen.getAllByText('Sample')).toHaveLength(2);
    // They are on the "In Google Ads" tab, which opens first and counts them.
    expect(screen.getByRole('tab', { name: /^In Google Ads/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: /^In Google Ads/ })).toHaveTextContent(/2$/);
    expect(screen.queryByRole('heading', { name: /^Ready to approve/ })).toBeNull();
    expect(screen.getByText(/made-up examples/)).toBeInTheDocument();
  });

  it('opens a campaign’s details with what Google Ads reports', async () => {
    const synced = campaign({ source: 'google_ads', external_id: '11', name: 'Shoes – Search' });
    org.listCampaigns.mockResolvedValue(page([synced]));
    org.getCampaignDetails.mockResolvedValue({
      campaign: synced,
      unavailable: null,
      google: {
        settings: {
          channel_type: 'Search',
          bidding_strategy: 'Maximize conversions',
          serving_status: 'Serving',
          primary_status: 'Eligible',
          start_date: '2026-03-01',
          end_date: null,
        },
        last_30_days: {
          totals: {
            impressions: 4000,
            clicks: 200,
            cost_micros: 100_000_000,
            conversions: 8,
            conversions_value_micros: 640_000_000,
          },
          days: [
            {
              date: '2026-06-18',
              impressions: 1500,
              clicks: 80,
              cost_micros: 40_000_000,
              conversions: 3,
            },
            {
              date: '2026-06-19',
              impressions: 2500,
              clicks: 120,
              cost_micros: 60_000_000,
              conversions: 5,
            },
          ],
        },
        ad_groups: [
          {
            id: '501',
            name: 'Running shoes',
            status: 'paused',
            type: 'Search standard',
            impressions: 4000,
            clicks: 200,
            cost_micros: 100_000_000,
            conversions: 8,
          },
        ],
        fetched_at: '2026-06-20T12:00:00.000Z',
      },
    });
    renderAs(member, <CampaignsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: 'View details of Shoes – Search' }));

    const panel = await screen.findByRole('dialog');
    expect(await within(panel).findByText('Maximize conversions')).toBeInTheDocument();
    expect(org.getCampaignDetails).toHaveBeenCalledWith(synced.id);
    expect(within(panel).getByText('Eligible')).toBeInTheDocument();
    expect(within(panel).getByText('No end date')).toBeInTheDocument();
    // Ratios are worked out on the page from the totals: 200 / 4000, $100 / 200, $100 / 8.
    expect(within(panel).getByText('5%')).toBeInTheDocument();
    expect(within(panel).getByText('$0.50')).toBeInTheDocument();
    expect(within(panel).getByText('$12.50')).toBeInTheDocument();
    expect(within(panel).getByText('$640.00')).toBeInTheDocument();
    // Newest day first.
    const dayRows = within(panel).getAllByRole('row');
    expect(dayRows[1]).toHaveTextContent('$60.00');
    expect(dayRows[2]).toHaveTextContent('$40.00');
    const group = within(panel).getByText('Running shoes').closest('tr')!;
    expect(within(group).getByText('Paused')).toBeInTheDocument();
    expect(within(group).getByText('Search standard')).toBeInTheDocument();
  });

  it('says why there is nothing more for a sample campaign, and shows what is stored', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    org.getCampaignDetails.mockResolvedValue({
      campaign: campaign(),
      google: null,
      unavailable: 'More details are only available for campaigns synced from Google Ads.',
    });
    renderAs(owner, <CampaignsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: 'View details of Brand search' }));

    const panel = await screen.findByRole('dialog');
    expect(await within(panel).findByText(/made-up sample campaign/)).toBeInTheDocument();
    expect(within(panel).getByText('Spend this month')).toBeInTheDocument();
    expect(within(panel).getByText('$612.40')).toBeInTheDocument();
  });

  it('shows Google’s reason when details cannot be read, and the parts that are missing', async () => {
    const synced = campaign({ source: 'google_ads', external_id: '11' });
    org.listCampaigns.mockResolvedValue(page([synced]));
    org.getCampaignDetails.mockResolvedValue({
      campaign: synced,
      google: null,
      unavailable: 'Google Ads access has expired or was removed. Connect it again.',
    });
    renderAs(owner, <CampaignsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: 'View details of Brand search' }));

    expect(
      await screen.findByText('Google Ads access has expired or was removed. Connect it again.'),
    ).toBeInTheDocument();
  });

  it('does not ask Google for details until a campaign is opened', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    renderAs(owner, <CampaignsPanel />);

    await screen.findByText('Brand search');
    expect(org.getCampaignDetails).not.toHaveBeenCalled();
  });

  it('lets a member propose a new daily budget, in micros', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    org.createApproval.mockResolvedValue(approval());
    renderAs(member, <CampaignsPanel />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Propose a change to Brand search' }),
    );
    // The same ±20% rule the API enforces for everyone, said before anything is sent.
    expect(
      screen.getByText('From $40.00 to $60.00: one change may move the budget by up to 20%.'),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New daily budget (USD)'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Q4 push' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));

    await waitFor(() => expect(org.createApproval).toHaveBeenCalledTimes(1));
    expect(org.createApproval).toHaveBeenCalledWith({
      kind: 'campaign.set_daily_budget',
      campaign_id: campaign().id,
      daily_budget_micros: 60_000_000,
      note: 'Q4 push',
    });
    // The form closes once it is sent.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Send for approval' })).not.toBeInTheDocument(),
    );
  });

  it('proposes pausing a running campaign', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    org.createApproval.mockResolvedValue(approval());
    renderAs(owner, <CampaignsPanel />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Propose a change to Brand search' }),
    );
    fireEvent.click(screen.getByLabelText('Pause this campaign'));
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));

    await waitFor(() =>
      expect(org.createApproval).toHaveBeenCalledWith({
        kind: 'campaign.set_status',
        campaign_id: campaign().id,
        status: 'paused',
      }),
    );
  });

  it('sends a deletion for approval only after the permanent-deletion warning is confirmed', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign({ source: 'google_ads' })]));
    org.createApproval.mockResolvedValue(approval());
    renderAs(owner, <CampaignsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: 'Delete Brand search' }));
    expect(await screen.findByText(/removed from Google Ads for good/)).toBeInTheDocument();
    expect(org.createApproval).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send deletion for approval' }));

    await waitFor(() =>
      expect(org.createApproval).toHaveBeenCalledWith({
        kind: 'campaign.remove',
        campaign_id: campaign().id,
      }),
    );
  });

  it('leaves out a removed campaign and lists the rest under Running and Paused', async () => {
    org.listCampaigns.mockResolvedValue(
      page([
        campaign(),
        campaign({ id: '44444444-4444-4444-8444-444444444445', name: 'Resting', status: 'paused' }),
        campaign({ id: '44444444-4444-4444-8444-444444444446', name: 'Gone', status: 'removed' }),
      ]),
    );
    renderAs(owner, <CampaignsPanel />);

    const running = within(await screen.findByRole('region', { name: /^Running/ }));
    expect(running.getByText('Brand search')).toBeInTheDocument();
    expect(running.queryByText('Resting')).toBeNull();
    const paused = within(screen.getByRole('region', { name: /^Paused/ }));
    expect(paused.getByText('Resting')).toBeInTheDocument();
    expect(screen.queryByText('Gone')).toBeNull();
    // The tab counts only what is listed.
    expect(screen.getByRole('tab', { name: /^In Google Ads/ })).toHaveTextContent(/2$/);
  });

  it('shows the empty state when every campaign was removed', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign({ status: 'removed' })]));
    renderAs(owner, <CampaignsPanel />);
    expect(await screen.findByText('No campaigns yet')).toBeInTheDocument();
    expect(screen.queryByText('Brand search')).toBeNull();
  });

  it('reads the rest of a long campaign list, a full page at a time', async () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      campaign({ id: `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`, name: `C${i}` }),
    );
    const last = campaign({
      id: '44444444-4444-4444-8444-999999999999',
      name: 'Last one',
      status: 'paused',
    });
    org.listCampaigns.mockImplementation(async ({ offset }: { offset: number }) => ({
      data: offset === 0 ? many : [last],
      total: 101,
    }));
    renderAs(owner, <CampaignsPanel />);

    expect(await screen.findByText('Last one')).toBeInTheDocument();
    expect(org.listCampaigns).toHaveBeenCalledWith({ limit: 100, offset: 100 });
    expect(screen.getByRole('tab', { name: /^In Google Ads/ })).toHaveTextContent(/101$/);
  });

  it('asks for an amount before sending a budget change, and shows API errors', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    org.createApproval.mockRejectedValue(
      new ApiError(409, 'conflict', 'The campaign already has that value'),
    );
    renderAs(owner, <CampaignsPanel />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Propose a change to Brand search' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByText('Enter the new daily budget')).toBeInTheDocument();
    expect(org.createApproval).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('New daily budget (USD)'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByText('The campaign already has that value')).toBeInTheDocument();
  });

  it('shows an error state when campaigns cannot be loaded', async () => {
    org.listCampaigns.mockRejectedValue(new ApiError(500, 'internal_error', 'Server is down'));
    renderAs(owner, <CampaignsPanel />);
    expect(await screen.findByText('Server is down')).toBeInTheDocument();
  });
});

describe('describeApproval', () => {
  it('puts each kind of change in plain language', () => {
    expect(describeApproval(approval())).toBe('Change daily budget from $50.00 to $80.00');
    expect(
      describeApproval(
        approval({ previous: { daily_budget_micros: null, status: 'enabled', currency: 'USD' } }),
      ),
    ).toBe('Set a daily budget of $80.00');
    expect(describeApproval(approval({ proposed: { status: 'paused' } }))).toBe(
      'Pause the campaign',
    );
    expect(describeApproval(approval({ proposed: { status: 'enabled' } }))).toBe(
      'Resume the campaign',
    );
  });

  it('describes keyword changes by the keyword, never as a campaign change', () => {
    const keyword = {
      ad_group_id: '501',
      ad_group_name: 'Running shoes',
      criterion_id: '1',
      text: 'running shoes',
      match_type: 'phrase' as const,
    };
    const change = (kind: ApprovalRequest['kind'], proposed: ApprovalRequest['proposed']) =>
      describeApproval(
        approval({
          kind,
          proposed,
          previous: {
            daily_budget_micros: 50_000_000,
            status: 'enabled',
            currency: 'USD',
            keyword_status: 'enabled',
            cpc_bid_micros: 1_000_000,
          },
        }),
      );

    expect(change('keyword.set_status', { status: 'paused', keyword })).toBe(
      'Pause keyword “running shoes”',
    );
    expect(change('keyword.set_status', { status: 'enabled', keyword })).toBe(
      'Resume keyword “running shoes”',
    );
    expect(change('keyword.set_bid', { cpc_bid_micros: 850_000, keyword })).toBe(
      'Change bid on keyword “running shoes” from $1.00 to $0.85',
    );
    expect(change('keyword.add', { keyword: { ...keyword, criterion_id: null } })).toBe(
      'Add keyword “running shoes” (phrase match)',
    );
    expect(
      change('keyword.add_negative', {
        keyword: { ...keyword, ad_group_id: null, ad_group_name: null, criterion_id: null },
      }),
    ).toBe('Add negative keyword “running shoes” (phrase match)');
  });
});

describe('ApprovalsPage', () => {
  const withRequests = () =>
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      state === 'pending'
        ? page([approval()])
        : page([
            approval({
              id: '55555555-5555-4555-8555-555555555556',
              proposed: { status: 'paused' },
              status: 'rejected',
              decided_by: ME.id,
              decided_at: '2026-06-04T00:00:00.000Z',
            }),
          ]),
    );

  it('shows empty states when nothing is waiting and nothing was decided', async () => {
    renderAs(owner, <ApprovalsPage />);
    expect(await screen.findByText('Nothing to approve')).toBeInTheDocument();
    expect(await screen.findByText('No decisions yet')).toBeInTheDocument();
  });

  it('shows the waiting changes and the history with nothing to open first', async () => {
    withRequests();
    renderAs(owner, <ApprovalsPage />);

    expect(await screen.findByRole('button', { name: /^Approve:/ })).toBeInTheDocument();
    expect(await screen.findByText('Pause the campaign')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Waiting for a decision/ })).toBeNull();
  });

  it('shows an owner what is waiting, who proposed it, and the history', async () => {
    withRequests();
    renderAs(owner, <ApprovalsPage />);

    expect(
      await screen.findByText('Change daily budget from $50.00 to $80.00'),
    ).toBeInTheDocument();
    expect(await screen.findByText(/proposed by colleague@example.com/)).toBeInTheDocument();
    expect(screen.getByText('“Q4 push”')).toBeInTheDocument();
    expect(await screen.findByText('Pause the campaign')).toBeInTheDocument();
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(await screen.findByText('Me Myself')).toBeInTheDocument();
  });

  it.each([
    ['Approve', 'approve'],
    ['Reject', 'reject'],
  ])('an owner can %s a waiting request', async (label, decision) => {
    withRequests();
    org.decideApproval.mockResolvedValue(approval({ status: 'approved' }));
    renderAs(owner, <ApprovalsPage />);

    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${label}:`) }));
    await waitFor(() =>
      expect(org.decideApproval).toHaveBeenCalledWith(approval().id, { decision }),
    );
  });

  it('sends an owner’s note with the decision when one was typed', async () => {
    withRequests();
    org.decideApproval.mockResolvedValue(approval({ status: 'rejected' }));
    renderAs(owner, <ApprovalsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Add a note to your decision' }));
    fireEvent.change(screen.getByLabelText(/Note, saved with your decision/), {
      target: { value: '  not before the sale ends  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Reject:/ }));

    await waitFor(() =>
      expect(org.decideApproval).toHaveBeenCalledWith(approval().id, {
        decision: 'reject',
        note: 'not before the sale ends',
      }),
    );
  });

  it('shows in the history who proposed a change and the note left with the decision', async () => {
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      state === 'pending'
        ? page([])
        : page([
            approval({
              source: 'ai',
              requested_by: null,
              note: null,
              reason: 'Because.',
              status: 'rejected',
              decided_by: ME.id,
              decided_at: '2026-06-04T00:00:00.000Z',
              decision_note: 'not before the sale ends',
            }),
          ]),
    );
    renderAs(owner, <ApprovalsPage />);

    expect(await screen.findByText('“not before the sale ends”')).toBeInTheDocument();
    expect(screen.getByText('AdNest AI', { selector: 'td' })).toBeInTheDocument();
  });

  it('shows the ad itself on a request to put it live', async () => {
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      state === 'pending'
        ? page([
            approval({
              kind: 'ad.create_rsa',
              proposed: {
                ad: {
                  ad_draft_id: 'd1',
                  ad_group_id: '501',
                  ad_group_name: 'Mugs',
                  headlines: ['Blue Mug for Coffee', 'Made for Slow Mornings', 'Shop Mugs'],
                  descriptions: ['A sturdy mug.', 'Order online.'],
                  path1: null,
                  path2: null,
                  final_url: 'https://shop.example/mugs',
                },
              },
            }),
          ])
        : page([]),
    );
    renderAs(owner, <ApprovalsPage />);
    expect(
      await screen.findByText('Create a new ad (paused): “Blue Mug for Coffee” in ad group Mugs'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Created paused in Google Ads, leading to https:\/\/shop\.example\/mugs/),
    ).toBeInTheDocument();
  });

  it('labels a change suggested by AdNest’s rules, with its reason', async () => {
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      state === 'pending'
        ? page([
            approval({
              source: 'rule',
              requested_by: null,
              note: null,
              reason: 'Most of its product spend went to products that are sold out.',
            }),
          ])
        : page([]),
    );
    renderAs(owner, <ApprovalsPage />);

    expect(await screen.findByText('AdNest rule')).toBeInTheDocument();
    expect(
      screen.getByText(/suggested by AdNest’s stock and contribution rules/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Most of its product spend went to products that are sold out.'),
    ).toBeInTheDocument();
  });

  it('says what happened in Google Ads: confirmed in the history, a failure on a waiting change', async () => {
    const attempt = {
      already_applied: false,
      executed_by: ME.id,
      started_at: '2026-06-04T00:00:00.000Z',
      finished_at: '2026-06-04T00:00:05.000Z',
    };
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      state === 'pending'
        ? page([
            approval({
              attempts: [
                {
                  ...attempt,
                  status: 'failed',
                  verified: false,
                  error: 'Changed in Google Ads after this was proposed.',
                },
              ],
            }),
          ])
        : page([
            approval({
              id: '55555555-5555-4555-8555-000000000002',
              status: 'approved',
              decided_by: ME.id,
              decided_at: '2026-06-04T00:00:00.000Z',
              attempts: [{ ...attempt, status: 'succeeded', verified: true, error: null }],
            }),
          ]),
    );
    renderAs(owner, <ApprovalsPage />);

    expect(
      await screen.findByText(/Not applied: Changed in Google Ads after this was proposed./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Approving again is safe/)).toBeInTheDocument();
    expect(
      await screen.findByText('Applied in Google Ads and confirmed by reading it back'),
    ).toBeInTheDocument();
  });

  it('shows a keyword change with its ad group and lets an owner approve it', async () => {
    const request = approval({
      kind: 'keyword.set_status',
      source: 'ai',
      requested_by: null,
      note: null,
      reason: 'It spent $180.00 this month with no conversions.',
      evidence: [{ label: 'Spend this month', value: '$180.00' }],
      campaign_name: 'Shoes – Search',
      proposed: {
        status: 'paused',
        keyword: {
          ad_group_id: '501',
          ad_group_name: 'Running shoes',
          criterion_id: '1',
          text: 'running shoes',
          match_type: 'phrase',
        },
      },
    });
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      page(state === 'pending' ? [request] : []),
    );
    org.decideApproval.mockResolvedValue({ ...request, status: 'approved' });
    renderAs(owner, <ApprovalsPage />);

    expect(await screen.findByText('Pause keyword “running shoes”')).toBeInTheDocument();
    expect(screen.getByText(/Shoes – Search · ad group Running shoes/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Approve: Pause keyword “running shoes” (Shoes – Search)',
      }),
    );
    await waitFor(() =>
      expect(org.decideApproval).toHaveBeenCalledWith(request.id, { decision: 'approve' }),
    );
  });

  it('refreshes the lists after a decision without asking for the AI chat', async () => {
    withRequests();
    org.decideApproval.mockResolvedValue(approval({ status: 'approved' }));
    renderAs(owner, <ApprovalsPage />);

    fireEvent.click(await screen.findByRole('button', { name: /^Approve:/ }));

    // The waiting list and the history are fetched again...
    await waitFor(() => expect(org.listApprovals.mock.calls.length).toBeGreaterThan(2));
    // ...the chat's status and conversation are not: the chat is on its own page.
    expect(org.getSuggestionStatus).not.toHaveBeenCalled();
    expect(org.listAiRequests).not.toHaveBeenCalled();
  });

  it('gives a member no way to decide', async () => {
    withRequests();
    renderAs(member, <ApprovalsPage />);

    expect(await screen.findByText('Waiting for an owner')).toBeInTheDocument();
    expect(screen.getByText(/Only an owner of your organization can approve/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Approve|Reject):/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review all campaigns' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Add a note to your decision' }),
    ).not.toBeInTheDocument();
  });

  it('shows an AI suggestion with its reason and the numbers behind it', async () => {
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      state === 'pending'
        ? page([
            approval({
              source: 'ai',
              requested_by: null,
              note: null,
              reason: 'Cost per conversion is the lowest in the account.',
              evidence: [{ label: 'Spend this month', value: '$612.40' }],
            }),
          ])
        : page([]),
    );
    renderAs(owner, <ApprovalsPage />);

    expect(await screen.findByText('AI suggestion')).toBeInTheDocument();
    expect(screen.getByText(/suggested by AdNest AI/)).toBeInTheDocument();
    expect(
      screen.getByText('Cost per conversion is the lowest in the account.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Spend this month:')).toBeInTheDocument();
    expect(screen.getByText('$612.40')).toBeInTheDocument();
  });

  it('lets an owner ask for AI suggestions and shows what the review said', async () => {
    org.suggestApprovals.mockResolvedValue({
      summary: 'Brand search is the strongest campaign.',
      created: [approval({ source: 'ai', requested_by: null })],
      skipped: [{ campaign_name: 'Summer sale', why: 'the change is larger than 20%' }],
    });
    renderAs(owner, <AssistantPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Review all campaigns' }));

    expect(await screen.findByText('Brand search is the strongest campaign.')).toBeInTheDocument();
    expect(
      screen.getByText('Left out: Summer sale, the change is larger than 20%'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Nothing changes until you approve/)).toBeInTheDocument();
    expect(org.suggestApprovals).toHaveBeenCalledTimes(1);
    // The waiting list is fetched again so the new suggestions appear.
    await waitFor(() => expect(org.listApprovals.mock.calls.length).toBeGreaterThan(1));
  });

  it('says which model is used and shows the saved review after a reload', async () => {
    org.getSuggestionStatus.mockResolvedValue(
      aiStatus({
        last_review: {
          created_at: '2026-06-20T12:00:00.000Z',
          model: 'llama3.1:8b',
          summary: 'Spending is on pace for the month.',
          skipped: [{ campaign_name: 'Summer sale', why: 'the change is larger than 20%' }],
          proposals_created: 2,
        },
      }),
    );
    renderAs(owner, <AssistantPage />);

    expect(await screen.findByText('Spending is on pace for the month.')).toBeInTheDocument();
    expect(screen.getByText(/2 changes added for approval/)).toBeInTheDocument();
    expect(
      screen.getByText('Left out: Summer sale, the change is larger than 20%'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Uses llama3.1:8b, running locally/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review all campaigns' })).toBeEnabled();
  });

  it('disables the button and says why when the server has no AI model', async () => {
    org.getSuggestionStatus.mockResolvedValue(
      aiStatus({ enabled: false, provider: null, local: false, model: null }),
    );
    renderAs(owner, <AssistantPage />);

    expect(
      await screen.findByText('AI suggestions are not set up on this server.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review all campaigns' })).toBeDisabled();
  });

  it('keeps the button usable when the status cannot be loaded', async () => {
    org.getSuggestionStatus.mockRejectedValue(new ApiError(500, 'internal', 'Boom'));
    renderAs(owner, <AssistantPage />);

    expect(await screen.findByRole('button', { name: 'Review all campaigns' })).toBeEnabled();
  });

  it('counts the seconds while the model is working', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      org.suggestApprovals.mockReturnValue(new Promise(() => {}));
      renderAs(owner, <AssistantPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Review all campaigns' }));

      expect(
        await screen.findByRole('button', { name: 'Reviewing your campaigns… 0s' }),
      ).toBeDisabled();
      expect(screen.getByText(/A local model can take a minute or two/)).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(3000);
      expect(
        await screen.findByRole('button', { name: 'Reviewing your campaigns… 3s' }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets an owner type a request and shows the answer', async () => {
    org.askAi.mockResolvedValue({
      answer: 'I proposed lowering the Summer sale budget to $108.',
      created: [approval({ source: 'ai', requested_by: null })],
      skipped: [{ campaign_name: 'Brand search', why: 'the change is larger than 20%' }],
      rejected: [],
    });
    renderAs(owner, <AssistantPage />);

    const send = await screen.findByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your request'), {
      target: { value: '  lower the Summer sale budget by 10%  ' },
    });
    fireEvent.click(send);

    expect(
      await screen.findByText('I proposed lowering the Summer sale budget to $108.'),
    ).toBeInTheDocument();
    expect(org.askAi.mock.calls[0]![0]).toBe('lower the Summer sale budget by 10%');
    expect(screen.getByText('lower the Summer sale budget by 10%')).toBeInTheDocument();
    expect(screen.getByText(/1 change added for approval/)).toBeInTheDocument();
    // The change itself is on a card, with the way to the page where it is decided.
    expect(screen.getByRole('link', { name: 'Review in Campaigns' })).toHaveAttribute(
      'href',
      '/app/campaigns?view=waiting',
    );
    expect(
      screen.getByText('Left out: Brand search, the change is larger than 20%'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Your request')).toHaveValue('');
    // The waiting list is fetched again so the new change appears.
    await waitFor(() => expect(org.listApprovals.mock.calls.length).toBeGreaterThan(1));
  });

  it('numbers the waiting changes and sends that order with a request to the AI', async () => {
    const one = approval({ id: '66666666-6666-4666-8666-666666666661', campaign_name: 'One' });
    const two = approval({ id: '66666666-6666-4666-8666-666666666662', campaign_name: 'Two' });
    org.listApprovals.mockImplementation(async (params: { state?: string }) =>
      params.state === 'pending' ? page([one, two]) : page([]),
    );
    org.askAi.mockResolvedValue({
      answer: 'Rejected, as you asked:\n- 2. Change the daily budget of Two',
      created: [],
      skipped: [],
      rejected: [{ ...two, status: 'rejected' }],
    });
    const approvals = renderAs(owner, <ApprovalsPage />);

    // Each waiting change shows the number the owner can name.
    expect(await screen.findByLabelText('Number 1')).toHaveTextContent('1');
    expect(screen.getByLabelText('Number 2')).toHaveTextContent('2');
    approvals.unmount();

    // The chat is on its own page, and sends the same order.
    renderAs(owner, <AssistantPage />);
    expect(screen.getByRole('link', { name: 'Campaigns page' })).toHaveAttribute(
      'href',
      '/app/campaigns?view=waiting',
    );
    fireEvent.change(await screen.findByLabelText('Your request'), {
      target: { value: 'reject 2' },
    });
    await waitFor(() => expect(org.listApprovals.mock.calls.length).toBeGreaterThan(2));
    // Beside Review, a button to the page where they wait, saying how many.
    expect(
      await screen.findByRole('link', { name: 'Approve changes (2 waiting)' }),
    ).toHaveAttribute('href', '/app/campaigns?view=waiting');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(org.askAi).toHaveBeenCalledWith('reject 2', [one.id, two.id]));
    expect(await screen.findByText(/Rejected, as you asked/)).toBeInTheDocument();
  });

  it('shows saved requests after a reload, and the request beside its suggestion', async () => {
    org.listAiRequests.mockResolvedValue({
      data: [
        {
          created_at: '2026-06-20T12:00:00.000Z',
          model: 'llama3.1:8b',
          request: 'why is Summer sale expensive?',
          answer: 'Its cost per conversion is the highest in the account.',
          skipped: [],
          proposals_created: 0,
        },
      ],
    });
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      page(
        state === 'pending'
          ? [
              approval({
                source: 'ai',
                requested_by: null,
                note: 'pause Summer sale',
                reason: 'You asked for this.',
              }),
            ]
          : [],
      ),
    );
    const assistant = renderAs(owner, <AssistantPage />);

    expect(
      await screen.findByText('Its cost per conversion is the highest in the account.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/No changes proposed/)).toBeInTheDocument();
    assistant.unmount();

    renderAs(owner, <ApprovalsPage />);
    expect(await screen.findByText(/You asked: “pause Summer sale”/)).toBeInTheDocument();
  });

  it('still shows a new answer when it could not be saved beside older ones', async () => {
    // The saved list never gains the new exchange, as when recording the run fails.
    org.listAiRequests.mockResolvedValue({
      data: [
        {
          created_at: '2026-06-19T12:00:00.000Z',
          model: 'llama3.1:8b',
          request: 'an older question',
          answer: 'An older answer.',
          skipped: [],
          proposals_created: 0,
        },
      ],
    });
    org.askAi.mockResolvedValue({
      answer: 'The new answer.',
      created: [],
      skipped: [],
      rejected: [],
    });
    renderAs(owner, <AssistantPage />);

    fireEvent.change(await screen.findByLabelText('Your request'), {
      target: { value: 'a new question' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('The new answer.')).toBeInTheDocument();
    expect(screen.getByText('An older answer.')).toBeInTheDocument();
  });

  it('sends on Enter, and starts a new line on Shift+Enter', async () => {
    org.askAi.mockResolvedValue({ answer: 'Done.', created: [], skipped: [], rejected: [] });
    renderAs(owner, <AssistantPage />);

    const box = await screen.findByLabelText('Your request');
    fireEvent.change(box, { target: { value: 'pause Summer sale' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(org.askAi).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });

    await waitFor(() => expect(org.askAi).toHaveBeenCalledWith('pause Summer sale', undefined));
    expect(await screen.findByText('Done.')).toBeInTheDocument();
  });

  it('shows requests and reviews as one conversation, oldest first', async () => {
    org.getSuggestionStatus.mockResolvedValue(
      aiStatus({
        last_review: {
          created_at: '2026-06-19T12:00:00.000Z',
          model: 'llama3.1:8b',
          summary: 'An older review.',
          skipped: [],
          proposals_created: 0,
        },
      }),
    );
    org.listAiRequests.mockResolvedValue({
      data: [
        {
          created_at: '2026-06-20T12:00:00.000Z',
          model: 'llama3.1:8b',
          request: 'newest question',
          answer: 'Newest answer.',
          skipped: [],
          proposals_created: 0,
        },
      ],
    });
    renderAs(owner, <AssistantPage />);

    const log = await screen.findByRole('log');
    expect(await within(log).findByText('Newest answer.')).toBeInTheDocument();
    const bubbles = within(log).getAllByRole('listitem');
    expect(bubbles[0]).toHaveTextContent('Review all my campaigns');
    expect(bubbles[0]).toHaveTextContent('An older review.');
    expect(bubbles[1]).toHaveTextContent('newest question');
    expect(bubbles[1]).toHaveTextContent('Newest answer.');
  });

  it('hides the Ask box from members and never loads the conversation for them', async () => {
    renderAs(member, <AssistantPage />);

    expect(
      await screen.findByText('Only an owner of your organization can ask AdNest AI.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Your request')).not.toBeInTheDocument();
    expect(org.listAiRequests).not.toHaveBeenCalled();
    expect(org.getSuggestionStatus).not.toHaveBeenCalled();
  });

  it('carries no AI chat on the Approvals page: that has its own page', async () => {
    renderAs(owner, <ApprovalsPage />);

    expect(await screen.findByText('Nothing to approve')).toBeInTheDocument();
    expect(screen.queryByText('AdNest AI')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Your request')).not.toBeInTheDocument();
    expect(org.listAiRequests).not.toHaveBeenCalled();
    expect(org.getSuggestionStatus).not.toHaveBeenCalled();
  });

  it('keeps the typed request when the AI cannot answer', async () => {
    org.askAi.mockRejectedValue(new ApiError(409, 'conflict', 'The AI could not be reached.'));
    renderAs(owner, <AssistantPage />);

    fireEvent.change(await screen.findByLabelText('Your request'), {
      target: { value: 'pause Summer sale' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(org.askAi).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Your request')).toHaveValue('pause Summer sale');
    expect(await screen.findByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('shows why in the conversation when a request to unpause gets no answer', async () => {
    org.askAi.mockRejectedValueOnce(
      new ApiError(409, 'conflict', 'The AI could not be reached. What went wrong: Ollama is off'),
    );
    renderAs(owner, <AssistantPage />);

    fireEvent.change(await screen.findByLabelText('Your request'), {
      target: { value: 'unpause Summer sale' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    const log = await screen.findByRole('log');
    expect(within(log).getByText('unpause Summer sale')).toBeInTheDocument();
    expect(within(log).getByText('The AI could not answer this.')).toBeInTheDocument();
    expect(
      within(log).getByText('The AI could not be reached. What went wrong: Ollama is off'),
    ).toBeInTheDocument();

    // Asking again replaces the failure with the answer.
    org.askAi.mockResolvedValue({ answer: 'Proposed.', created: [], skipped: [], rejected: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Proposed.')).toBeInTheDocument();
    expect(screen.queryByText('The AI could not answer this.')).not.toBeInTheDocument();
  });

  it('shows the reason when AI suggestions cannot be fetched', async () => {
    org.suggestApprovals.mockRejectedValue(
      new ApiError(409, 'conflict', 'AI suggestions are not set up on this server'),
    );
    renderAs(owner, <AssistantPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Review all campaigns' }));

    // In the conversation, where it stays, not only as a passing notice.
    const log = await screen.findByRole('log');
    expect(within(log).getByText('Review all my campaigns')).toBeInTheDocument();
    expect(
      within(log).getByText('AI suggestions are not set up on this server'),
    ).toBeInTheDocument();
    expect(within(log).queryByText(/still in the box/)).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Review all campaigns' })).not.toBeDisabled();
  });

  it('shows an error state when requests cannot be loaded', async () => {
    org.listApprovals.mockRejectedValue(new ApiError(403, 'forbidden', 'No access'));
    renderAs(owner, <ApprovalsPage />);
    expect(await screen.findAllByText('No access')).toHaveLength(2);
  });
});

describe('ConnectionsPage', () => {
  it('lists every option as not connected, with a disabled Connect button', async () => {
    renderAs(owner, <ConnectionsPage />);

    expect(CONNECTION_OPTIONS.map((option) => option.provider)).toEqual([
      'google_ads',
      'shopify',
      'tiktok_ads',
      'meta_ads',
    ]);
    // TikTok and Meta are left out until the server can connect them.
    for (const { connectLabel } of CONNECTION_OPTIONS.slice(0, 2)) {
      expect(await screen.findByRole('button', { name: connectLabel })).toBeDisabled();
    }
    expect(screen.getAllByText('Not connected')).toHaveLength(2);
    expect(screen.getAllByText('Coming soon')).toHaveLength(2);
  });

  it('shows a linked account as connected', async () => {
    const linked: Connection = {
      id: '77777777-7777-4777-8777-777777777777',
      organization_id: ORG_ID,
      provider: 'google_ads',
      status: 'connected',
      external_account_id: '123-456-7890',
      account_name: 'Main account',
      pending_account_ids: ['1234567890'],
      connected_by: ME.id,
      account_options: [],
      login_account_id: null,
      last_synced_at: null,
      connected_at: '2026-07-01T00:00:00.000Z',
      updated_at: '2026-07-01T00:00:00.000Z',
    };
    org.listConnections.mockResolvedValue(connectionsPage([linked]));
    renderAs(member, <ConnectionsPage />);

    expect(await screen.findByText('Connected')).toBeInTheDocument();
    expect(screen.getByText(/Account 123-456-7890/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Sign in with Google to connect Google Ads' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Shopify' })).toBeDisabled();
  });

  it('says when the latest sync failed, and why', async () => {
    const linked = linkedTo(['1234567890'], '1234567890');
    org.listConnections.mockResolvedValue(
      connectionsPage(
        [linked],
        ['google_ads'],
        [
          {
            connection_id: linked.id,
            provider: 'google_ads',
            automatic: true,
            status: 'failed',
            records: null,
            error: 'Google Ads could not be reached.',
            started_at: '2026-11-27T06:00:00.000Z',
            finished_at: '2026-11-27T06:00:04.000Z',
          },
        ],
      ),
    );
    renderAs(owner, <ConnectionsPage />);

    expect(
      await screen.findByText(
        /The automatic sync on .* did not finish. Google Ads could not be reached./,
      ),
    ).toBeInTheDocument();
  });

  it('says nothing extra when the latest sync worked', async () => {
    const linked = linkedTo(['1234567890'], '1234567890');
    org.listConnections.mockResolvedValue(
      connectionsPage(
        [linked],
        ['google_ads'],
        [
          {
            connection_id: linked.id,
            provider: 'google_ads',
            automatic: false,
            status: 'succeeded',
            records: 4,
            error: null,
            started_at: '2026-11-27T06:00:00.000Z',
            finished_at: '2026-11-27T06:00:04.000Z',
          },
        ],
      ),
    );
    renderAs(owner, <ConnectionsPage />);

    expect(await screen.findByText('Connected')).toBeInTheDocument();
    expect(screen.queryByText(/did not finish/)).not.toBeInTheDocument();
  });

  const linkedTo = (ids: string[], chosen: string | null): Connection => ({
    id: '77777777-7777-4777-8777-777777777777',
    organization_id: ORG_ID,
    provider: 'google_ads',
    status: 'connected',
    external_account_id: chosen,
    account_name: null,
    pending_account_ids: ids,
    connected_by: ME.id,
    account_options: [],
    login_account_id: null,
    last_synced_at: null,
    connected_at: '2026-07-01T00:00:00.000Z',
    updated_at: '2026-07-01T00:00:00.000Z',
  });

  it('sends an owner to Google when the server can connect Google Ads', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    org.listConnections.mockResolvedValue(connectionsPage([], ['google_ads']));
    org.startGoogleAds.mockResolvedValue({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1',
    });
    renderAs(owner, <ConnectionsPage />);

    const connect = await screen.findByRole('button', {
      name: 'Sign in with Google to connect Google Ads',
    });
    expect(connect).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Connect Shopify' })).toBeDisabled();
    fireEvent.click(connect);

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?x=1'),
    );
    vi.unstubAllGlobals();
  });

  it('keeps Connect disabled for a member even when the server can connect', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([], ['google_ads']));
    renderAs(member, <ConnectionsPage />);

    expect(
      await screen.findByRole('button', { name: 'Sign in with Google to connect Google Ads' }),
    ).toBeDisabled();
    expect(
      screen.getByText('Only an owner of your organization can connect it.'),
    ).toBeInTheDocument();
  });

  it('lets an owner choose between several accounts and disconnect', async () => {
    org.listConnections.mockResolvedValue(
      connectionsPage([linkedTo(['1111111111', '2222222222'], null)], ['google_ads']),
    );
    org.selectGoogleAdsAccount.mockResolvedValue(
      linkedTo(['1111111111', '2222222222'], '2222222222'),
    );
    org.disconnectGoogleAds.mockResolvedValue(undefined);
    renderAs(owner, <ConnectionsPage />);

    expect(await screen.findByText(/No account chosen yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('222-222-2222'));
    await waitFor(() => expect(org.selectGoogleAdsAccount).toHaveBeenCalledWith('2222222222'));

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(org.disconnectGoogleAds).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Google Ads' }));
    await waitFor(() => expect(org.disconnectGoogleAds).toHaveBeenCalledTimes(1));
  });

  it('shows account names and lets an owner sync campaigns', async () => {
    const named: Connection = {
      ...linkedTo(['1111111111'], '1111111111'),
      account_options: [{ id: '1111111111', name: 'My shop', login_id: '9999999999' }],
      login_account_id: '9999999999',
    };
    org.listConnections.mockResolvedValue(connectionsPage([named], ['google_ads']));
    org.syncGoogleAds.mockResolvedValue({ count: 2 });
    renderAs(owner, <ConnectionsPage />);

    expect(await screen.findByText(/Account My shop \(111-111-1111\)/)).toBeInTheDocument();
    expect(screen.getByText(/Campaigns have not been synced yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View campaigns' })).toHaveAttribute(
      'href',
      '/app/campaigns',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(org.syncGoogleAds).toHaveBeenCalledTimes(1));
  });

  it('will not sync until an account is chosen', async () => {
    org.listConnections.mockResolvedValue(
      connectionsPage([linkedTo(['1111111111', '2222222222'], null)], ['google_ads']),
    );
    renderAs(owner, <ConnectionsPage />);
    expect(await screen.findByRole('button', { name: 'Sync now' })).toBeDisabled();
  });

  it('gives a member no way to choose an account or disconnect', async () => {
    org.listConnections.mockResolvedValue(
      connectionsPage([linkedTo(['1111111111', '2222222222'], '1111111111')], ['google_ads']),
    );
    renderAs(member, <ConnectionsPage />);

    expect(await screen.findByText(/Account 111-111-1111/)).toBeInTheDocument();
    expect(screen.getByLabelText('222-222-2222')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
  });

  it.each([
    ['connected', 'Google Ads is connected.'],
    ['denied', 'Google Ads was not connected because access was not granted.'],
    ['no_accounts', 'That Google sign-in has no Google Ads accounts. Sign in with one that does.'],
    ['failed', 'Google Ads could not be connected. Please try again.'],
  ])('reports the outcome "%s" after returning from Google', async (outcome, text) => {
    renderAs(owner, <ConnectionsPage />, `/settings/connections?google_ads=${outcome}`);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it.each([
    ['connected', 'TikTok is connected.'],
    ['denied', 'TikTok was not connected because access was not approved.'],
    ['no_accounts', 'That TikTok sign-in has no ad accounts. Approve with one that does.'],
    ['failed', 'TikTok could not be connected. Please try again.'],
  ])('reports the outcome "%s" after returning from TikTok', async (outcome, text) => {
    renderAs(owner, <ConnectionsPage />, `/settings/connections?tiktok=${outcome}`);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('finishes a connection with the ticket the provider left, once', async () => {
    org.finishConnection.mockResolvedValue({ provider: 'meta', outcome: 'choose_account' });
    renderAs(owner, <ConnectionsPage />, '/settings/connections?finish=v1.ticket');
    expect(
      await screen.findByText('Meta is connected. Choose the ad account AdNest should read.'),
    ).toBeInTheDocument();
    expect(org.finishConnection).toHaveBeenCalledTimes(1);
    expect(org.finishConnection).toHaveBeenCalledWith('v1.ticket');
    expect(screen.queryByText('Finishing the connection…')).not.toBeInTheDocument();
  });

  it('says so when the connection could not be finished', async () => {
    org.finishConnection.mockRejectedValue(
      new Error('This connection link has expired. Start connecting again.'),
    );
    renderAs(owner, <ConnectionsPage />, '/settings/connections?finish=v1.old');
    expect(
      await screen.findByText('This connection link has expired. Start connecting again.'),
    ).toBeInTheDocument();
  });

  it('shows no TikTok card while the server cannot connect it', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([], ['google_ads', 'shopify']));
    renderAs(owner, <ConnectionsPage />);
    expect(await screen.findByText('Google Ads')).toBeInTheDocument();
    expect(screen.queryByText('TikTok ads')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect TikTok' })).not.toBeInTheDocument();
  });

  it('sends an owner to TikTok when the server can connect it, and keeps members out', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    org.listConnections.mockResolvedValue(connectionsPage([], ['tiktok_ads']));
    org.startTikTok.mockResolvedValue({ url: 'https://business-api.tiktok.com/portal/auth?x=1' });
    const first = renderAs(owner, <ConnectionsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Connect TikTok' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://business-api.tiktok.com/portal/auth?x=1'),
    );
    vi.unstubAllGlobals();
    first.unmount();

    renderAs(member, <ConnectionsPage />);
    expect(await screen.findByRole('button', { name: 'Connect TikTok' })).toBeDisabled();
  });

  it('shows a linked TikTok grant and lets an owner disconnect it', async () => {
    const linked: Connection = {
      id: '99999999-9999-4999-8999-999999999999',
      organization_id: ORG_ID,
      provider: 'tiktok_ads',
      status: 'connected',
      external_account_id: null,
      account_name: null,
      pending_account_ids: ['7001', '7002'],
      connected_by: ME.id,
      account_options: [],
      login_account_id: null,
      last_synced_at: null,
      connected_at: '2026-07-01T00:00:00.000Z',
      updated_at: '2026-07-01T00:00:00.000Z',
    };
    // Still shown when the server's TikTok settings were removed afterwards.
    org.listConnections.mockResolvedValue(connectionsPage([linked], []));
    org.disconnectTikTok.mockResolvedValue(undefined);
    renderAs(owner, <ConnectionsPage />);

    expect(await screen.findByText(/2 ad accounts/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(org.disconnectTikTok).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect TikTok' }));
    await waitFor(() => expect(org.disconnectTikTok).toHaveBeenCalledTimes(1));
  });

  const metaStatus = (overrides: Record<string, unknown> = {}) => ({
    connected: true,
    status: 'connected' as const,
    ad_account_id: null,
    account_name: null,
    account_count: 2,
    token_expires_at: '2027-02-01T00:00:00.000Z',
    token_expired: false,
    missing_permissions: [],
    last_synced_at: null,
    last_error: null,
    last_error_at: null,
    ...overrides,
  });
  const metaLinked = (overrides: Partial<Connection> = {}): Connection => ({
    id: '77777777-7777-4777-8777-777777777777',
    organization_id: ORG_ID,
    provider: 'meta_ads',
    status: 'connected',
    external_account_id: null,
    account_name: null,
    pending_account_ids: ['1001', '1002'],
    connected_by: ME.id,
    account_options: [],
    login_account_id: null,
    last_synced_at: null,
    connected_at: '2026-07-01T00:00:00.000Z',
    updated_at: '2026-07-01T00:00:00.000Z',
    ...overrides,
  });

  it('sends an owner to Meta when the server can connect it, and keeps members out', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    org.listConnections.mockResolvedValue(connectionsPage([], ['meta_ads']));
    org.startMeta.mockResolvedValue({ url: 'https://www.facebook.com/v27.0/dialog/oauth?x=1' });
    const first = renderAs(owner, <ConnectionsPage />);

    expect(await screen.findByText(/You will be sent to Meta/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Meta Ads' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://www.facebook.com/v27.0/dialog/oauth?x=1'),
    );
    vi.unstubAllGlobals();
    first.unmount();

    renderAs(member, <ConnectionsPage />);
    expect(await screen.findByRole('button', { name: 'Connect Meta Ads' })).toBeDisabled();
  });

  it('lets an owner choose a Meta ad account from the live list', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([metaLinked()], ['meta_ads']));
    org.metaStatus.mockResolvedValue(metaStatus());
    org.metaAccounts.mockResolvedValue({
      data: [
        {
          id: '1001',
          name: 'Shop ads',
          currency: 'USD',
          timezone_name: null,
          account_status: 1,
          status_label: 'Active',
          usable: true,
          selected: false,
        },
        {
          id: '1002',
          name: 'Old',
          currency: 'USD',
          timezone_name: null,
          account_status: 101,
          status_label: 'Closed',
          usable: false,
          selected: false,
        },
      ],
    });
    org.selectMetaAccount.mockResolvedValue(metaStatus({ ad_account_id: '1001' }));
    renderAs(owner, <ConnectionsPage />);

    expect(await screen.findByText(/No ad account chosen yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeDisabled();
    // Meta is only asked once the owner wants the list.
    expect(org.metaAccounts).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show my ad accounts' }));
    const closed = await screen.findByRole('radio', { name: /Old \(1002\)/ });
    expect(closed).toBeDisabled();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Shop ads \(1001\)/ }));
    await waitFor(() => expect(org.selectMetaAccount).toHaveBeenCalledWith('1001'));
  });

  it('shows the chosen Meta account, its last read, and reads campaigns on request', async () => {
    org.listConnections.mockResolvedValue(
      connectionsPage(
        [
          metaLinked({
            external_account_id: '1001',
            account_name: 'Shop ads',
            last_synced_at: '2026-12-04T09:30:00.000Z',
          }),
        ],
        ['meta_ads'],
      ),
    );
    org.metaStatus.mockResolvedValue(metaStatus({ ad_account_id: '1001' }));
    org.metaCampaigns.mockResolvedValue({ ad_account_id: '1001', currency: 'USD', data: [] });
    renderAs(member, <ConnectionsPage />);

    expect(await screen.findByText(/Ad account Shop ads \(1001\)/)).toBeInTheDocument();
    expect(screen.getByText(/Campaigns last read from Meta/)).toBeInTheDocument();
    // Members see the state but no owner buttons.
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
  });

  it('says when the Meta sign-in has expired', async () => {
    org.listConnections.mockResolvedValue(
      connectionsPage([metaLinked({ status: 'error', external_account_id: '1001' })], ['meta_ads']),
    );
    org.metaStatus.mockResolvedValue(metaStatus({ status: 'error', token_expired: true }));
    org.disconnectMeta.mockResolvedValue(undefined);
    renderAs(owner, <ConnectionsPage />);

    expect(
      await screen.findByText(/Meta sign-in has expired or was withdrawn/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Meta' }));
    await waitFor(() => expect(org.disconnectMeta).toHaveBeenCalledTimes(1));
  });

  it('shows an error state when connections cannot be loaded', async () => {
    org.listConnections.mockRejectedValue(new ApiError(500, 'internal_error', 'Server is down'));
    renderAs(owner, <ConnectionsPage />);
    expect(await screen.findByText('Server is down')).toBeInTheDocument();
  });
});

describe('Shopify on the Connections page', () => {
  const store = (overrides: Partial<Connection> = {}): Connection => ({
    id: '88888888-8888-4888-8888-888888888888',
    organization_id: ORG_ID,
    provider: 'shopify',
    status: 'connected',
    external_account_id: 'my-store.myshopify.com',
    account_name: 'my-store.myshopify.com',
    pending_account_ids: ['my-store.myshopify.com'],
    connected_by: ME.id,
    account_options: [],
    login_account_id: null,
    last_synced_at: null,
    connected_at: '2026-07-01T00:00:00.000Z',
    updated_at: '2026-07-01T00:00:00.000Z',
    ...overrides,
  });

  it('asks an owner for the store address and sends them to the store', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    org.listConnections.mockResolvedValue(connectionsPage([], ['shopify']));
    org.startShopify.mockResolvedValue({
      url: 'https://my-store.myshopify.com/admin/oauth/authorize?x=1',
    });
    renderAs(owner, <ConnectionsPage />);

    fireEvent.change(await screen.findByLabelText('Store address'), {
      target: { value: ' my-store ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Shopify' }));

    await waitFor(() => expect(org.startShopify).toHaveBeenCalledWith('my-store'));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        'https://my-store.myshopify.com/admin/oauth/authorize?x=1',
      ),
    );
    vi.unstubAllGlobals();
  });

  it('shows the API message when the address is not a Shopify store', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([], ['shopify']));
    org.startShopify.mockRejectedValue(
      new ApiError(
        400,
        'validation_error',
        'Enter your store address, for example my-store.myshopify.com',
      ),
    );
    renderAs(owner, <ConnectionsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Connect Shopify' }));
    expect(await screen.findByText('Enter your store address')).toBeInTheDocument();
    expect(org.startShopify).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Store address'), { target: { value: 'evil.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Shopify' }));
    expect(await screen.findByText(/for example my-store.myshopify.com/)).toBeInTheDocument();
  });

  it('prefills the store when Shopify opens the page after an install there', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([], ['shopify']));
    renderAs(
      owner,
      <ConnectionsPage />,
      '/settings/connections?shop=my-store.myshopify.com&hmac=abc',
    );

    expect(await screen.findByLabelText('Store address')).toHaveValue('my-store.myshopify.com');
    expect(screen.getByText(/Click Connect to finish linking it/)).toBeInTheDocument();
    // Nothing is connected until the owner clicks.
    expect(org.startShopify).not.toHaveBeenCalled();
  });

  it('ignores a store in the address that is not a Shopify store', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([], ['shopify']));
    renderAs(owner, <ConnectionsPage />, '/settings/connections?shop=evil.com');
    expect(await screen.findByLabelText('Store address')).toHaveValue('');
  });

  it('gives a member no store form', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([], ['shopify']));
    renderAs(member, <ConnectionsPage />);

    expect(await screen.findByRole('button', { name: 'Connect Shopify' })).toBeDisabled();
    expect(screen.queryByLabelText('Store address')).not.toBeInTheDocument();
  });

  it('lets an owner sync and disconnect a connected store', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([store()], ['shopify']));
    org.syncShopify.mockResolvedValue({ count: 3 });
    org.disconnectShopify.mockResolvedValue(undefined);
    renderAs(owner, <ConnectionsPage />);

    expect(await screen.findByText(/my-store.myshopify.com/)).toBeInTheDocument();
    expect(screen.getByText(/Products have not been synced yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(org.syncShopify).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(org.disconnectShopify).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Shopify' }));
    await waitFor(() => expect(org.disconnectShopify).toHaveBeenCalledTimes(1));
  });

  it('shows a member the store without sync or disconnect', async () => {
    org.listConnections.mockResolvedValue(
      connectionsPage([store({ last_synced_at: '2026-11-23T10:00:00.000Z' })], ['shopify']),
    );
    renderAs(member, <ConnectionsPage />);

    expect(await screen.findByText(/Products last synced/)).toBeInTheDocument();
    // The products list is no longer shown, so nothing links to it.
    expect(screen.queryByRole('link', { name: 'View products' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument();
  });

  it('says when access has expired and stops offering a sync', async () => {
    org.listConnections.mockResolvedValue(
      connectionsPage([store({ status: 'error' })], ['shopify']),
    );
    renderAs(owner, <ConnectionsPage />);

    expect(await screen.findByText(/access has expired or was removed/)).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeDisabled();
  });

  it.each([
    ['connected', 'Shopify is connected. Sync it to bring in your products.'],
    ['denied', 'Shopify was not connected because access was not approved.'],
    ['failed', 'Shopify could not be connected. Please try again.'],
  ])('reports the outcome "%s" after returning from Shopify', async (outcome, text) => {
    renderAs(owner, <ConnectionsPage />, `/settings/connections?shopify=${outcome}`);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('on the Overview, points to Connections in Settings while nothing is connected', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([], ['google_ads', 'shopify']));
    const first = renderAs(owner, <ConnectionsNote />);
    expect(await screen.findByText('Nothing is connected yet')).toBeInTheDocument();
    expect(screen.getByText(/^Connect Google Ads and your Shopify store/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Connections' })).toHaveAttribute(
      'href',
      '/settings/connections',
    );
    first.unmount();

    renderAs(member, <ConnectionsNote />);
    expect(
      await screen.findByText(/^An owner of your organization can connect/),
    ).toBeInTheDocument();
  });

  it('on the Overview, says nothing about Connections once something is connected', async () => {
    org.listConnections.mockResolvedValue(connectionsPage([store()], ['shopify']));
    renderAs(owner, <ConnectionsNote />);
    await waitFor(() => expect(org.listConnections).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText('Nothing is connected yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open Connections' })).not.toBeInTheDocument();
  });
});

describe('the products list', () => {
  it('points to Connections when there are no products', async () => {
    org.listProducts.mockResolvedValue(page([]));
    renderAs(member, <ProductsPanel />);
    expect(await screen.findByText('No products yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View connections' })).toHaveAttribute(
      'href',
      '/settings/connections',
    );
  });

  it('lists products with price, stock and status', async () => {
    const base = {
      organization_id: ORG_ID,
      source: 'shopify',
      source_updated_at: '2026-11-01T00:00:00Z',
      synced_at: '2026-11-23T10:00:00.000Z',
      created_at: '2026-11-23T10:00:00.000Z',
      variants: [],
    };
    org.listProducts.mockResolvedValue(
      page([
        {
          ...base,
          id: '99999999-9999-4999-8999-000000000001',
          external_id: 'gid://shopify/Product/1',
          title: 'Blue mug',
          status: 'active',
          currency: 'USD',
          price_micros: 19_990_000,
          total_inventory: 1200,
        },
        {
          ...base,
          id: '99999999-9999-4999-8999-000000000002',
          external_id: 'gid://shopify/Product/2',
          title: 'Poster',
          status: 'draft',
          currency: null,
          price_micros: null,
          total_inventory: null,
        },
      ]),
    );
    renderAs(owner, <ProductsPanel />);

    const row = (await screen.findByText('Blue mug')).closest('tr')!;
    expect(within(row).getByText('Active')).toBeInTheDocument();
    expect(within(row).getByText('$19.99')).toBeInTheDocument();
    expect(within(row).getByText('1,200')).toBeInTheDocument();
    const poster = screen.getByText('Poster').closest('tr')!;
    expect(within(poster).getByText('Draft')).toBeInTheDocument();
    // No price, no stock and no variants.
    expect(within(poster).getAllByText('—')).toHaveLength(3);
  });

  it("opens a product's variants with SKU, cost per item, what is kept and stock", async () => {
    org.listProducts.mockResolvedValue(
      page([
        {
          id: '99999999-9999-4999-8999-000000000001',
          organization_id: ORG_ID,
          source: 'shopify',
          external_id: 'gid://shopify/Product/1',
          title: 'Blue mug',
          status: 'active',
          currency: 'USD',
          price_micros: 20_000_000,
          total_inventory: 5,
          source_updated_at: null,
          synced_at: '2026-11-23T10:00:00.000Z',
          created_at: '2026-11-23T10:00:00.000Z',
          variants: [
            {
              external_id: 'gid://shopify/ProductVariant/1',
              title: 'Large',
              sku: 'MUG-L',
              price_micros: 20_000_000,
              unit_cost_micros: 8_000_000,
              margin_pct: 60,
              inventory_tracked: true,
              inventory_quantity: 5,
            },
            {
              external_id: 'gid://shopify/ProductVariant/2',
              title: 'Small',
              sku: null,
              price_micros: 15_000_000,
              unit_cost_micros: null,
              margin_pct: null,
              inventory_tracked: false,
              inventory_quantity: null,
            },
          ],
        },
      ]),
    );
    renderAs(owner, <ProductsPanel />);

    const toggle = await screen.findByRole('button', { name: /2 variants/ });
    expect(screen.queryByText('MUG-L')).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const large = screen.getByText('MUG-L').closest('tr')!;
    expect(within(large).getByText('$8.00')).toBeInTheDocument();
    expect(within(large).getByText('60%')).toBeInTheDocument();
    const small = screen.getByText('Small').closest('tr')!;
    expect(within(small).getByText('Not entered')).toBeInTheDocument();
    expect(within(small).getByText('Not tracked')).toBeInTheDocument();
  });

  it('shows an error state when products cannot be loaded', async () => {
    org.listProducts.mockRejectedValue(new ApiError(500, 'internal_error', 'Server is down'));
    renderAs(owner, <ProductsPanel />);
    expect(await screen.findByText('Server is down')).toBeInTheDocument();
  });
});

describe('ad ideas', () => {
  const draft = {
    id: '77777777-7777-4777-8777-777777777777',
    campaign_id: campaign().id,
    ad_group_id: '501',
    ad_group_name: 'Mugs',
    product_id: null,
    concept: 'benefit_first',
    concept_name: 'Benefit first',
    headlines: ['Blue Mug for Coffee', 'Made for Slow Mornings', 'Shop the Blue Mug'],
    descriptions: ['A sturdy mug that keeps coffee warm.', 'Order online today.'],
    path1: 'mugs',
    path2: null,
    final_url: 'https://shop.example/collections/mugs',
    status: 'draft' as 'draft' | 'proposed' | 'live' | 'discarded',
    approval_request_id: null,
    google_resource_name: null,
    model: 'test-model',
    created_by: ME.id,
    created_at: '2026-11-28T10:00:00.000Z',
  };

  beforeEach(() => {
    org.listCampaigns.mockResolvedValue(page([campaign({ source: 'google_ads' })]));
    org.listProducts.mockResolvedValue(page([]));
    org.listAdDrafts.mockResolvedValue({ data: [draft] });
    org.getAttention.mockResolvedValue({ count: 0, items: [] });
  });

  it('suggests fresh ideas for a campaign people click less, and picks it in the form', async () => {
    org.getAttention.mockResolvedValue({
      count: 1,
      items: [
        {
          kind: 'fresh_creative',
          severity: 'warning',
          title: 'Brand search: people click its ads less often',
          detail: 'Clicks per 100 views fell from 5 to 3 (-40%).',
          review: 'ideas',
          campaign_id: campaign().id,
        },
      ],
    });
    renderAs(owner, <AdIdeasPanel />);
    expect(
      await screen.findByText('Brand search: people click its ads less often'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Write ideas for this campaign' }));
    expect(screen.getByRole('combobox', { name: 'Campaign' })).toHaveValue(campaign().id);
  });

  it('shows each idea with its concept, lines, character counts and where it leads', async () => {
    renderAs(owner, <AdIdeasPanel />);
    expect(await screen.findByText('Benefit first')).toBeInTheDocument();
    expect(screen.getByText('Made for Slow Mornings')).toBeInTheDocument();
    expect(screen.getByText('22/30')).toBeInTheDocument();
    expect(screen.getByText('shop.example/mugs')).toBeInTheDocument();
    expect(screen.getByText(/goes live only after approval, and paused/)).toBeInTheDocument();
  });

  it('lets an owner propose putting an idea live, and shows where each one stands', async () => {
    org.proposeAdDraft.mockResolvedValue({ ...draft, status: 'proposed' });
    org.listAdDrafts.mockResolvedValue({
      data: [draft, { ...draft, id: '77777777-7777-4777-8777-000000000002', status: 'live' }],
    });
    renderAs(owner, <AdIdeasPanel />);
    expect(await screen.findByText('In Google Ads, paused')).toBeInTheDocument();
    // Green to send it on, red to throw it away.
    expect(screen.getByRole('button', { name: 'Propose to put live' })).toHaveAttribute(
      'data-variant',
      'approve',
    );
    expect(screen.getAllByRole('button', { name: 'Discard' })[0]).toHaveAttribute(
      'data-variant',
      'reject',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Propose to put live' }));
    await waitFor(() => expect(org.proposeAdDraft).toHaveBeenCalledWith(draft.id));
  });

  it('lets an owner discard an idea', async () => {
    org.discardAdDraft.mockResolvedValue({ ...draft, status: 'discarded' });
    renderAs(owner, <AdIdeasPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(org.discardAdDraft).toHaveBeenCalledWith(draft.id));
  });

  it('asks the AI for ideas for the chosen campaign, and lists what the checks left out', async () => {
    org.generateAdDrafts.mockResolvedValue({
      drafts: [draft],
      refused: [{ concept: 'Question', why: 'fewer than 3 headlines passed the checks' }],
    });
    renderAs(owner, <AdIdeasPanel />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Campaign' }), {
      target: { value: campaign().id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Write ad ideas' }));
    await waitFor(() =>
      expect(org.generateAdDrafts).toHaveBeenCalledWith({ campaign_id: campaign().id }),
    );
    expect(await screen.findByText(/1 thing AdNest’s checks left out/)).toBeInTheDocument();
  });

  describe('the ad group field', () => {
    const group = (id: string, name: string) => ({
      id,
      name,
      status: 'enabled',
      type: 'Search standard',
      impressions: 0,
      clicks: 0,
      cost_micros: 0,
      conversions: 0,
    });
    const withGroups = (groups: ReturnType<typeof group>[]) =>
      org.getCampaignDetails.mockResolvedValue({
        campaign: campaign(),
        unavailable: null,
        google: { settings: null, last_30_days: null, ad_groups: groups, fetched_at: '' },
      });
    const chooseCampaign = async () =>
      fireEvent.change(await screen.findByRole('combobox', { name: 'Campaign' }), {
        target: { value: campaign().id },
      });

    it('says to choose a campaign first', async () => {
      renderAs(owner, <AdIdeasPanel />);
      const field = await screen.findByRole('combobox', { name: 'Ad group' });
      expect(field).toBeDisabled();
      expect(field).toHaveDisplayValue('Choose a campaign first');
    });

    it('lets the owner pick one of several ad groups, and sends it', async () => {
      withGroups([group('501', 'Running shoes'), group('502', 'Trail shoes')]);
      org.generateAdDrafts.mockResolvedValue({ drafts: [], refused: [] });
      renderAs(owner, <AdIdeasPanel />);
      await chooseCampaign();

      const field = await screen.findByRole('combobox', { name: 'Ad group' });
      await waitFor(() => expect(field).toBeEnabled());
      expect(field).toBeRequired();
      fireEvent.change(field, { target: { value: '502' } });
      expect(field).toHaveDisplayValue('Trail shoes');
      fireEvent.click(screen.getByRole('button', { name: 'Write ad ideas' }));
      await waitFor(() =>
        expect(org.generateAdDrafts).toHaveBeenCalledWith({
          campaign_id: campaign().id,
          ad_group_id: '502',
        }),
      );
    });

    it('uses a campaign’s only ad group, and still shows it', async () => {
      withGroups([group('501', 'Running shoes')]);
      org.generateAdDrafts.mockResolvedValue({ drafts: [], refused: [] });
      renderAs(owner, <AdIdeasPanel />);
      await chooseCampaign();

      const field = await screen.findByRole('combobox', { name: 'Ad group' });
      await waitFor(() => expect(field).toHaveDisplayValue('Running shoes'));
      expect(field).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Write ad ideas' }));
      await waitFor(() =>
        expect(org.generateAdDrafts).toHaveBeenCalledWith({
          campaign_id: campaign().id,
          ad_group_id: '501',
        }),
      );
    });
  });

  it('gives a member the ideas to read but no way to write or discard them', async () => {
    renderAs(member, <AdIdeasPanel />);
    expect(await screen.findByText('Benefit first')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write ad ideas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument();
  });
});

describe('landing pages', () => {
  const pageDraft = {
    id: '88888888-8888-4888-8888-888888888888',
    product_id: '99999999-9999-4999-8999-000000000001',
    product_title: 'Blue mug',
    concept: 'product_spotlight',
    concept_name: 'Product spotlight',
    content: {
      headline: 'The Mug for Slow Mornings',
      subheadline: 'One sentence.',
      bullets: ['a', 'b', 'c'],
      sections: [],
      cta: 'See the mug',
    },
    target_url: 'https://shop.example/products/blue-mug',
    target_url_built: false,
    html: '<!doctype html><h1>The Mug for Slow Mornings</h1>',
    status: 'draft' as const,
    model: 'test-model',
    created_by: ME.id,
    created_at: '2026-11-28T10:00:00.000Z',
  };

  beforeEach(() => {
    org.listProducts.mockResolvedValue(
      page([
        {
          id: pageDraft.product_id,
          organization_id: ORG_ID,
          source: 'shopify',
          external_id: 'gid://shopify/Product/1',
          title: 'Blue mug',
          status: 'active',
          currency: 'USD',
          price_micros: 9_000_000,
          total_inventory: 3,
          source_updated_at: null,
          synced_at: '2026-11-28T10:00:00.000Z',
          created_at: '2026-11-28T10:00:00.000Z',
          variants: [],
        },
      ]),
    );
    org.listLandingPages.mockResolvedValue({ data: [pageDraft] });
  });

  it('previews each page in a sandboxed frame and says it is not published', async () => {
    renderAs(owner, <LandingPagesPanel />);
    const frame = await screen.findByTitle('Preview: The Mug for Slow Mornings');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame).toHaveAttribute('srcdoc', pageDraft.html);
    expect(screen.getByText('Preview only. Not published to your store.')).toBeInTheDocument();
    expect(
      screen.getByText(/button leads to https:\/\/shop\.example\/products\/blue-mug/),
    ).toBeInTheDocument();
  });

  it('asks the AI for pages for the chosen product', async () => {
    org.generateLandingPages.mockResolvedValue({ drafts: [pageDraft], refused: [] });
    renderAs(owner, <LandingPagesPanel />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Product' }), {
      target: { value: pageDraft.product_id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Write page ideas' }));
    await waitFor(() =>
      expect(org.generateLandingPages).toHaveBeenCalledWith({ product_id: pageDraft.product_id }),
    );
  });

  it('gives a member the previews but no way to write or discard', async () => {
    renderAs(member, <LandingPagesPanel />);
    expect(await screen.findByTitle('Preview: The Mug for Slow Mornings')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write page ideas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument();
  });
});

describe('the Campaigns page', () => {
  it('shows the campaigns in two tabs: no totals and no products', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    renderAs(owner, <AdsAndProductsPage />, '/app/campaigns?view=products');

    expect(screen.getByRole('heading', { level: 1, name: 'Campaigns' })).toBeInTheDocument();
    expect(await screen.findByText('Brand search')).toBeInTheDocument();
    // The month's totals are on the Overview, and the products list is not shown.
    expect(screen.queryByText('Campaigns running')).toBeNull();
    expect(screen.queryByText('Clicks this month')).toBeNull();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'In Google Ads1',
      'Awaiting approval0',
    ]);
    expect(org.listProducts).not.toHaveBeenCalled();
  });

  it('keeps what is waiting on its own tab, apart from the campaigns', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    org.listApprovals.mockImplementation(({ state }: { state: string }) =>
      Promise.resolve(state === 'pending' ? page([approval()]) : page([])),
    );
    renderAs(owner, <AdsAndProductsPage />);

    // The campaigns open first; the waiting change is only counted on the other tab.
    await screen.findByText('Brand search');
    const tab = screen.getByRole('tab', { name: /^Awaiting approval/ });
    await waitFor(() => expect(tab).toHaveTextContent(/1$/));
    expect(screen.queryByRole('region', { name: /^Ready to approve/ })).toBeNull();

    fireEvent.mouseDown(tab);
    const ready = within(await screen.findByRole('region', { name: /^Ready to approve/ }));
    expect(ready.getByText('Change daily budget from $50.00 to $80.00')).toBeInTheDocument();
    expect(screen.queryByText('Brand search', { selector: 'h3' })).toBeNull();
  });

  it('lists a waiting change under Ready to approve, where an owner approves it', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    org.listApprovals.mockImplementation(({ state }: { state: string }) =>
      Promise.resolve(state === 'pending' ? page([approval()]) : page([])),
    );
    org.decideApproval.mockResolvedValue(approval({ status: 'approved' }));
    renderAs(owner, <AdsAndProductsPage />, '/app/campaigns?view=waiting');

    const ready = within(await screen.findByRole('region', { name: /^Ready to approve/ }));
    // The short description of what would change stays with the buttons.
    expect(ready.getByText('Change daily budget from $50.00 to $80.00')).toBeInTheDocument();
    expect(ready.getByText(/proposed by colleague@example.com/)).toBeInTheDocument();
    fireEvent.click(ready.getByRole('button', { name: /^Approve:/ }));
    await waitFor(() =>
      expect(org.decideApproval).toHaveBeenCalledWith(approval().id, { decision: 'approve' }),
    );
  });

  it('shows a member what is waiting without Approve or Reject', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    org.listApprovals.mockResolvedValue(page([approval()]));
    renderAs(member, <AdsAndProductsPage />, '/app/campaigns?view=waiting');

    const ready = within(await screen.findByRole('region', { name: /^Ready to approve/ }));
    expect(ready.getByText('Waiting for an owner')).toBeInTheDocument();
    expect(ready.queryByRole('button', { name: /^Approve:/ })).toBeNull();
    expect(ready.queryByRole('button', { name: /^Reject:/ })).toBeNull();
  });

  it('says so on the tab when nothing is waiting', async () => {
    org.listCampaigns.mockResolvedValue(page([campaign()]));
    renderAs(owner, <AdsAndProductsPage />, '/app/campaigns?view=waiting');

    expect(await screen.findByText('Nothing is awaiting approval')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^Ready to approve/ })).toBeNull();
  });
});

describe('the old Approvals page', () => {
  function Where() {
    const { pathname, search } = useLocation();
    return <p>at {pathname + search}</p>;
  }

  it('sends a bare address to the Campaigns page’s Awaiting approval tab', async () => {
    renderAs(
      owner,
      <Routes>
        <Route path="/app/approvals" element={<OldApprovalsRedirect />} />
        <Route path="/app/campaigns" element={<Where />} />
      </Routes>,
      '/app/approvals',
    );
    expect(await screen.findByText('at /app/campaigns?view=waiting')).toBeInTheDocument();
  });

  it('sends its address to the Campaigns page, keeping the query', async () => {
    renderAs(
      owner,
      <Routes>
        <Route path="/app/approvals" element={<OldApprovalsRedirect />} />
        <Route path="/app/campaigns" element={<Where />} />
      </Routes>,
      '/app/approvals?view=waiting',
    );
    expect(await screen.findByText('at /app/campaigns?view=waiting')).toBeInTheDocument();
  });

  it('has its history on the Activity page', async () => {
    org.listApprovals.mockResolvedValue(
      page([
        approval({
          status: 'approved',
          decided_by: ME.id,
          decided_at: '2026-06-04T00:00:00.000Z',
        }),
      ]),
    );
    renderAs(owner, <ActivityPage />, '/app/activity?view=approvals');

    expect(screen.getByRole('tab', { name: 'Approval history' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(
      await screen.findByText('Change daily budget from $50.00 to $80.00'),
    ).toBeInTheDocument();
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(org.listApprovals).toHaveBeenCalledWith({ state: 'decided', limit: 25, offset: 0 });
  });
});

describe('the Create page', () => {
  function Where() {
    const { pathname, search } = useLocation();
    return <p>at {pathname + search}</p>;
  }

  it('has the ad ideas, landing pages and new campaign form, opening on the ad ideas', () => {
    renderAs(owner, <CreatePage />, '/app/create');

    expect(screen.getByRole('heading', { level: 1, name: 'Create' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Ad ideas',
      'Landing pages',
      'New campaign',
    ]);
    expect(screen.getByRole('tab', { name: 'Ad ideas' })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens the tab the address names', () => {
    renderAs(owner, <CreatePage />, '/app/create?view=plans');
    expect(screen.getByRole('tab', { name: 'New campaign' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('sends the old addresses of those tabs on the Campaigns page to the Create page', async () => {
    for (const [old, now] of [
      ['ideas', '/app/create'],
      ['pages', '/app/create?view=pages'],
      ['plans', '/app/create?view=plans'],
    ]) {
      const view = renderAs(
        owner,
        <Routes>
          <Route path="/app/campaigns" element={<AdsAndProductsPage />} />
          <Route path="/app/create" element={<Where />} />
        </Routes>,
        `/app/campaigns?view=${old}`,
      );
      expect(await screen.findByText(`at ${now}`)).toBeInTheDocument();
      view.unmount();
    }
  });
});

describe('account settings', () => {
  it('saves a new name for the signed-in person', async () => {
    mocks.updateMe.mockResolvedValue({ ...ME, full_name: 'New Name' });
    renderAs(owner, <ProfileCard />);

    expect(screen.getByLabelText('Your name')).toHaveValue('Me Myself');
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: ' New Name ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));

    await waitFor(() => expect(mocks.updateMe).toHaveBeenCalledWith({ full_name: 'New Name' }));
  });

  it('refuses an empty name without calling the API', async () => {
    renderAs(owner, <ProfileCard />);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));

    expect(await screen.findByText('Enter a name')).toBeInTheDocument();
    expect(mocks.updateMe).not.toHaveBeenCalled();
  });

  it('lets an owner rename the organization and shows a refusal from the API', async () => {
    mocks.updateOrg.mockRejectedValue(
      new ApiError(403, 'forbidden', 'Only an owner of this organization can do that'),
    );
    renderAs(owner, <OrganizationCard />);

    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save organization name' }));

    await waitFor(() => expect(mocks.updateOrg).toHaveBeenCalledWith({ name: 'Acme' }));
    expect(
      await screen.findByText('Only an owner of this organization can do that'),
    ).toBeInTheDocument();
  });

  it('shows a member the organization name read-only', () => {
    renderAs(member, <OrganizationCard />);
    expect(screen.getByText('Org A')).toBeInTheDocument();
    expect(screen.queryByLabelText('Organization name')).not.toBeInTheDocument();
  });
});

describe('removing a team member', () => {
  it('asks an owner to confirm, then removes the colleague', async () => {
    org.removeMember.mockResolvedValue(undefined);
    renderAs(owner, <TeamCard />);

    const buttons = await screen.findAllByRole('button', { name: /^Remove:/ });
    // Only the colleague: an owner gets no Remove button for themselves.
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(org.removeMember).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole('button', { name: 'Remove from organization' }));
    await waitFor(() => expect(org.removeMember).toHaveBeenCalledWith(COLLEAGUE.id));
  });

  it('offers a member no Remove buttons', async () => {
    renderAs(member, <TeamCard />);
    expect(await screen.findByText('colleague@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove:/ })).not.toBeInTheDocument();
  });
});

describe('loading the other pages ahead of the click', () => {
  function Prefetch() {
    usePrefetchWorkspace();
    return null;
  }

  it('fetches what each page opens with, in the background', async () => {
    org.listProducts.mockResolvedValue(page([]));
    renderAs(owner, <Prefetch />);

    await waitFor(() => expect(org.listCampaigns).toHaveBeenCalledWith({ limit: 100, offset: 0 }));
    expect(org.listProducts).toHaveBeenCalledWith({ limit: 25, offset: 0 });
    expect(org.listConnections).toHaveBeenCalledTimes(1);
    expect(org.listMembers).toHaveBeenCalledWith({ limit: 100, offset: 0 });
    expect(org.listApprovals).toHaveBeenCalledWith({ state: 'pending', limit: 5, offset: 0 });
    expect(org.listApprovals).toHaveBeenCalledWith({ state: 'pending', limit: 100, offset: 0 });
    expect(org.listApprovals).toHaveBeenCalledWith({ state: 'decided', limit: 25, offset: 0 });
    // The AI chat is only ever loaded on the Assistant page.
    expect(org.getSuggestionStatus).not.toHaveBeenCalled();
    expect(org.listAiRequests).not.toHaveBeenCalled();
  });

  it('asks for exactly what the page asks for, so the page does not fetch a second time', async () => {
    org.listProducts.mockResolvedValue(page([]));
    renderAs(
      owner,
      <>
        <Prefetch />
        <ProductsPanel />
      </>,
    );

    // Wait until the background loading has run, then check the products were asked for once.
    await waitFor(() => expect(org.listCampaigns).toHaveBeenCalled());
    expect(await screen.findByText('No products yet')).toBeInTheDocument();
    expect(org.listProducts).toHaveBeenCalledTimes(1);
  });

  it('does the same for the admin area, and nothing from a workspace', async () => {
    const { admin } = mocks;
    function PrefetchAdmin() {
      usePrefetchAdmin();
      return null;
    }
    renderAs(owner, <PrefetchAdmin />);

    await waitFor(() => expect(admin.listAuditLog).toHaveBeenCalledWith({ limit: 25, offset: 0 }));
    for (const list of [admin.listOrganizations, admin.listUsers]) {
      expect(list).toHaveBeenCalledWith({ limit: 25, offset: 0 });
      expect(list).toHaveBeenCalledWith({ limit: 100, offset: 0 });
    }
    expect(org.listCampaigns).not.toHaveBeenCalled();
  });
});
