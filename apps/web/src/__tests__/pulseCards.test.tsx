import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pulse } from '@adnest/shared';
import { CampaignHealthCard, PulseCard } from '@/components/PulseCards';
import type * as ApiModule from '@/lib/api';

const getPulse = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, getPulse } } };
});

const pulse = (overrides: Partial<Pulse> = {}): Pulse => ({
  generated_at: '2026-12-15T10:00:00.000Z',
  has_google_ads: true,
  includes_samples: false,
  currency: 'USD',
  doing: {
    verdict: 'better',
    headline: 'Last week your ads brought 10 sales or leads for $100.00.',
    this_week: null,
    last_week: null,
  },
  changed: [],
  worked: [],
  attention: [],
  recommending: [],
  tracking: { status: 'working', detail: 'Google Ads recorded 12 sales or leads.' },
  campaigns: { running: 2, paused: 1, not_serving: 0 },
  approvals_waiting: 0,
  recent_actions: [],
  ...overrides,
});

const show = (ui: React.ReactNode) =>
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        {ui}
      </QueryClientProvider>
    </MemoryRouter>,
  );

beforeEach(() => getPulse.mockReset());

describe('the Pulse on the Overview', () => {
  it('answers the six questions in plain words and links each item to where it is dealt with', async () => {
    getPulse.mockResolvedValue(
      pulse({
        attention: [
          {
            kind: 'sync_failed',
            severity: 'urgent',
            title: 'The last Shopify sync failed',
            detail: 'Shopify could not be reached.',
            review: 'connections',
          },
        ],
        recommending: [
          {
            tone: 'warning',
            title: 'Conversion tracking is not set up',
            detail: null,
            review: 'campaigns',
            campaign_id: null,
          },
        ],
        approvals_waiting: 2,
      }),
    );
    show(<PulseCard />);

    expect(await screen.findByText('Going well')).toBeInTheDocument();
    expect(screen.getByText(/10 sales or leads for \$100\.00/)).toBeInTheDocument();
    expect(screen.getByText('Shopify could not be reached.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'The last Shopify sync failed' })).toHaveAttribute(
      'href',
      '/settings/connections',
    );
    expect(screen.getByRole('link', { name: 'Conversion tracking is not set up' })).toHaveAttribute(
      'href',
      '/app/campaigns',
    );
    expect(
      screen.getByRole('link', { name: '2 changes are waiting for your decision' }),
    ).toHaveAttribute('href', '/app/campaigns?view=waiting');
    expect(screen.getByText('No big moves since the week before.')).toBeInTheDocument();
  });

  it('shows campaign health without inventing anything', async () => {
    getPulse.mockResolvedValue(pulse());
    show(<CampaignHealthCard />);
    expect(await screen.findByText('Not showing')).toBeInTheDocument();
    expect(screen.getByText('Google Ads recorded 12 sales or leads.')).toBeInTheDocument();
  });
});
