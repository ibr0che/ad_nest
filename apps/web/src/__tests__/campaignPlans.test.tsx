import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalListItem, CampaignPlan, MeResponse } from '@adnest/shared';
import { MemoryRouter } from 'react-router';
import { CurrentUserContext } from '@/auth/AuthContext';
import type * as ApiModule from '@/lib/api';
import { planStanding } from '@/lib/planGroups';
import { CampaignsPanel } from '@/pages/customer/CampaignsPage';
import { parseKeywordLines } from '@/pages/customer/PlanEditor';

const org = vi.hoisted(() => ({
  listCampaignPlans: vi.fn(),
  listCampaigns: vi.fn(),
  listApprovals: vi.fn(),
  listMembers: vi.fn(),
  editCampaignPlan: vi.fn(),
  discardCampaignPlan: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, ...org } } };
});

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const me = (orgRole: 'owner' | 'member'): MeResponse => ({
  user: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    organization_id: ORG_ID,
    email: 'me@example.com',
    full_name: null,
    role: 'customer',
    org_role: orgRole,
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
});

const PLAN: CampaignPlan = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  status: 'draft',
  brief: 'More orders for beginner snowboards',
  product_id: null,
  model: 'test-model',
  created_by: null,
  created_at: '2026-11-28T12:00:00.000Z',
  edited_at: null,
  edited_by: null,
  approval_request_id: null,
  google_resource_name: null,
  plan: {
    campaign_type: 'search',
    name: 'Snowboards - US',
    goal: 'online_sales',
    currency: 'USD',
    daily_budget_micros: 30_000_000,
    budget_why: 'Your monthly budget is $912.00.',
    bidding: {
      strategy: 'maximize_clicks',
      target_cpa_micros: null,
      why: 'Tracking records nothing yet.',
    },
    locations: ['United States'],
    languages: ['English'],
    networks: { google_search: true, search_partners: false, display: false },
    final_url: 'https://boards.example.com',
    ad_groups: [
      {
        name: 'Beginner boards',
        theme: 'boards for beginners',
        keywords: [
          { text: 'beginner snowboard', match_type: 'phrase' },
          { text: 'snowboard for beginners', match_type: 'exact' },
        ],
        negative_keywords: [],
        ad: {
          headlines: ['Beginner Snowboards', 'Boards For New Riders', 'Shop Snowboards Online'],
          descriptions: ['Snowboards picked for first days on the snow.', 'Find a board.'],
          path1: null,
          path2: null,
        },
      },
    ],
    negative_keywords: [{ text: 'jobs', match_type: 'phrase' }],
    summary: 'One group for beginner boards.',
  },
  checks: {
    launch_requirements: [
      { what: 'Google Ads connected', done: true, why: 'x' },
      { what: 'Conversion tracking records results', done: false, why: 'Verify it.' },
    ],
    missing_information: [],
    assumptions: ['Ads in English.'],
    warnings: [],
    dropped: ['keyword "buy snowboard": only exact and phrase match are used'],
    confidence: 'low',
    confidence_reasons: ['conversion tracking does not record results yet'],
    risk_level: 'medium',
    risk_reasons: ['money would be spent without results being measured'],
  },
};

/** The Campaigns page's "Awaiting approval" tab, where the plans not yet created are shown. */
function renderAs(role: 'owner' | 'member', ui: React.ReactNode = <CampaignsPanel />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CurrentUserContext.Provider value={me(role)}>
        <MemoryRouter initialEntries={['/app/campaigns?view=waiting']}>{ui}</MemoryRouter>
      </CurrentUserContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  org.listCampaignPlans.mockReset().mockResolvedValue({ data: [PLAN] });
  org.listCampaigns.mockReset().mockResolvedValue({ data: [], total: 0 });
  org.listApprovals.mockReset().mockResolvedValue({ data: [], total: 0 });
  org.listMembers.mockReset().mockResolvedValue({ data: [], total: 0 });
});

