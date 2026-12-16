import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ApprovalListItem,
  AutopilotStatus,
  Capability,
  Entitlements,
  MeResponse,
} from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { AccountLimitNotice } from '@/components/AccountLimitNotice';
import { AutopilotCard } from '@/components/AutopilotCard';
import type * as ApiModule from '@/lib/api';
import { usageLevel } from '@/lib/plan';
import { ApprovalHistory, WaitingApprovals } from '@/pages/customer/ApprovalLists';

const mocks = vi.hoisted(() => ({
  org: {
    getEntitlements: vi.fn(),
    getAutopilot: vi.fn(),
    updateAutopilot: vi.fn(),
    listApprovals: vi.fn(),
    decideApproval: vi.fn(),
    listMembers: vi.fn(),
    getSuggestionStatus: vi.fn(),
    listConnections: vi.fn(),
  },
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: { ...actual.api, org: { ...actual.api.org, ...mocks.org } },
  };
});
const { org } = mocks;

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const owner: MeResponse = {
  user: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    organization_id: ORG_ID,
    email: 'owner@example.com',
    full_name: 'Owner',
    role: 'customer',
    org_role: 'owner',
    disabled_at: null,
    avatar_path: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  organization: {
    id: ORG_ID,
    name: 'Shoes Ltd',
    created_at: '2026-01-01T00:00:00.000Z',
    business_setup_completed_at: null,
  },
};
const member: MeResponse = { ...owner, user: { ...owner.user, org_role: 'member' } };

const STARTER: Capability[] = [
  'AI_ADVISOR',
  'CAMPAIGN_PLANNING',
  'GOOGLE_ADS_ANALYSIS',
  'RECOMMENDATIONS',
  'CREATIVE_STUDIO',
];
const GROWTH: Capability[] = [
  ...STARTER,
  'GOOGLE_ADS_WRITE',
  'CAMPAIGN_CREATION',
  'SEARCH_TERM_OPTIMIZATION',
  'MERCHANT_CENTER',
];
const limits = (over: Partial<Entitlements['limits']> = {}): Entitlements['limits'] => ({
  maxGoogleAdsAccounts: 1,
  maxShopifyStores: 1,
  maxMonthlyAdSpend: 5_000_000_000,
  maxAIUsage: 100,
  maxCreativeGenerations: 10,
  maxLandingPageBuilds: 0,
  maxTeamMembers: 2,
  ...over,
});
function entitlements(capabilities: Capability[], over: Partial<Entitlements> = {}): Entitlements {
  return {
    plan: 'starter',
    plan_name: 'Starter',
    active: true,
    status: 'active',
    source: 'subscription',
    capabilities,
    limits: limits(),
    usage_period: { start: '2026-11-01T00:00:00.000Z', end: '2026-12-01T00:00:00.000Z' },
    usage: {
      maxGoogleAdsAccounts: 1,
      maxShopifyStores: 0,
      maxMonthlyAdSpend: 0,
      maxAIUsage: 12,
      maxCreativeGenerations: 2,
      maxLandingPageBuilds: 0,
      maxTeamMembers: 1,
    },
    ad_spend_limit_currency: 'USD',
    scheduled_change: null,
    over_limit: [],
    ad_spend: { micros: 0, currency: 'USD', over_plan: false },
    usage_by_feature: {
      ai_question: 0,
      ai_analysis: 0,
      campaign_plan_generation: 0,
      creative_generation: 0,
      landing_page_generation: 0,
    },
    mode: capabilities.includes('GOOGLE_ADS_WRITE') ? 'copilot' : 'advisor',
    ...over,
  };
}

