import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditLogEntry, BudgetSettings, MeResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { ApiError } from '@/lib/api';
import type * as ApiModule from '@/lib/api';
import { formatMoney, inputToMicros, microsToInput } from '@/lib/money';
import { ActivityPage } from '@/pages/customer/ActivityPage';
import { BudgetPage } from '@/pages/customer/BudgetPage';

const org = vi.hoisted(() => ({
  getBudget: vi.fn(),
  updateBudget: vi.fn(),
  listMembers: vi.fn(),
  listActivity: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org } };
});

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const owner: MeResponse = {
  user: {
    id: USER_ID,
    organization_id: ORG_ID,
    email: 'me@example.com',
    full_name: 'Me Myself',
    role: 'customer',
    org_role: 'owner',
    disabled_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  organization: { id: ORG_ID, name: 'Org A', created_at: '2026-01-01T00:00:00.000Z' },
};
const member: MeResponse = { ...owner, user: { ...owner.user, org_role: 'member' } };

const UNSET: BudgetSettings = {
  organization_id: ORG_ID,
  currency: 'USD',
  monthly_budget_micros: null,
  daily_cap_micros: null,
  alert_thresholds: [],
  updated_by: null,
  updated_at: null,
};
const SAVED: BudgetSettings = {
  ...UNSET,
  monthly_budget_micros: 3_000_000_000,
  daily_cap_micros: 150_500_000,
  alert_thresholds: [50, 90],
  updated_by: USER_ID,
  updated_at: '2026-05-01T00:00:00.000Z',
};

function renderAs(as: MeResponse, ui: React.ReactNode = <BudgetPage />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CurrentUserContext.Provider value={as}>{ui}</CurrentUserContext.Provider>
    </QueryClientProvider>,
  );
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save budget' }));

beforeEach(() => {
  org.getBudget.mockReset().mockResolvedValue(UNSET);
  org.updateBudget.mockReset().mockImplementation(async (input) => ({ ...SAVED, ...input }));
  org.listMembers.mockReset().mockResolvedValue({ data: [owner.user], total: 1 });
  org.listActivity.mockReset();
});

describe('money helpers', () => {
  it('turns typed amounts into exact micros', () => {
    expect(inputToMicros('1500')).toBe(1_500_000_000);
    expect(inputToMicros(' 1,500.5 ')).toBe(1_500_500_000);
    expect(inputToMicros('0.29')).toBe(290_000);
    expect(inputToMicros('')).toBeNull();
    for (const bad of ['abc', '-5', '1.999', '1.2.3', '$10']) {
      expect(inputToMicros(bad)).toBeNaN();
    }
  });

  it('shows saved amounts the way they were typed', () => {
    expect(microsToInput(null)).toBe('');
    expect(microsToInput(3_000_000_000)).toBe('3000');
    expect(microsToInput(150_500_000)).toBe('150.50');
    expect(formatMoney(3_000_000_000, 'USD')).toContain('3,000');
  });
});

describe('BudgetPage as an owner', () => {
  it('fills the form with the saved budget', async () => {
    org.getBudget.mockResolvedValue(SAVED);
    renderAs(owner);

    expect(await screen.findByLabelText('Monthly budget')).toHaveValue('3000');
    expect(screen.getByLabelText('Daily cap')).toHaveValue('150.50');
    expect(screen.getByLabelText('50%')).toBeChecked();
    expect(screen.getByLabelText('75%')).not.toBeChecked();
    expect(screen.getByLabelText('90%')).toBeChecked();
    expect(screen.getByText(/Last changed/)).toBeInTheDocument();
  });

  it('saves amounts as micros along with the chosen alert levels', async () => {
    renderAs(owner);
    await screen.findByLabelText('Monthly budget');

    type('Monthly budget', '2,500');
    type('Daily cap', '99.99');
    fireEvent.click(screen.getByLabelText('75%'));
    save();

    await waitFor(() => expect(org.updateBudget).toHaveBeenCalledTimes(1));
    expect(org.updateBudget).toHaveBeenCalledWith({
      currency: 'USD',
      monthly_budget_micros: 2_500_000_000,
      daily_cap_micros: 99_990_000,
      alert_thresholds: [75],
    });
  });

  it('clearing the monthly budget also clears the alert levels', async () => {
    org.getBudget.mockResolvedValue(SAVED);
    renderAs(owner);
    await screen.findByLabelText('Monthly budget');

    type('Monthly budget', '');
    type('Daily cap', '');
    expect(screen.getByText('Set a monthly budget to choose alert levels.')).toBeInTheDocument();
    save();

    await waitFor(() => expect(org.updateBudget).toHaveBeenCalledTimes(1));
    expect(org.updateBudget).toHaveBeenCalledWith({
      currency: 'USD',
      monthly_budget_micros: null,
      daily_cap_micros: null,
      alert_thresholds: [],
    });
  });

  it('refuses a daily cap above the monthly budget without calling the API', async () => {
    renderAs(owner);
    await screen.findByLabelText('Monthly budget');

    type('Monthly budget', '100');
    type('Daily cap', '200');
    save();

    expect(
      await screen.findByText('The daily cap cannot be higher than the monthly budget'),
    ).toBeInTheDocument();
    expect(org.updateBudget).not.toHaveBeenCalled();
  });

  it.each([
    ['abc', 'Enter an amount like 1500 or 1500.50'],
    ['0', 'Enter an amount greater than zero'],
    ['999999999999', 'That amount is too large'],
  ])('refuses "%s" as an amount', async (value, message) => {
    renderAs(owner);
    await screen.findByLabelText('Monthly budget');

    type('Monthly budget', value);
    save();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(org.updateBudget).not.toHaveBeenCalled();
  });

  it('shows the API error when saving is refused', async () => {
    org.updateBudget.mockRejectedValue(
      new ApiError(403, 'forbidden', 'Only an owner of this organization can do that'),
    );
    renderAs(owner);
    await screen.findByLabelText('Monthly budget');

    type('Monthly budget', '100');
    save();

    expect(
      await screen.findByText('Only an owner of this organization can do that'),
    ).toBeInTheDocument();
  });
});

describe('BudgetPage as a member', () => {
  it('shows the budget read-only, with no way to save', async () => {
    org.getBudget.mockResolvedValue(SAVED);
    renderAs(member);

    expect(await screen.findByText(/3,000/)).toBeInTheDocument();
    expect(screen.getByText('50%, 90%')).toBeInTheDocument();
    expect(screen.getByText(/Only an owner of your organization/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save budget' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Monthly budget')).not.toBeInTheDocument();
  });

  it('says "No limit" when nothing has been set', async () => {
    renderAs(member);
    expect(await screen.findAllByText('No limit')).toHaveLength(2);
    expect(screen.getByText('None')).toBeInTheDocument();
  });
});

describe('BudgetPage states', () => {
  it('shows an error state when the budget cannot be loaded', async () => {
    org.getBudget.mockRejectedValue(new ApiError(500, 'internal_error', 'Server is down'));
    renderAs(owner);
    expect(await screen.findByText('Server is down')).toBeInTheDocument();
  });
});

describe('budget changes on the Activity page', () => {
  it('names the settings that changed', async () => {
    const entry: AuditLogEntry = {
      id: '00000000-0000-4000-8000-000000000001',
      organization_id: ORG_ID,
      actor_id: USER_ID,
      action: 'budget.updated',
      target_type: 'budget',
      target_id: ORG_ID,
      metadata: {
        from: { currency: 'USD', monthly_budget_micros: null, alert_thresholds: [] },
        to: { currency: 'USD', monthly_budget_micros: 1_000_000_000, alert_thresholds: [50] },
      },
      created_at: '2026-03-01T10:00:00.000Z',
    };
    org.listActivity.mockResolvedValue({ data: [entry], total: 1 });
    renderAs(owner, <ActivityPage />);

    expect(await screen.findByText('Budget changed')).toBeInTheDocument();
    expect(screen.getByText('Monthly budget, alert levels')).toBeInTheDocument();
  });
});