/** The group (a section named by its heading) a plan is listed in. */
const group = (name: RegExp) => screen.getByRole('region', { name });

describe('a Flight Plan', () => {
  const unknown = {
    value: null,
    kind: null,
    note: 'Conversion tracking is not recording, so conversions are not known.',
  };
  const FLIGHT: CampaignPlan = {
    ...PLAN,
    plan: {
      ...PLAN.plan,
      business_outcome: 'More online orders from new riders.',
      evidence: [
        {
          id: 'brain:monthly_budget',
          source: 'account_brain',
          label: 'Monthly ad budget',
          detail: '$912.00',
          kind: 'reported',
          url: null,
          checked_at: '2026-11-28T12:00:00.000Z',
          supports: ['budget'],
        },
        {
          id: 'niche:0',
          source: 'niche_intelligence',
          label: 'Keyword themes',
          detail: 'People search for boards by size.',
          kind: 'reported',
          url: 'https://a.example',
          checked_at: '2026-11-27T08:05:00.000Z',
          supports: ['keywords'],
        },
      ],
      forecast: {
        history_days: 30,
        keywords_with_history: 1,
        keywords_total: 2,
        matched_clicks: { value: 40, kind: 'reported', note: 'Searches in your account.' },
        matched_cost_micros: {
          value: 60_000_000,
          kind: 'reported',
          note: 'Searches in your account.',
        },
        matched_conversions: unknown,
        cost_per_click_micros: { value: 1_500_000, kind: 'derived', note: 'Cost ÷ clicks.' },
        conversion_rate: unknown,
        clicks_per_day: {
          value: 33.3,
          kind: 'estimated',
          note: 'If the whole daily budget is spent.',
        },
        conversions_per_day: unknown,
        cost_per_conversion_micros: unknown,
        max_month_spend_micros: {
          value: 912_000_000,
          kind: 'derived',
          note: 'Daily budget × 30.4.',
        },
        overlap_campaigns: [],
        google_forecast: { available: false, why: 'Google’s own forecast is not shown yet.' },
      },
    },
  };

  const open = async () => {
    renderAs('owner');
    fireEvent.click(await screen.findByRole('button', { name: 'View Flight Plan' }));
  };

  it('shows forecast figures with their kind, and unknown ones with the reason', async () => {
    org.listCampaignPlans.mockResolvedValue({ data: [FLIGHT] });
    await open();
    const clicks = screen.getByText('Clicks a day').closest('div')!;
    expect(within(clicks).getByText('33.3')).toBeInTheDocument();
    expect(within(clicks).getByText('Estimate')).toBeInTheDocument();
    const conversions = screen.getByText('Conversions a day').closest('div')!;
    expect(within(conversions).getByText('Unknown')).toBeInTheDocument();
    expect(within(conversions).getByText(unknown.note)).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 keywords match/)).toBeInTheDocument();
    expect(screen.getByText(/Google’s own forecast is not shown yet/)).toBeInTheDocument();
  });

  it('shows the evidence beside the strategy choice it supports', async () => {
    org.listCampaignPlans.mockResolvedValue({ data: [FLIGHT] });
    await open();
    const row = screen.getByText('Monthly ad budget:').closest('tr')!;
    expect(within(row).getByText('Budget')).toBeInTheDocument();
    expect(screen.getByText('More online orders from new riders.')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Source for Keyword themes (opens in a new tab)' }),
    ).toHaveAttribute('href', 'https://a.example');
  });

  it('says a plan written before Flight Plans has no evidence recorded', async () => {
    await open();
    expect(screen.getByText(/No evidence recorded for this plan/)).toBeInTheDocument();
    expect(screen.queryByText('Clicks a day')).toBeNull();
  });
});

