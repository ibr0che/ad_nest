import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignPlan, MeResponse } from '@adnest/shared';
import { MemoryRouter } from 'react-router';
import { CurrentUserContext } from '@/auth/AuthContext';
import type * as ApiModule from '@/lib/api';
import { CampaignPlansPanel } from '@/pages/customer/CampaignPlansPanel';
import { parseKeywordLines } from '@/pages/customer/PlanEditor';

const org = vi.hoisted(() => ({
  listCampaignPlans: vi.fn(),
  editCampaignPlan: vi.fn(),
  discardCampaignPlan: vi.fn(),
  listProducts: vi.fn(),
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
  organization: { id: ORG_ID, name: 'Org A', created_at: '2026-01-01T00:00:00.000Z' },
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

function renderAs(role: 'owner' | 'member') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CurrentUserContext.Provider value={me(role)}>
        <MemoryRouter>
          <CampaignPlansPanel />
        </MemoryRouter>
      </CurrentUserContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  org.listCampaignPlans.mockReset().mockResolvedValue({ data: [PLAN] });
  org.listProducts.mockReset().mockResolvedValue({ data: [], total: 0 });
});

describe('CampaignPlansPanel', () => {
  it('shows what code decided, the ad groups and the launch checklist', async () => {
    renderAs('owner');
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
    expect(screen.getByText('$30.00 a day')).toBeInTheDocument();
    expect(screen.getByText('Maximize clicks')).toBeInTheDocument();
    expect(screen.getByText('"beginner snowboard"')).toBeInTheDocument();
    expect(screen.getByText('[snowboard for beginners]')).toBeInTheDocument();
    expect(screen.getByText('Ready to launch: 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Build the plan' })).toBeInTheDocument();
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
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });

  it('lets a member read plans but not build or discard them', async () => {
    renderAs('member');
    expect(await screen.findByText('Snowboards - US')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Build the plan' })).toBeNull();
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
