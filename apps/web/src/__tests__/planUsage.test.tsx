import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES, type Entitlements, type MeResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { FEATURE_LABELS, PlanUsageCard } from '@/components/PlanUsageCard';
import type * as ApiModule from '@/lib/api';
import { usageColor } from '@/lib/plan';

const getEntitlements = vi.hoisted(() => vi.fn());
const getBilling = vi.hoisted(() => vi.fn());
const startCheckout = vi.hoisted(() => vi.fn());
const openBillingPortal = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      org: { ...actual.api.org, getEntitlements, getBilling, startCheckout, openBillingPortal },
    },
  };
});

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
  organization: { id: ORG_ID, name: 'Org A', created_at: '2026-01-01T00:00:00.000Z' },
};
const member: MeResponse = { ...owner, user: { ...owner.user, org_role: 'member' } };
const NO_BILLING = { enabled: false, plans: [], can_manage: false, has_subscription: false };

const PRO: Entitlements = {
  plan: 'pro',
  plan_name: 'Pro',
  active: true,
  status: 'active',
  source: 'subscription',
  capabilities: [
    'AI_ADVISOR',
    'CAMPAIGN_PLANNING',
    'GOOGLE_ADS_ANALYSIS',
    'SHOPIFY_INTELLIGENCE',
    'RECOMMENDATIONS',
    'GOOGLE_ADS_WRITE',
    'SEARCH_TERM_OPTIMIZATION',
    'CREATIVE_STUDIO',
    'CAMPAIGN_CREATION',
    'LANDING_PAGE_BUILDER',
    'AUTOPILOT',
    'MERCHANT_CENTER',
  ],
  limits: {
    maxGoogleAdsAccounts: 5,
    maxShopifyStores: 5,
    maxMonthlyAdSpend: 100_000_000_000,
    maxAIUsage: 5000,
    maxCreativeGenerations: 500,
    maxLandingPageBuilds: 100,
    maxTeamMembers: 10,
  },
  usage_period: { start: '2026-11-01T00:00:00.000Z', end: '2026-12-01T00:00:00.000Z' },
  usage: {
    maxGoogleAdsAccounts: 1,
    maxShopifyStores: 1,
    maxMonthlyAdSpend: 0,
    maxAIUsage: 78,
    maxCreativeGenerations: 2,
    maxLandingPageBuilds: 100,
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
  mode: 'autopilot',
};

const STARTER: Entitlements = {
  ...PRO,
  plan: 'starter',
  plan_name: 'Starter',
  status: null,
  source: 'default',
  capabilities: [
    'AI_ADVISOR',
    'CAMPAIGN_PLANNING',
    'GOOGLE_ADS_ANALYSIS',
    'SHOPIFY_INTELLIGENCE',
    'RECOMMENDATIONS',
  ],
  limits: { ...PRO.limits, maxCreativeGenerations: 0, maxLandingPageBuilds: 0 },
};

function renderCard(as: MeResponse = owner) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CurrentUserContext.Provider value={as}>
        <PlanUsageCard />
      </CurrentUserContext.Provider>
    </QueryClientProvider>,
  );
}

function meterRow(label: string) {
  return screen.getAllByText(label)[0]!.closest('li')!;
}

beforeEach(() => {
  getEntitlements.mockReset().mockResolvedValue(PRO);
  getBilling.mockReset().mockResolvedValue(NO_BILLING);
  startCheckout.mockReset();
  openBillingPortal.mockReset();
});