describe('planned campaigns on the Campaigns page', () => {
  it('shows a plan as one short row, and the whole plan only when asked', async () => {
    renderAs('owner');
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
    expect(screen.getByText('$30.00 a day · United States · 1 ad, 2 keywords')).toBeInTheDocument();
    // The bidding, keywords and checks stay out of the way until the plan is opened.
    expect(screen.queryByText('Maximize clicks')).toBeNull();
    expect(screen.queryByText(/Confidence/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'View Flight Plan' }));
    expect(screen.getByText('$30.00 a day')).toBeInTheDocument();
    expect(screen.getByText('Maximize clicks')).toBeInTheDocument();
    expect(screen.getByText('"beginner snowboard"')).toBeInTheDocument();
    expect(screen.getByText('[snowboard for beginners]')).toBeInTheDocument();
    expect(screen.getByText('Ready to launch: 1 of 2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide Flight Plan' }));
    expect(screen.queryByText('Maximize clicks')).toBeNull();
  });

  it('sorts plans into ready and needing attention, and created ones into the other tab', async () => {
    const plan = (n: number, name: string, rest: Partial<CampaignPlan> = {}): CampaignPlan => ({
      ...PLAN,
      id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
      ...rest,
      plan: { ...PLAN.plan, ...rest.plan, name },
    });
    org.listCampaignPlans.mockResolvedValue({
      data: [
        plan(1, 'Ready one'),
        plan(2, 'Sent one', { status: 'proposed' }),
        plan(3, 'No budget', { plan: { ...PLAN.plan, daily_budget_micros: null } }),
        plan(4, 'Made one', { status: 'created' }),
        // Its campaign has left Google Ads since: listed nowhere.
        plan(5, 'Gone one', {
          status: 'created',
          launch: {
            campaign_id: null,
            campaign_status: null,
            blocked_because: null,
            waiting_approval_id: null,
            gone: true,
          },
        }),
      ],
    });
    renderAs('owner');

    const ready = within(await screen.findByRole('region', { name: /^Ready to approve/ }));
    expect(ready.getByText('Ready one')).toBeInTheDocument();
    expect(ready.getByText('Sent one')).toBeInTheDocument();
    expect(ready.getByText('Waiting for your approval')).toBeInTheDocument();

    const attention = within(group(/^Needs attention before approving/));
    expect(attention.getByText('No budget')).toBeInTheDocument();
    expect(attention.getByText('It has no daily budget yet.')).toBeInTheDocument();
    // It cannot be sent as it is: fixing it comes first.
    expect(attention.queryByRole('button', { name: 'Create in Google Ads (paused)' })).toBeNull();
    expect(attention.getByRole('button', { name: 'Edit plan' })).toBeInTheDocument();

    // The three plans not created yet are counted on their tab; the created one is on the other.
    expect(screen.getByRole('tab', { name: /^Awaiting approval/ })).toHaveTextContent(/3$/);
    expect(screen.queryByText('Made one')).toBeNull();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /^In Google Ads/ }));
    const made = within(await screen.findByRole('tabpanel', { name: /^In Google Ads/ }));
    expect(made.getByText('Made one')).toBeInTheDocument();
    expect(made.queryByText('Ready one')).toBeNull();
    expect(screen.queryByText('Gone one')).toBeNull();
    expect(screen.getByRole('tab', { name: /^In Google Ads/ })).toHaveTextContent(/1$/);
    expect(made.getByText(/spends nothing until it is launched/)).toBeInTheDocument();
  });

  it('shows a plan waiting for approval inside its request, with Approve and the plan', async () => {
    const REQUEST_ID = 'cccccccc-0000-4000-8000-000000000001';
    const request: ApprovalListItem = {
      id: REQUEST_ID,
      organization_id: ORG_ID,
      campaign_id: null,
      campaign_name: 'Snowboards - US',
      kind: 'campaign.create',
      proposed: {},
      previous: { daily_budget_micros: null, status: 'paused', currency: 'USD' },
      note: null,
      source: 'person',
      reason: 'Creates the campaign paused.',
      evidence: null,
      status: 'pending',
      requested_by: null,
      decided_by: null,
      decided_at: null,
      decision_note: null,
      created_at: '2026-11-28T12:00:00.000Z',
      attempts: [],
    } as unknown as ApprovalListItem;
    org.listCampaignPlans.mockResolvedValue({
      data: [{ ...PLAN, status: 'proposed', approval_request_id: REQUEST_ID }],
    });
    org.listApprovals.mockResolvedValue({ data: [request], total: 1 });
    renderAs('owner');

    const ready = within(await screen.findByRole('region', { name: /^Ready to approve/ }));
    expect(await ready.findByRole('button', { name: /^Approve:/ })).toBeInTheDocument();
    expect(ready.getByRole('button', { name: /^Reject:/ })).toBeInTheDocument();
    expect(ready.getByText('Creates the campaign paused.')).toBeInTheDocument();
    // The plan is part of that card, not listed a second time.
    expect(ready.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(ready.getByRole('button', { name: 'View Flight Plan' }));
    expect(ready.getByText('Maximize clicks')).toBeInTheDocument();
    expect(ready.getByRole('button', { name: 'Edit plan' })).toBeInTheDocument();
  });

  it('puts a plan AdNest’s checks warned about under needs attention, still sendable', () => {
    const warned = { ...PLAN, checks: { ...PLAN.checks, warnings: ['Check the budget.'] } };
    expect(planStanding(PLAN)).toMatchObject({ group: 'ready', blockers: [] });
    expect(planStanding(warned)).toMatchObject({ group: 'attention', blockers: [] });
    expect(
      planStanding({
        ...PLAN,
        plan: {
          ...PLAN.plan,
          locations: [],
          final_url: null,
          ad_groups: [{ ...PLAN.plan.ad_groups[0]!, ad: null }],
        },
      }).blockers,
    ).toEqual([
      'It does not say where to show the ads.',
      'It has no page for the ads to lead to.',
      'No ad is written for “Beginner boards”.',
    ]);
  });

  it('makes creating the plan in Google green and discarding it red', async () => {
    renderAs('owner');
    expect(
      await screen.findByRole('button', { name: 'Create in Google Ads (paused)' }),
    ).toHaveAttribute('data-variant', 'approve');
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveAttribute(
      'data-variant',
      'reject',
    );
  });

  it('lets an owner discard a plan waiting for approval, after confirming', async () => {
    org.listCampaignPlans.mockResolvedValue({ data: [{ ...PLAN, status: 'proposed' }] });
    org.discardCampaignPlan.mockResolvedValue({ id: PLAN.id, status: 'discarded' });
    renderAs('owner');
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(screen.getByText(/request waiting for approval is rejected/)).toBeInTheDocument();
    expect(org.discardCampaignPlan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard plan' }));
    await waitFor(() => expect(org.discardCampaignPlan).toHaveBeenCalledWith(PLAN.id));
  });

  it('keeps editing open for a plan waiting for approval, and says what saving does', async () => {
    org.listCampaignPlans.mockResolvedValue({ data: [{ ...PLAN, status: 'proposed' }] });
    renderAs('owner');
    expect(await screen.findByText(/takes the plan off the approval list/)).toBeInTheDocument();
    // Already sent: there is nothing left to press but approve, on the Approvals page.
    expect(screen.queryByRole('button', { name: 'Create in Google Ads (paused)' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }));
    expect(screen.getByLabelText('Campaign name')).toHaveValue('Snowboards - US');
  });

  it('offers no discard once the plan is created in Google Ads', async () => {
    org.listCampaignPlans.mockResolvedValue({ data: [{ ...PLAN, status: 'created' }] });
    renderAs('owner');
    // A created plan is listed with the campaigns in Google Ads.
    fireEvent.mouseDown(screen.getByRole('tab', { name: /^In Google Ads/ }));
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });

  it('lets a member read plans but not send, change or discard them', async () => {
    renderAs('member');
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View Flight Plan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit plan' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create in Google Ads (paused)' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });
});

