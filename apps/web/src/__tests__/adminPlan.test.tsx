import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminEntitlements } from '@adnest/shared';
import { OrganizationPlanPage } from '@/pages/admin/OrganizationPlanPage';
import type * as ApiModule from '@/lib/api';

const getEntitlements = vi.hoisted(() => vi.fn());
const setSubscription = vi.hoisted(() => vi.fn());
const addEntitlementOverride = vi.hoisted(() => vi.fn());
const removeEntitlementOverride = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      admin: {
        ...actual.api.admin,
        getEntitlements,
        setSubscription,
        addEntitlementOverride,
        removeEntitlementOverride,
      },
    },
  };
});

const ORG = '11111111-1111-4111-8111-111111111111';
const OVERRIDE_ID = '33333333-3333-4333-8333-333333333333';

const VIEW: AdminEntitlements = {
  subscription: {
    organization_id: ORG,
    plan_id: 'growth',
    status: 'active',
    current_period_start: '2026-11-01T00:00:00.000Z',
    current_period_end: null,
    scheduled_plan_id: null,
    scheduled_change_at: null,
    updated_by: null,
    updated_at: '2026-11-20T10:00:00.000Z',
  },
  overrides: [
    {
      id: OVERRIDE_ID,
      organization_id: ORG,
      kind: 'grant_capability',
      capability: 'LANDING_PAGE_BUILDER',
      limit_key: null,
      limit_value: null,
      starts_at: '2026-11-01T00:00:00.000Z',
      ends_at: null,
      reason: 'Pilot customer',
      created_by: null,
      created_at: '2026-11-01T00:00:00.000Z',
    },
  ],
  entitlements: {
    plan: 'growth',
    plan_name: 'Growth',
    active: true,
    status: 'active',
    source: 'subscription',
    capabilities: [
      'AI_ADVISOR',
      'GOOGLE_ADS_WRITE',
      'LANDING_PAGE_BUILDER',
      'COPILOT',
      'MERCHANT_CENTER',
    ],
    limits: {
      maxGoogleAdsAccounts: 2,
      maxShopifyStores: 2,
      maxMonthlyAdSpend: 25_000_000_000,
      maxAIUsage: 1000,
      maxCreativeGenerations: 100,
      maxLandingPageBuilds: 0,
      maxTeamMembers: 5,
    },
    usage_period: { start: '2026-11-01T00:00:00.000Z', end: '2026-12-01T00:00:00.000Z' },
    usage: {
      maxGoogleAdsAccounts: 1,
      maxShopifyStores: 1,
      maxMonthlyAdSpend: 0,
      maxAIUsage: 12,
      maxCreativeGenerations: 0,
      maxLandingPageBuilds: 0,
      maxTeamMembers: 2,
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
    mode: 'copilot',
  },
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[{ pathname: `/admin/organizations/${ORG}/plan`, state: { name: 'Acme' } }]}
      >
        <Routes>
          <Route path="/admin/organizations/:id/plan" element={<OrganizationPlanPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function card(title: string) {
  return screen.getByRole('heading', { name: title }).closest<HTMLElement>('[data-slot="card"]')!;
}

beforeEach(() => {
  getEntitlements.mockReset().mockResolvedValue(VIEW);
  setSubscription.mockReset().mockResolvedValue(VIEW);
  addEntitlementOverride.mockReset().mockResolvedValue(VIEW.overrides[0]);
  removeEntitlementOverride.mockReset().mockResolvedValue(undefined);
});

describe('OrganizationPlanPage', () => {
  it('shows what is in effect, with reserved capabilities marked', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Plan for Acme' })).toBeInTheDocument();
    await screen.findByRole('heading', { name: 'In effect now' });
    expect(getEntitlements).toHaveBeenCalledWith(ORG);
    const result = card('In effect now');
    expect(within(result).getByText('Growth')).toBeInTheDocument();
    expect(within(result).getByText('Plan applies')).toBeInTheDocument();
    expect(within(result).getByText('$25,000.00')).toBeInTheDocument();
    expect(
      within(result).getByText('Copilot (comes with applying approved changes)'),
    ).toBeInTheDocument();
    expect(within(result).getByText('Merchant Center (coming later)')).toBeInTheDocument();
    expect(within(result).queryByText(/not built yet|[A-Z]{4,}_[A-Z]+/)).toBeNull();
    expect(within(result).getByText('Landing pages')).toBeInTheDocument();
  });

  it('saves the subscription with a scheduled downgrade', async () => {
    renderPage();
    await screen.findByText('Save subscription');
    fireEvent.change(screen.getByLabelText('Plan'), { target: { value: 'pro' } });
    fireEvent.change(screen.getByLabelText('Scheduled plan (optional)'), {
      target: { value: 'starter' },
    });
    fireEvent.change(screen.getByLabelText('Scheduled from (UTC)'), {
      target: { value: '2026-12-15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save subscription' }));
    await vi.waitFor(() => expect(setSubscription).toHaveBeenCalled());
    expect(setSubscription).toHaveBeenCalledWith(ORG, {
      plan_id: 'pro',
      status: 'active',
      current_period_end: null,
      scheduled_plan_id: 'starter',
      scheduled_change_at: '2026-12-15T00:00:00.000Z',
    });
  });

  it('refuses a scheduled plan without a date, without calling the API', async () => {
    renderPage();
    await screen.findByText('Save subscription');
    fireEvent.change(screen.getByLabelText('Scheduled plan (optional)'), {
      target: { value: 'starter' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save subscription' }));
    expect(await screen.findByText(/needs both a plan and a date/)).toBeInTheDocument();
    expect(setSubscription).not.toHaveBeenCalled();
  });

  it('shows the API refusal when saving fails', async () => {
    setSubscription.mockRejectedValue(new Error('The period must end after it starts'));
    renderPage();
    await screen.findByText('Save subscription');
    fireEvent.click(screen.getByRole('button', { name: 'Save subscription' }));
    expect(await screen.findByText('The period must end after it starts')).toBeInTheDocument();
  });

  it('adds a temporary limit, with ad spend typed in dollars', async () => {
    renderPage();
    await screen.findByText('Add exception');
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'set_limit' } });
    fireEvent.change(screen.getByLabelText('Limit'), { target: { value: 'maxMonthlyAdSpend' } });
    fireEvent.change(screen.getByLabelText(/Value in US dollars/), {
      target: { value: '50000' },
    });
    fireEvent.change(screen.getByLabelText('Ends (UTC, optional)'), {
      target: { value: '2027-01-31' },
    });
    fireEvent.change(screen.getByLabelText('Reason (admins only)'), {
      target: { value: 'Holiday season' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add exception' }));
    await vi.waitFor(() => expect(addEntitlementOverride).toHaveBeenCalled());
    expect(addEntitlementOverride).toHaveBeenCalledWith(ORG, {
      kind: 'set_limit',
      limit_key: 'maxMonthlyAdSpend',
      limit_value: 50_000_000_000,
      ends_at: '2027-01-31T00:00:00.000Z',
      reason: 'Holiday season',
    });
  });

  it('needs a reason and a valid number before adding', async () => {
    renderPage();
    await screen.findByText('Add exception');
    fireEvent.click(screen.getByRole('button', { name: 'Add exception' }));
    expect(await screen.findByText(/Give a reason/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'set_limit' } });
    fireEvent.change(screen.getByLabelText(/^Value/), { target: { value: '1.5' } });
    fireEvent.change(screen.getByLabelText('Reason (admins only)'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add exception' }));
    expect(await screen.findByText(/Type a whole number/)).toBeInTheDocument();
    expect(addEntitlementOverride).not.toHaveBeenCalled();
  });

  it('removes an exception only after confirming', async () => {
    renderPage();
    const button = await screen.findByRole('button', { name: 'Remove Grant Landing pages' });
    expect(screen.getByText('Pilot customer')).toBeInTheDocument();
    expect(screen.getByText('In effect')).toBeInTheDocument();
    fireEvent.click(button);
    expect(removeEntitlementOverride).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove exception' }));
    await vi.waitFor(() =>
      expect(removeEntitlementOverride).toHaveBeenCalledWith(ORG, OVERRIDE_ID),
    );
  });

  it('says when the organization has no subscription row', async () => {
    getEntitlements.mockResolvedValue({
      ...VIEW,
      subscription: null,
      overrides: [],
      entitlements: { ...VIEW.entitlements, source: 'default', plan_name: 'Starter' },
    });
    renderPage();
    expect(await screen.findByText(/No subscription row yet/)).toBeInTheDocument();
    expect(screen.getByText('No subscription row: default plan')).toBeInTheDocument();
    expect(screen.getByText('No exceptions.')).toBeInTheDocument();
  });
});