describe('PlanUsageCard', () => {
  it('shows the plan, what is used of each limit, and when usage resets', async () => {
    renderCard();
    expect(await screen.findByText('Pro')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText(/resets Dec 1, 2026/)).toBeInTheDocument();
    expect(within(meterRow('AI requests')).getByText('78 of 5,000')).toBeInTheDocument();
    expect(within(meterRow('Team members')).getByText('1 of 10')).toBeInTheDocument();
    expect(screen.getByText('Up to $100,000.00')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'AI requests' })).toHaveAttribute(
      'aria-valuenow',
      '78',
    );
  });

  it('grows each usage bar in from empty, coloured from green to red by how much is used', async () => {
    renderCard();
    const fill = (await screen.findByRole('meter', { name: 'AI requests' })).querySelector(
      ':scope > div > div',
    ) as HTMLElement;

    // 78 of 5,000 is about 2% used: nearly all green.
    expect(fill).toHaveClass('bg-(--bar-fill)');
    expect(fill.style.getPropertyValue('--bar-fill')).toBe(usageColor(78, 5000));
    await waitFor(() => expect(fill.style.width).toBe(`${(78 / 5000) * 100}%`));
  });

  it('blends a usage colour from the green end to the warning red', () => {
    expect(usageColor(0, 100)).toBe('color-mix(in oklch, var(--destructive) 0%, var(--meter-low))');
    expect(usageColor(50, 100)).toBe(
      'color-mix(in oklch, var(--destructive) 50%, var(--meter-low))',
    );
    expect(usageColor(100, 100)).toBe(
      'color-mix(in oklch, var(--destructive) 100%, var(--meter-low))',
    );
    // Over the limit is still all red, never past it.
    expect(usageColor(250, 100)).toBe(usageColor(100, 100));
  });

  it('marks a limit that has been reached', async () => {
    renderCard();
    const figure = await screen.findByText('100 of 100');
    expect(figure).toHaveClass('text-destructive');
  });

  it('never lists features AdNest has not built, even when the plan includes them', async () => {
    renderCard();
    await screen.findByText('Pro');
    expect(screen.getByText('Landing pages')).toBeInTheDocument();
    // Autopilot is built now and listed; Merchant Center is not built.
    expect(screen.getByText(/Autopilot: routine budget changes/)).toBeInTheDocument();
    expect(screen.queryByText(/Merchant Center/)).toBeNull();
    expect(screen.queryByText('Not in your plan')).toBeNull();
  });

  it('shows what the default plan leaves out', async () => {
    getEntitlements.mockResolvedValue(STARTER);
    renderCard();
    expect(await screen.findByText('Starter')).toBeInTheDocument();
    expect(screen.queryByText('Active')).toBeNull();
    const missing = screen.getByRole('heading', { name: 'Not in your plan' }).parentElement!;
    expect(within(missing).getByText('Applying approved changes in Google Ads')).toBeVisible();
    expect(within(missing).getByText('Ad ideas')).toBeVisible();
    expect(within(meterRow('Ad idea batches')).getByText('Not in your plan')).toBeVisible();
    expect(screen.queryByRole('meter', { name: 'Ad idea batches' })).toBeNull();
  });

  it('says plainly when the subscription is not active, and names a scheduled change', async () => {
    getEntitlements.mockResolvedValue({
      ...PRO,
      active: false,
      status: 'suspended',
      capabilities: [],
      scheduled_change: { plan: 'growth', effective_at: '2026-12-15T00:00:00.000Z' },
    });
    renderCard();
    expect(await screen.findByText('Suspended')).toBeInTheDocument();
    expect(screen.getByText(/subscription is not active/)).toBeInTheDocument();
    expect(screen.getByText(/Changes to Growth on Dec 15, 2026/)).toBeInTheDocument();
    expect(screen.getByText('Nothing at the moment.')).toBeInTheDocument();
  });

  it('shows an error with a retry when the plan cannot be loaded', async () => {
    getEntitlements.mockRejectedValue(new Error('Network down'));
    renderCard();
    expect(await screen.findByText(/Network down/)).toBeInTheDocument();
  });

  it('says when the organization is over a limit and when ad spend passes the plan', async () => {
    getEntitlements.mockResolvedValue({
      ...PRO,
      over_limit: ['maxTeamMembers'],
      ad_spend: { micros: 120_000_000_000, currency: 'USD', over_plan: true },
    });
    renderCard();
    expect(await screen.findByText(/more team members than your plan allows/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing was removed/)).toBeInTheDocument();
    expect(screen.getByText('$120,000.00')).toBeInTheDocument();
    expect(screen.getByText(/never pauses them/)).toBeInTheDocument();
  });

  describe('billing', () => {
    const assign = vi.fn();
    beforeEach(() => {
      assign.mockReset();
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...window.location, assign, search: '' },
      });
    });

    it('lets an owner without a subscription subscribe through Stripe', async () => {
      getBilling.mockResolvedValue({
        enabled: true,
        plans: ['starter', 'growth', 'pro'],
        can_manage: false,
        has_subscription: false,
      });
      startCheckout.mockResolvedValue({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
      renderCard();
      fireEvent.click(await screen.findByRole('button', { name: 'Subscribe to Growth' }));
      await vi.waitFor(() => expect(startCheckout).toHaveBeenCalledWith('growth', undefined));
      await vi.waitFor(() =>
        expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'),
      );
      expect(screen.queryByRole('button', { name: 'Manage billing' })).toBeNull();
    });

    it('sends an owner with a subscription to the billing portal', async () => {
      getBilling.mockResolvedValue({
        enabled: true,
        plans: ['starter', 'growth'],
        can_manage: true,
        has_subscription: true,
      });
      openBillingPortal.mockResolvedValue({ url: 'https://billing.stripe.com/p/session/test_1' });
      renderCard();
      fireEvent.click(await screen.findByRole('button', { name: 'Manage billing' }));
      await vi.waitFor(() =>
        expect(assign).toHaveBeenCalledWith('https://billing.stripe.com/p/session/test_1'),
      );
      expect(screen.queryByRole('button', { name: /Subscribe to/ })).toBeNull();
    });

    it('shows the API refusal instead of leaving the page', async () => {
      getBilling.mockResolvedValue({
        enabled: true,
        plans: ['growth'],
        can_manage: false,
        has_subscription: false,
      });
      startCheckout.mockRejectedValue(new Error('You already have a subscription.'));
      renderCard();
      fireEvent.click(await screen.findByRole('button', { name: 'Subscribe to Growth' }));
      expect(await screen.findByText('You already have a subscription.')).toBeInTheDocument();
      expect(assign).not.toHaveBeenCalled();
    });

    it('offers members and servers without billing only a way to get in touch', async () => {
      getBilling.mockResolvedValue({
        enabled: true,
        plans: ['growth'],
        can_manage: true,
        has_subscription: false,
      });
      renderCard(member);
      expect(await screen.findByText(/To change your plan/)).toBeInTheDocument();
      expect(screen.queryByRole('button')).toBeNull();
    });
  });

  it('has a label decision for every capability', () => {
    expect(Object.keys(FEATURE_LABELS).sort()).toEqual([...CAPABILITIES].sort());
  });
});