describe('editing a plan', () => {
  it('reads [exact], "phrase" and plain lines', () => {
    expect(
      parseKeywordLines('[first snowboard]\n"beginner snowboard"\n\n  snowboard shop '),
    ).toEqual([
      { text: 'first snowboard', match_type: 'exact' },
      { text: 'beginner snowboard', match_type: 'phrase' },
      { text: 'snowboard shop', match_type: 'phrase' },
    ]);
  });

  it('opens the plan in the editor and sends the changes, keywords in the plan’s notation', async () => {
    org.editCampaignPlan.mockResolvedValue({ ...PLAN, checks: { ...PLAN.checks, warnings: [] } });
    renderAs('owner');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit plan' }));
    expect(screen.getByLabelText('Keywords')).toHaveValue(
      '"beginner snowboard"\n[snowboard for beginners]',
    );
    fireEvent.change(screen.getByLabelText('Campaign name'), { target: { value: 'Boards - US' } });
    fireEvent.change(screen.getByLabelText('Daily budget (USD)'), { target: { value: '22.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(org.editCampaignPlan).toHaveBeenCalledTimes(1));
    const [id, body] = org.editCampaignPlan.mock.calls[0]!;
    expect(id).toBe(PLAN.id);
    expect(body).toMatchObject({
      name: 'Boards - US',
      daily_budget_micros: 22_500_000,
      bidding: { strategy: 'maximize_clicks', target_cpa_micros: null },
      ad_groups: [
        {
          keywords: [
            { text: 'beginner snowboard', match_type: 'phrase' },
            { text: 'snowboard for beginners', match_type: 'exact' },
          ],
        },
      ],
    });
  });

  it('sets a plan up without conversion tracking, for awareness, with a highest bid per click', async () => {
    org.editCampaignPlan.mockResolvedValue({ ...PLAN, checks: { ...PLAN.checks, warnings: [] } });
    renderAs('owner');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit plan' }));
    expect(screen.getByLabelText('Conversion tracking')).toHaveValue('on');
    fireEvent.change(screen.getByLabelText('Conversion tracking'), { target: { value: 'off' } });
    // Conversion bidding is hidden; the objective takes its place.
    expect(screen.queryByLabelText('Bidding')).toBeNull();
    fireEvent.change(screen.getByLabelText('What the campaign is for'), {
      target: { value: 'awareness' },
    });
    fireEvent.change(screen.getByLabelText('Highest amount to pay for a click (USD)'), {
      target: { value: '1.50' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(org.editCampaignPlan).toHaveBeenCalledTimes(1));
    expect(org.editCampaignPlan.mock.calls[0]![1]).toMatchObject({
      conversion_tracking_enabled: false,
      objective: 'awareness',
      bidding: {
        strategy: 'target_impression_share',
        target_cpa_micros: null,
        cpc_bid_ceiling_micros: 1_500_000,
      },
    });
  });

  it('keeps conversion tracking on and says so when the owner does not change it', async () => {
    org.editCampaignPlan.mockResolvedValue({ ...PLAN, checks: { ...PLAN.checks, warnings: [] } });
    renderAs('owner');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(org.editCampaignPlan).toHaveBeenCalledTimes(1));
    expect(org.editCampaignPlan.mock.calls[0]![1]).toMatchObject({
      conversion_tracking_enabled: true,
      objective: null,
    });
  });

  it('lists an awareness plan without its highest bid per click as needing attention', () => {
    const standing = planStanding({
      ...PLAN,
      plan: {
        ...PLAN.plan,
        conversion_tracking_enabled: false,
        objective: 'awareness',
        bidding: { strategy: 'target_impression_share', target_cpa_micros: null, why: '' },
      },
    });
    expect(standing.group).toBe('attention');
    expect(standing.blockers).toContain('It needs the highest amount to pay for a click.');
  });

  it('shows the API’s reasons when it refuses a change', async () => {
    const { ApiError } = await import('@/lib/api');
    org.editCampaignPlan.mockRejectedValue(
      new ApiError(400, 'validation_error', 'Bidding for conversions needs conversion tracking.'),
    );
    renderAs('owner');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/needs conversion tracking/)).toBeInTheDocument();
  });
});