const approval = (over: Partial<ApprovalListItem> = {}): ApprovalListItem => ({
  id: '55555555-5555-4555-8555-555555555555',
  organization_id: ORG_ID,
  campaign_id: '44444444-4444-4444-8444-444444444444',
  campaign_name: 'Running Shoes Search',
  kind: 'campaign.set_daily_budget',
  proposed: { daily_budget_micros: 45_000_000 },
  previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
  note: null,
  source: 'ai',
  reason: 'Cost per conversion rose 35%.',
  evidence: null,
  status: 'pending',
  requested_by: null,
  decided_by: null,
  decided_at: null,
  decision_note: null,
  created_at: '2026-11-28T10:00:00.000Z',
  attempts: [],
  required_capabilities: ['GOOGLE_ADS_WRITE'],
  ...over,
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

function renderAs(as: MeResponse, ui: React.ReactNode, path = '/app/approvals') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <CurrentUserContext.Provider value={as}>{ui}</CurrentUserContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  for (const fn of Object.values(org)) fn.mockReset();
  org.getEntitlements.mockResolvedValue(entitlements(STARTER));
  org.listMembers.mockResolvedValue({ data: [owner.user], total: 1 });
  org.getSuggestionStatus.mockResolvedValue({
    enabled: true,
    provider: 'ollama',
    local: true,
    model: 'm',
  });
  org.listConnections.mockResolvedValue({ data: [], total: 0, connectable: [], latest_runs: [] });
  org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
    state === 'pending' ? { data: [approval()], total: 1 } : { data: [], total: 0 },
  );
});

