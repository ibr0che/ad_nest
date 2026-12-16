import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BusinessProfile,
  BusinessProfileResponse,
  MeResponse,
  UpdateBusinessProfileInput,
} from '@adnest/shared';
import { AuthContext, type AuthContextValue } from '@/auth/AuthContext';
import { RequireAuth, RequireRole } from '@/auth/guards';
import { RequireBusinessSetup } from '@/auth/RequireBusinessSetup';
import { ApiError } from '@/lib/api';
import type * as ApiModule from '@/lib/api';
import { BusinessSetupPage } from '@/pages/onboarding/BusinessSetupPage';

const calls = vi.hoisted(() => ({
  getMe: vi.fn(),
  getBusinessProfile: vi.fn(),
  updateBusinessProfile: vi.fn(),
  completeBusinessSetup: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  const { getMe, ...org } = calls;
  return { ...actual, api: { ...actual.api, getMe, org: { ...actual.api.org, ...org } } };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DONE_AT = '2026-12-15T10:00:00.000Z';

function me(orgRole: 'owner' | 'member', completedAt: string | null): MeResponse {
  return {
    user: {
      id: USER_ID,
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
      business_setup_completed_at: completedAt,
    },
  };
}

const EMPTY: BusinessProfile = {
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
};
const response = (profile: BusinessProfile): BusinessProfileResponse => ({
  profile,
  from_store: null,
  missing: [],
});

const auth: AuthContextValue = {
  status: 'signedIn',
  session: { user: { id: USER_ID } } as Session,
  signOut: async () => {},
};

function Where() {
  return <p>at {useLocation().pathname}</p>;
}

/** A cut-down copy of the real route tree: /app behind the gate, /welcome beside it. */
function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        element: <RequireAuth />,
        children: [
          {
            element: <RequireRole role="customer" />,
            children: [
              { path: '/welcome', element: <BusinessSetupPage /> },
              {
                path: '/app',
                element: <RequireBusinessSetup />,
                children: [
                  { index: true, element: <Where /> },
                  { path: '*', element: <Where /> },
                ],
              },
            ],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const putBody = (n: number) =>
  calls.updateBusinessProfile.mock.calls[n]![0] as UpdateBusinessProfileInput;
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  calls.getMe.mockReset().mockResolvedValue(me('owner', null));
  calls.getBusinessProfile.mockReset().mockResolvedValue(response(EMPTY));
  // The API answers with what it saved.
  calls.updateBusinessProfile
    .mockReset()
    .mockImplementation(async (body: UpdateBusinessProfileInput) =>
      response({ ...EMPTY, ...body, updated_at: new Date().toISOString() }),
    );
  calls.completeBusinessSetup.mockReset().mockImplementation(async () => {
    calls.getMe.mockResolvedValue(me('owner', DONE_AT));
    return me('owner', DONE_AT).organization;
  });
});

describe('the business setup gate', () => {
  it('sends an owner who has not finished from any app page to the tutorial', async () => {
    renderAt('/app/campaigns');
    expect(await screen.findByText('Step 1 of 7')).toBeInTheDocument();
  });

  it('lets a member into the app without the tutorial', async () => {
    calls.getMe.mockResolvedValue(me('member', null));
    renderAt('/app/campaigns');
    expect(await screen.findByText('at /app/campaigns')).toBeInTheDocument();
    expect(screen.queryByText(/Step \d of 7/)).not.toBeInTheDocument();
  });

  it('sends a member who opens /welcome to the app', async () => {
    calls.getMe.mockResolvedValue(me('member', null));
    renderAt('/welcome');
    expect(await screen.findByText('at /app')).toBeInTheDocument();
  });

  it('sends someone whose organization is done from /welcome to the app', async () => {
    calls.getMe.mockResolvedValue(me('owner', DONE_AT));
    renderAt('/welcome');
    expect(await screen.findByText('at /app')).toBeInTheDocument();
  });

  it('keeps Sign out and Settings reachable from the tutorial', async () => {
    renderAt('/welcome');
    expect(await screen.findByText('Step 1 of 7')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  });
});

describe('the business setup tutorial', () => {
  it('saves a step on Next and moves on', async () => {
    renderAt('/welcome');
    fireEvent.change(await screen.findByLabelText('Industry'), { target: { value: 'Roofing' } });
    next();
    expect(await screen.findByText('Step 2 of 7')).toBeInTheDocument();
    expect(calls.updateBusinessProfile).toHaveBeenCalledTimes(1);
    expect(putBody(0)).toMatchObject({ industry: 'Roofing' });
  });

  it('resumes at the first step with no saved answers', async () => {
    calls.getBusinessProfile.mockResolvedValue(
      response({ ...EMPTY, business_type: 'online_store', industry: 'Skincare' }),
    );
    renderAt('/welcome');
    expect(await screen.findByText('Step 2 of 7')).toBeInTheDocument();
  });

  it('forgets what was typed in a skipped step', async () => {
    calls.getBusinessProfile.mockResolvedValue(
      response({ ...EMPTY, business_type: 'online_store', industry: 'Skincare' }),
    );
    renderAt('/welcome');
    fireEvent.change(await screen.findByLabelText('Website'), {
      target: { value: 'https://example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Skip, doesn’t apply' }));
    expect(await screen.findByText('Step 3 of 7')).toBeInTheDocument();
    expect(calls.updateBusinessProfile).not.toHaveBeenCalled();
    next();
    await waitFor(() => expect(calls.updateBusinessProfile).toHaveBeenCalledTimes(1));
    expect(putBody(0)).toMatchObject({ website: null, industry: 'Skincare' });
  });

  it('keeps earlier answers in every later save', async () => {
    renderAt('/welcome');
    fireEvent.change(await screen.findByLabelText('Industry'), { target: { value: 'Roofing' } });
    next();
    await screen.findByText('Step 2 of 7');
    next();
    await screen.findByText('Step 3 of 7');
    fireEvent.change(screen.getByLabelText('What you sell'), { target: { value: 'Roof repair' } });
    next();
    await screen.findByText('Step 4 of 7');
    expect(calls.updateBusinessProfile).toHaveBeenCalledTimes(3);
    expect(putBody(2)).toMatchObject({ industry: 'Roofing', offering: 'Roof repair' });
  });

  it('stays on the step and shows the message when the save fails', async () => {
    calls.updateBusinessProfile.mockRejectedValue(
      new ApiError(500, 'internal_error', 'Could not save the business profile'),
    );
    renderAt('/welcome');
    fireEvent.change(await screen.findByLabelText('Industry'), { target: { value: 'Roofing' } });
    next();
    expect(await screen.findByText('Could not save the business profile')).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 7')).toBeInTheDocument();
  });

  it('finishes: saves, marks the organization done and opens the app', async () => {
    renderAt('/welcome');
    await screen.findByText('Step 1 of 7');
    for (let step = 2; step <= 7; step += 1) {
      next();
      await screen.findByText(`Step ${step} of 7`);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(await screen.findByText('at /app')).toBeInTheDocument();
    expect(calls.updateBusinessProfile).toHaveBeenCalledTimes(7);
    expect(calls.completeBusinessSetup).toHaveBeenCalledTimes(1);
  });
});
