import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Opportunities, Opportunity } from '@adnest/shared';
import { OpportunityRadarCard } from '@/components/OpportunityRadar';
import type * as ApiModule from '@/lib/api';

const getOpportunities = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, getOpportunities } } };
});

const opportunity = (overrides: Partial<Opportunity> = {}): Opportunity => ({
  id: 'audit:wasted_search_terms:a',
  type: 'search_term_waste',
  title: '4 searches cost $40.00 in "Shoes" without a conversion',
  business_impact: '$40.00 spent over the last 30 days with no sale or lead to show for it.',
  amount_micros: 40_000_000,
  currency: 'USD',
  impact_level: 'medium',
  confidence: 'high',
  urgency: 'soon',
  explanation: 'People searched for things like "free shoes".',
  evidence: [{ label: 'free shoes', value: '4 clicks, $8.00' }],
  recommended_action: 'Propose the searches that do not fit your business as negative keywords.',
  campaign_id: 'a',
  requires_approval: true,
  source: 'audit',
  review: 'approvals',
  proposals: [],
  ...overrides,
});
const answer = (list: Opportunity[], has_google_ads = true): Opportunities => ({
  generated_at: '2026-12-15T10:00:00.000Z',
  has_google_ads,
  data_note: null,
  opportunities: list,
});

const show = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <OpportunityRadarCard />
      </QueryClientProvider>
    </MemoryRouter>,
  );

describe('Opportunity Radar', () => {
  beforeEach(() => getOpportunities.mockReset());

  it('places each opportunity on the scope and opens it in full', async () => {
    getOpportunities.mockResolvedValue(
      answer([
        opportunity(),
        opportunity({
          id: 'audit:tracking_not_set_up:account',
          type: 'tracking_problem',
          title: 'Conversion tracking is not set up',
          requires_approval: false,
          urgency: 'now',
        }),
      ]),
    );
    show();
    const scope = await screen.findByRole('group', { name: 'Opportunity Radar: 2 found' });
    expect(within(scope).getAllByRole('button')).toHaveLength(2);

    fireEvent.click(
      within(scope).getByRole('button', {
        name: 'Wasted searches: 4 searches cost $40.00 in "Shoes" without a conversion',
      }),
    );
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('free shoes')).toBeInTheDocument();
    expect(within(sheet).getByText('$40.00')).toBeInTheDocument();
    expect(within(sheet).getByText(/negative keywords/)).toBeInTheDocument();
    expect(within(sheet).getByText(/Not proposed yet/)).toBeInTheDocument();
  });

  it('says when nothing is found, and when Google Ads is not connected', async () => {
    getOpportunities.mockResolvedValue(answer([]));
    const { unmount } = show();
    expect(await screen.findByText(/Nothing spotted right now/)).toBeInTheDocument();
    unmount();

    getOpportunities.mockResolvedValue(answer([], false));
    show();
    expect(await screen.findByText(/Connect Google Ads/)).toBeInTheDocument();
  });
});