describe('Advisor and Copilot on the Approvals page', () => {
  it('shows an owner without applying the recommendation and Reject, a plain note, and no Approve', async () => {
    renderAs(owner, <ApprovalsPage />);
    expect(await screen.findByText('Cost per conversion rose 35%.')).toBeInTheDocument();
    expect(await screen.findByText('Recommendation only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve:/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Reject:/ })).toBeInTheDocument();
    expect(await screen.findByText('Not available for your organization.')).toBeInTheDocument();
    // Customers are not shown plans, prices or upgrades (the owner, 2026-12-10).
    expect(screen.queryByText(/plan|upgrade/i)).toBeNull();
    expect(screen.queryByRole('link', { name: /upgrade/i })).toBeNull();
    // No business-name line (removed at the owner's request, 2026-11-30).
    expect(screen.queryByLabelText('Business these changes apply to')).toBeNull();
  });

  it('gives an owner who can apply changes Approve and no note', async () => {
    org.getEntitlements.mockResolvedValue(
      entitlements(GROWTH, { plan: 'growth', plan_name: 'Growth' }),
    );
    renderAs(owner, <ApprovalsPage />);
    // Approve is the green button, Reject the red one.
    expect(await screen.findByRole('button', { name: /^Approve:/ })).toHaveAttribute(
      'data-variant',
      'approve',
    );
    expect(screen.getByRole('button', { name: /^Reject:/ })).toHaveAttribute(
      'data-variant',
      'reject',
    );
    expect(screen.queryByText('Not available for your organization.')).toBeNull();
  });

  it('marks automatic changes in History with the limit they were checked against', async () => {
    org.listApprovals.mockImplementation(async ({ state }: { state?: string }) =>
      state === 'pending'
        ? { data: [], total: 0 }
        : {
            data: [
              approval({
                status: 'approved',
                decided_mode: 'autopilot',
                decided_at: '2026-11-28T10:41:00.000Z',
                decision_note: 'Applied by Autopilot',
                autopilot: {
                  direction: 'decrease',
                  change_pct: -10,
                  limit_pct: 15,
                  max_daily_spend_micros: null,
                  daily_spend_after_micros: null,
                },
              }),
              approval({
                id: '55555555-5555-4555-8555-555555555556',
                status: 'approved',
                decided_mode: 'person',
                decided_by: owner.user.id,
                decided_at: '2026-11-27T09:00:00.000Z',
              }),
            ],
            total: 2,
          },
    );
    renderAs(owner, <ApprovalsPage />);
    const rows = await screen.findAllByRole('row');
    const auto = rows.find((r) => within(r).queryByText('Applied by Autopilot', { exact: false }))!;
    expect(within(auto).getAllByText('Autopilot').length).toBeGreaterThan(0);
    expect(within(auto).getByText(/decrease of 10%; your limit is 15%/)).toBeInTheDocument();
    expect(screen.getByText('Copilot')).toBeInTheDocument();
  });
});

const autopilotStatus = (over: Partial<AutopilotStatus> = {}): AutopilotStatus => ({
  settings: {
    enabled: false,
    allow_budget_decrease: true,
    allow_budget_increase: false,
    max_increase_pct: 10,
    max_decrease_pct: 15,
    max_daily_spend_micros: null,
    updated_by: null,
    updated_at: null,
  },
  available: false,
  active: false,
  currency: 'USD',
  writing: {
    write_ad_ideas: false,
    write_campaign_plans: false,
    write_followup_ads: false,
    max_idea_batches_per_week: 2,
    max_plans_per_week: 1,
  },
  removal: { remove_wasteful_campaigns: false, only_adnest_campaigns: true },
  removal_rule: { days: 30, min_clicks: 100 },
  automatic_actions: ['Lower a campaign’s daily budget'],
  always_need_approval: ['Creating or launching campaigns'],
  ...over,
});

describe('AutopilotCard', () => {
  it('explains Autopilot where it is not available, naming no plan', async () => {
    org.getAutopilot.mockResolvedValue(autopilotStatus());
    renderAs(owner, <AutopilotCard />, '/settings/autopilot');
    expect(await screen.findByText('Not available for your organization.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /upgrade/i })).toBeNull();
    expect(screen.getByText('Creating or launching campaigns')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save AdNest Control' })).toBeNull();
  });

  it('saves an owner’s limits, and refuses limits over 20%', async () => {
    org.getAutopilot.mockResolvedValue(autopilotStatus({ available: true }));
    org.updateAutopilot.mockImplementation(async (input) =>
      autopilotStatus({
        available: true,
        active: input.enabled,
        settings: { ...autopilotStatus().settings, ...input, updated_at: 'x' },
      }),
    );
    renderAs(owner, <AutopilotCard />, '/settings/autopilot');
    fireEvent.click(await screen.findByLabelText(/Let AdNest act on its own within these limits/));
    fireEvent.change(screen.getByLabelText(/Largest automatic decrease/), {
      target: { value: '30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save AdNest Control' }));
    expect(await screen.findByText(/whole percentages from 1 to 20/)).toBeInTheDocument();
    expect(org.updateAutopilot).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Largest automatic decrease/), {
      target: { value: '12' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save AdNest Control' }));
    await vi.waitFor(() =>
      expect(org.updateAutopilot).toHaveBeenCalledWith({
        enabled: true,
        allow_budget_decrease: true,
        allow_budget_increase: false,
        max_decrease_pct: 12,
        max_increase_pct: 10,
        max_daily_spend_micros: null,
        // What Autopilot may write goes with the limits; all off until chosen.
        writing: {
          write_ad_ideas: false,
          write_campaign_plans: false,
          write_followup_ads: false,
          max_idea_batches_per_week: 2,
          max_plans_per_week: 1,
        },
        // Proposing removals: off, and only AdNest's own, until chosen.
        removal: { remove_wasteful_campaigns: false, only_adnest_campaigns: true },
      }),
    );
  });

  it('always asks before removing a campaign, and lets an owner choose what may be proposed', async () => {
    org.getAutopilot.mockResolvedValue(autopilotStatus({ available: true }));
    org.updateAutopilot.mockImplementation(async () => autopilotStatus({ available: true }));
    renderAs(owner, <AutopilotCard />, '/settings/autopilot');
    const summary = await screen.findByRole('list', { name: 'What AdNest does' });
    const removal = within(summary).getByText('Campaign removal').closest('li')!;
    expect(within(removal).getByText('Always ask')).toBeInTheDocument();
    // No switch lets AdNest remove a campaign without asking.
    expect(screen.queryByLabelText(/without asking/)).toBeNull();
    expect(screen.getByText(/AdNest never removes a campaign by itself/)).toBeInTheDocument();
    expect(screen.getByText(/at least 100\s+clicks in the last 30 days/)).toBeInTheDocument();
    const ask = screen.getByLabelText(/Ask me about campaigns that waste money/);
    const onlyOurs = screen.getByLabelText(/Only campaigns AdNest created/);
    expect(ask).not.toBeChecked();
    expect(onlyOurs).toBeChecked();
    fireEvent.click(ask);
    fireEvent.click(onlyOurs);
    fireEvent.click(screen.getByRole('button', { name: 'Save AdNest Control' }));
    await waitFor(() => expect(org.updateAutopilot).toHaveBeenCalledTimes(1));
    expect(org.updateAutopilot.mock.calls[0]![0].removal).toEqual({
      remove_wasteful_campaigns: true,
      only_adnest_campaigns: false,
    });
  });

  it('describes budget changes as automatic only within the owner’s limits', async () => {
    org.getAutopilot.mockResolvedValue(autopilotStatus({ available: true }));
    renderAs(owner, <AutopilotCard />, '/settings/autopilot');
    const summary = await screen.findByRole('list', { name: 'What AdNest does' });
    const budgets = () => within(summary).getByText('Budget adjustments').closest('li')!;
    expect(within(budgets()).getByText('Approval required')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Let AdNest act on its own within these limits/));
    expect(within(budgets()).getByText('Automatic within your limits')).toBeInTheDocument();
    expect(within(budgets()).getByText(/cuts up to 15%/)).toBeInTheDocument();
    const bidding = within(summary).getByText('Bidding changes').closest('li')!;
    expect(within(bidding).getByText('Approval required')).toBeInTheDocument();
  });

  it('lets an owner choose what Autopilot writes for approval, and how often', async () => {
    org.getAutopilot.mockResolvedValue(autopilotStatus({ available: true }));
    org.updateAutopilot.mockImplementation(async () => autopilotStatus({ available: true }));
    renderAs(owner, <AutopilotCard />, '/settings/autopilot');
    fireEvent.click(await screen.findByLabelText(/New campaigns/));
    fireEvent.click(screen.getByLabelText(/Fresh ad ideas/));
    // It says plainly that nothing it writes is approved by Autopilot.
    expect(screen.getByText(/It\s+never approves them/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Campaign plans a week/), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save AdNest Control' }));
    expect(await screen.findByText(/whole number from 1 to 7/)).toBeInTheDocument();
    expect(org.updateAutopilot).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Campaign plans a week/), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save AdNest Control' }));
    await waitFor(() => expect(org.updateAutopilot).toHaveBeenCalledTimes(1));
    expect(org.updateAutopilot.mock.calls[0]![0].writing).toEqual({
      write_ad_ideas: true,
      write_campaign_plans: true,
      write_followup_ads: false,
      max_idea_batches_per_week: 2,
      max_plans_per_week: 2,
    });
  });

  it('shows members the settings without letting them change anything', async () => {
    org.getAutopilot.mockResolvedValue(autopilotStatus({ available: true }));
    renderAs(member, <AutopilotCard />, '/settings/autopilot');
    expect(await screen.findByText('Only an owner can change these settings.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Let AdNest act on its own within these limits/)).toBeDisabled();
  });
});

describe('limits', () => {
  it('warns at 80%, 90% and at the limit', () => {
    expect(usageLevel(79, 100)).toBe('ok');
    expect(usageLevel(82, 100)).toBe('high');
    expect(usageLevel(90, 100)).toBe('very_high');
    expect(usageLevel(100, 100)).toBe('full');
    expect(usageLevel(5, null)).toBe('ok');
  });

  it('explains an account limit before any connection starts', async () => {
    renderAs(
      owner,
      <AccountLimitNotice limit="maxGoogleAdsAccounts" label="Google Ads accounts" />,
      '/settings/connections',
    );
    expect(await screen.findByText(/1 of 1/)).toBeInTheDocument();
    expect(screen.getByText('Google Ads accounts:')).toBeInTheDocument();
    expect(screen.getByText(/cannot add another one/)).toBeInTheDocument();
    expect(screen.queryByText(/plan|upgrade/i)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
