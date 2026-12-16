import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusinessProfileResponse, MeResponse, Profile } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { BusinessProfileCard } from '@/components/BusinessProfileCard';
import type * as ApiModule from '@/lib/api';

const org = vi.hoisted(() => ({
  getBusinessProfile: vi.fn(),
  updateBusinessProfile: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, ...org } } };
});

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const person = (orgRole: Profile['org_role']): MeResponse => ({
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

const EMPTY: BusinessProfileResponse = {
  profile: {
    organization_id: ORG_ID,
    business_type: null,
    industry: null,
    website: null,
    website_text: null,
    website_read_at: null,
    offering: null,
    target_customer: null,
    primary_goal: null,
    conversion_definition: null,
    locations_served: [],
    currency: 'USD',
    monthly_ad_budget_micros: null,
    average_order_value_micros: null,
    gross_margin_pct: null,
    customer_lifetime_value_micros: null,
    seasonality: null,
    competitors: [],
    updated_by: null,
    updated_at: null,
  },
  from_store: {
    currency: 'USD',
    period: { from: '2026-10-30', to: '2026-11-28' },
    orders: 4,
    average_order_value_micros: 50_000_000,
    gross_margin_pct: 40,
  },
  missing: [
    { field: 'primary_goal', why: 'The goal decides what counts as a result.' },
    { field: 'monthly_ad_budget_micros', why: 'Budgets depend on it.' },
  ],
};

function renderAs(me: MeResponse) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CurrentUserContext.Provider value={me}>
        <BusinessProfileCard />
      </CurrentUserContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  org.getBusinessProfile.mockReset().mockResolvedValue(EMPTY);
  org.updateBusinessProfile.mockReset().mockImplementation(async () => EMPTY);
});

describe('BusinessProfileCard', () => {
  it('shows an owner what is missing and what the store already shows', async () => {
    renderAs(person('owner'));
    expect(await screen.findByText('2 answers would improve AdNest’s advice')).toBeInTheDocument();
    expect(screen.getByText('Your main goal')).toBeInTheDocument();
    expect(screen.getByText(/Your store shows \$50\.00/)).toBeInTheDocument();
    expect(screen.getByText(/Your store’s costs show 40%/)).toBeInTheDocument();
  });

  it('saves typed amounts as micros and places one per line', async () => {
    renderAs(person('owner'));
    fireEvent.change(await screen.findByLabelText('Monthly ad budget'), {
      target: { value: '2,000.50' },
    });
    fireEvent.change(screen.getByLabelText(/Where you sell or serve/), {
      target: { value: 'San Diego, CA\n\n  Los Angeles, CA ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save business profile' }));
    await waitFor(() => expect(org.updateBusinessProfile).toHaveBeenCalledTimes(1));
    expect(org.updateBusinessProfile.mock.calls[0]![0]).toMatchObject({
      monthly_ad_budget_micros: 2_000_500_000,
      locations_served: ['San Diego, CA', 'Los Angeles, CA'],
      business_type: null,
      industry: null,
    });
  });

  it('refuses an amount that is not money, without sending anything', async () => {
    renderAs(person('owner'));
    fireEvent.change(await screen.findByLabelText('Monthly ad budget'), {
      target: { value: 'lots' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save business profile' }));
    expect(await screen.findByText('Enter an amount like 1500 or 1500.50')).toBeInTheDocument();
    expect(org.updateBusinessProfile).not.toHaveBeenCalled();
  });

  it('keeps optional answers folded, and opens them when one needs fixing', async () => {
    renderAs(person('owner'));
    const more = (await screen.findByText('More about your business (optional)')).closest(
      'details',
    )!;
    expect(more).not.toHaveAttribute('open');
    fireEvent.change(screen.getByLabelText('Average order value'), {
      target: { value: 'lots' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save business profile' }));
    expect(await screen.findByText('Enter an amount like 1500 or 1500.50')).toBeInTheDocument();
    expect(more).toHaveAttribute('open');
    expect(org.updateBusinessProfile).not.toHaveBeenCalled();
  });

  it('shows a member the answers without a form', async () => {
    renderAs(person('member'));
    expect(
      await screen.findByText(
        'Only an owner of your organization can change the business profile.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save business profile' })).toBeNull();
  });
});
