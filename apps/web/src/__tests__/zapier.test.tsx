import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse, Profile, ZapierStatus } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { ZapierCard } from '@/components/ZapierCard';
import type * as ApiModule from '@/lib/api';

const org = vi.hoisted(() => ({
  getZapierStatus: vi.fn(),
  revokeZapierGrant: vi.fn(),
  disconnectZapier: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, ...org } } };
});

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const GRANT_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_GRANT_ID = '33333333-3333-4333-8333-333333333333';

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

const NOT_CONNECTED: ZapierStatus = {
  connected: false,
  grants: [],
  oauth_available: true,
  last_event_at: null,
  summary: { days: 30, total: 0, rows: [] },
};

const CONNECTED: ZapierStatus = {
  ...NOT_CONNECTED,
  connected: true,
  grants: [
    {
      id: GRANT_ID,
      client_name: 'Zapier',
      authorized_by_name: 'Olive Owner',
      scopes: ['events:write', 'events:read'],
      created_at: '2026-12-01T10:00:00.000Z',
      last_used_at: null,
    },
  ],
  last_event_at: '2026-12-02T15:30:00.000Z',
  summary: {
    days: 30,
    total: 15,
    rows: [
      {
        type: 'sale',
        currency: 'USD',
        count: 12,
        amount_micros: 1_234_000_000,
        attributed_to_campaign: 5,
        unattributed: 4,
      },
      {
        type: 'lead',
        currency: null,
        count: 3,
        amount_micros: null,
        attributed_to_campaign: 0,
        unattributed: 3,
      },
    ],
  },
};

const TWO_CONNECTIONS: ZapierStatus = {
  ...CONNECTED,
  grants: [
    ...CONNECTED.grants,
    {
      id: OTHER_GRANT_ID,
      client_name: 'Zapier',
      authorized_by_name: null,
      scopes: ['events:write', 'events:read'],
      created_at: '2026-11-20T10:00:00.000Z',
      last_used_at: '2026-12-02T15:30:00.000Z',
    },
  ],
};

function renderAs(me: MeResponse) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CurrentUserContext.Provider value={me}>
        <ZapierCard />
      </CurrentUserContext.Provider>
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  org.getZapierStatus.mockReset().mockResolvedValue(CONNECTED);
  org.revokeZapierGrant.mockReset().mockResolvedValue(undefined);
  org.disconnectZapier.mockReset().mockResolvedValue(undefined);
});

describe('ZapierCard', () => {
  it('shows an owner that nothing is connected, with how to connect and no key anywhere', async () => {
    org.getZapierStatus.mockResolvedValue(NOT_CONNECTED);
    renderAs(person('owner'));
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(screen.getByText('No events yet.')).toBeInTheDocument();
    expect(screen.getByText('Nothing in the last 30 days.')).toBeInTheDocument();

    expect(screen.getByText('In Zapier, add an AdNest step to a Zap.')).toBeInTheDocument();
    expect(screen.getByText('Choose “Connect a new account”.')).toBeInTheDocument();
    expect(screen.getByText('Sign in to AdNest and press Allow.')).toBeInTheDocument();
    expect(screen.getByText(/never shares a password or key with Zapier/)).toBeInTheDocument();
    expect(screen.getByText(/it can never approve or change campaigns/)).toBeInTheDocument();
    expect(screen.getByText(/you need an invitation from AdNest/)).toBeInTheDocument();

    // Nothing to end, and nothing about API keys.
    expect(screen.queryByRole('button', { name: /Disconnect/ })).toBeNull();
    expect(screen.queryByText(/API key/i)).toBeNull();
    expect(screen.queryByText(/not switched on/)).toBeNull();
  });

  it('shows the connection, the last event and what arrived, with where it came from', async () => {
    renderAs(person('owner'));
    expect(await screen.findByText('Connected')).toBeInTheDocument();
    expect(screen.getByText(/^Last event received /)).toBeInTheDocument();

    expect(screen.getByText('Zapier, allowed by Olive Owner')).toBeInTheDocument();
    expect(screen.getByText(/^Allowed .* · not used yet$/)).toBeInTheDocument();

    const sales = screen.getByText('Sales: 12, $1,234.00').closest('li')!;
    expect(
      within(sales).getByText(
        '5 tied to a campaign · 4 with no attribution · 3 with a click ID or UTM tags only',
      ),
    ).toBeInTheDocument();
    const leads = screen.getByText('Leads: 3').closest('li')!;
    expect(
      within(leads).getByText('0 tied to a campaign · 3 with no attribution'),
    ).toBeInTheDocument();
    expect(screen.getByText(/exactly as it was sent, and never guesses/)).toBeInTheDocument();

    // One connection: no "Disconnect all".
    expect(screen.queryByRole('button', { name: 'Disconnect all' })).toBeNull();
  });

  it('says when connecting from Zapier is not switched on for this server', async () => {
    org.getZapierStatus.mockResolvedValue({ ...NOT_CONNECTED, oauth_available: false });
    renderAs(person('owner'));
    expect(
      await screen.findByText('Connecting from Zapier is not switched on for this server yet.'),
    ).toBeInTheDocument();
  });

  it('shows a member everything, without controls', async () => {
    org.getZapierStatus.mockResolvedValue(TWO_CONNECTIONS);
    renderAs(person('member'));
    expect(await screen.findByText('Zapier, allowed by Olive Owner')).toBeInTheDocument();
    expect(screen.getByText('Sales: 12, $1,234.00')).toBeInTheDocument();
    expect(
      screen.getByText('Only an owner of your organization can connect or disconnect Zapier.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Disconnect/ })).toBeNull();
  });

  it('asks before ending one connection', async () => {
    renderAs(person('owner'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Disconnect Zapier, allowed by Olive Owner' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('End this Zapier connection?')).toBeInTheDocument();
    expect(within(dialog).getByText(/What AdNest already received is kept/)).toBeInTheDocument();
    expect(org.revokeZapierGrant).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(org.revokeZapierGrant).toHaveBeenCalledWith(GRANT_ID));
    expect(org.disconnectZapier).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('does nothing when the confirmation is cancelled', async () => {
    renderAs(person('owner'));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Disconnect Zapier, allowed by Olive Owner' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(org.revokeZapierGrant).not.toHaveBeenCalled();
    expect(org.disconnectZapier).not.toHaveBeenCalled();
  });

  it('ends every connection with "Disconnect all", after asking', async () => {
    org.getZapierStatus.mockResolvedValue(TWO_CONNECTIONS);
    renderAs(person('owner'));
    // The second connection has no name to show for who allowed it.
    expect(await screen.findByRole('button', { name: 'Disconnect Zapier' })).toBeInTheDocument();
    expect(screen.getByText(/^Allowed .* · last used /)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect all' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Disconnect Zapier?')).toBeInTheDocument();
    expect(org.disconnectZapier).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect all' }));
    await waitFor(() => expect(org.disconnectZapier).toHaveBeenCalledTimes(1));
    expect(org.revokeZapierGrant).not.toHaveBeenCalled();
  });
});
