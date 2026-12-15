import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompetitiveMap, CompetitiveOpportunity } from '@adnest/shared';
import { CompetitiveMapCard } from '@/components/CompetitiveMap';
import type * as ApiModule from '@/lib/api';

const getCompetitiveMap = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, getCompetitiveMap } } };
});

const node = (overrides: Partial<CompetitiveOpportunity> = {}): CompetitiveOpportunity => ({
  id: 'keyword:running shoes',
  kind: 'keyword',
  theme: 'running shoes',
  match_type: 'phrase',
  campaigns: [{ id: 'a', name: 'Shoes search' }],
  products: ['Road Runner'],
  search_demand: { value: 400, kind: 'reported', note: 'Impressions your ads got.' },
  competition: { value: 0.55, kind: 'reported', note: 'Lost to rank.' },
  bid_pressure: { value: 2_000_000, kind: 'derived', note: 'Cost ÷ clicks.' },
  customer_performance: {
    impressions: 400,
    clicks: 40,
    cost_micros: 80_000_000,
    conversions: 4,
    conversion_value_micros: 0,
    cost_per_conversion_micros: 20_000_000,
  },
  business_relevance: { level: 'high', reasons: ['Brought 4 conversions in the last 30 days.'] },
  confidence: 'medium',
  evidence: [
    {
      label: 'Niche Intelligence',
      value: 'Rivals advertise free returns.',
      kind: 'reported',
      source: 'niche_intelligence',
      url: 'https://example.com/a',
    },
  ],
  recommendation: { action: 'It converts, but competitors outranked it.', requires_approval: true },
  ...overrides,
});
const answer = (opportunities: CompetitiveOpportunity[]): CompetitiveMap => ({
  has_google_ads: true,
  currency: 'USD',
  period: { from: '2026-11-15', to: '2026-12-14' },
  opportunities,
  competitor_evidence: [],
  niche_checked_at: null,
  unavailable: [{ name: 'Auction Insights', reason: 'Not publicly available.' }],
});

const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CompetitiveMapCard />
    </QueryClientProvider>,
  );

describe('Competitive Map', () => {
  beforeEach(() => getCompetitiveMap.mockReset());

  it('plots nodes with both figures, lists the rest, and opens the evidence', async () => {
    getCompetitiveMap.mockResolvedValue(
      answer([
        node(),
        node({
          id: 'search_term:shoe glue',
          kind: 'search_term',
          theme: 'shoe glue',
          match_type: null,
          competition: { value: null, kind: null, note: 'No impression share reported.' },
        }),
      ]),
    );
    show();
    const dot = await screen.findByRole('button', { name: 'Keyword running shoes' });
    expect(screen.queryByRole('button', { name: 'Search shoe glue' })).toBeNull();
    expect(screen.getByRole('button', { name: 'shoe glue' })).toBeInTheDocument();

    fireEvent.click(dot);
    expect(
      await screen.findByText('It converts, but competitors outranked it.'),
    ).toBeInTheDocument();
    expect(screen.getByText('55%')).toBeInTheDocument();
    expect(screen.getByText('Rivals advertise free returns.')).toBeInTheDocument();
    expect(screen.getAllByText('Derived').length).toBeGreaterThan(0);
  });

  it('shows an unknown figure as unknown, not zero', async () => {
    getCompetitiveMap.mockResolvedValue(
      answer([node({ competition: { value: null, kind: null, note: 'No share reported.' } })]),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'running shoes' }));
    expect(await screen.findByText('No share reported.')).toBeInTheDocument();
    expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0);
  });
});
