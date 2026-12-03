import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignPerformance, PerformanceFigures, PerformancePeriod } from '@adnest/shared';
import { CampaignPerformanceCard } from '@/components/CampaignPerformanceCard';
import type * as ApiModule from '@/lib/api';

const getPerformance = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, getPerformance } } };
});

const CAMPAIGN = '00000000-0000-4000-8000-000000000001';

const figures = (cost: number, clicks: number, conversions: number): PerformanceFigures => ({
  impressions: clicks * 10,
  clicks,
  cost_micros: cost,
  conversions,
  conversion_value_micros: 0,
  ctr: 0.1,
  cpc_micros: clicks ? Math.round(cost / clicks) : null,
  cost_per_conversion_micros: conversions ? Math.round(cost / conversions) : null,
  roas: null,
});

function data(period: PerformancePeriod): CampaignPerformance {
  return {
    period,
    has_google_ads: true,
    includes_samples: false,
    currency: 'USD',
    data_from: '2026-11-29',
    synced_at: '2026-12-01T09:00:00.000Z',
    campaigns: [
      { id: CAMPAIGN, name: 'Brand search', status: 'enabled', created_by_adnest: false },
    ],
    buckets: [
      {
        from: '2026-11-29',
        to: '2026-11-29',
        complete: true,
        covered: true,
        totals: figures(10_000_000, 20, 2),
        change_pct: null,
        campaigns: [{ campaign_id: CAMPAIGN, ...figures(10_000_000, 20, 2) }],
      },
      {
        from: '2026-11-30',
        to: '2026-11-30',
        complete: true,
        covered: true,
        totals: figures(15_000_000, 30, 3),
        change_pct: { cost: 50, clicks: 50, conversions: 50, cost_per_conversion: 0, roas: null },
        campaigns: [{ campaign_id: CAMPAIGN, ...figures(15_000_000, 30, 3) }],
      },
      {
        from: '2026-12-01',
        to: '2026-12-01',
        complete: false,
        covered: true,
        totals: figures(4_000_000, 5, 0),
        change_pct: null,
        campaigns: [{ campaign_id: CAMPAIGN, ...figures(4_000_000, 5, 0) }],
      },
    ],
  };
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CampaignPerformanceCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  getPerformance.mockReset().mockImplementation(async (period: PerformancePeriod) => data(period));
});

describe('CampaignPerformanceCard', () => {
  it('opens on the last finished day, against the day before', async () => {
    renderCard();
    const spend = (await screen.findByText('Spend', { selector: 'dt' })).parentElement!;
    expect(within(spend).getByText('$15.00')).toBeInTheDocument();
    expect(within(spend).getByText('+50%')).toBeInTheDocument();
    expect(screen.getByText('Changes are against the day before.')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Brand search' })).toBeInTheDocument();
    expect(getPerformance).toHaveBeenCalledWith('day');
  });

  it('steps to today so far, without a comparison, and back to earlier days', async () => {
    renderCard();
    const later = await screen.findByRole('button', { name: 'Later day' });
    fireEvent.click(later);
    expect(screen.getByText('Today so far')).toBeInTheDocument();
    expect(screen.queryByText(/Changes are against/)).toBeNull();
    // Today is the last one.
    expect(later).toBeDisabled();

    const earlier = screen.getByRole('button', { name: 'Earlier day' });
    fireEvent.click(earlier);
    fireEvent.click(earlier);
    const spend = screen.getByText('Spend', { selector: 'dt' }).parentElement!;
    expect(within(spend).getByText('$10.00')).toBeInTheDocument();
    expect(earlier).toBeDisabled();
  });

  it('offers spend, clicks and conversions for the graph, spend first', async () => {
    renderCard();
    await screen.findByText('Spend', { selector: 'dt' });
    expect(screen.getByRole('button', { name: 'Spend' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Clicks' }));
    expect(screen.getByRole('button', { name: 'Clicks' })).toHaveAttribute('aria-pressed', 'true');
    // The graph's code is loaded on demand, which can take a moment on a busy machine.
    expect(
      await screen.findByRole('img', { name: 'Clicks by day' }, { timeout: 15_000 }),
    ).toBeInTheDocument();
  }, 20_000);

  it('switches to weekly and monthly figures', async () => {
    renderCard();
    await screen.findByText('Spend', { selector: 'dt' });
    fireEvent.click(screen.getByRole('button', { name: 'Weekly' }));
    expect(await screen.findByText('Changes are against the week before.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    expect(await screen.findByText('Changes are against the month before.')).toBeInTheDocument();
    expect(getPerformance).toHaveBeenCalledWith('month');
  });

  it('names each campaign in the key when the columns show more than one', async () => {
    const OTHER = '00000000-0000-4000-8000-000000000002';
    const base = data('day');
    getPerformance.mockResolvedValue({
      ...base,
      campaigns: [
        ...base.campaigns,
        { id: OTHER, name: 'Summer sale', status: 'enabled', created_by_adnest: false },
      ],
      buckets: base.buckets.map((bucket) => ({
        ...bucket,
        campaigns: [...bucket.campaigns, { campaign_id: OTHER, ...figures(2_000_000, 4, 0) }],
      })),
    });
    renderCard();
    await screen.findByText('Spend', { selector: 'dt' });
    const key = screen.getAllByRole('list').at(-1)!;
    expect(within(key).getByText('Brand search')).toBeInTheDocument();
    expect(within(key).getByText('Summer sale')).toBeInTheDocument();
    // Nothing AdNest created: no split.
    expect(screen.queryByText('Conversions by who made the campaign')).toBeNull();
  });

  it('splits conversions between campaigns AdNest created and the rest', async () => {
    const OURS = '00000000-0000-4000-8000-000000000003';
    const base = data('day');
    getPerformance.mockResolvedValue({
      ...base,
      campaigns: [
        ...base.campaigns,
        { id: OURS, name: 'Snowboards', status: 'enabled', created_by_adnest: true },
      ],
      buckets: base.buckets.map((bucket) => ({
        ...bucket,
        campaigns: [...bucket.campaigns, { campaign_id: OURS, ...figures(2_000_000, 4, 1) }],
      })),
    });
    renderCard();
    expect(await screen.findByText('Conversions by who made the campaign')).toBeInTheDocument();
    // The chosen day is 30 Nov: 1 from AdNest's campaign, 3 from the other.
    expect(
      screen.getByRole('img', {
        name: 'Conversions by who made the campaign: Campaigns AdNest created 1 (25%), Your other campaigns 3 (75%)',
      }),
    ).toBeInTheDocument();
    const row = screen.getByRole('cell', { name: /Snowboards/ });
    expect(within(row).getByText('AdNest')).toBeInTheDocument();
    expect(
      within(screen.getByRole('cell', { name: /Brand search/ })).queryByText('AdNest'),
    ).toBeNull();
  });

  it('shows no key for a single campaign', async () => {
    renderCard();
    await screen.findByText('Spend', { selector: 'dt' });
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows sample campaigns’ figures without Google Ads, and says they are made up', async () => {
    getPerformance.mockResolvedValue({
      ...data('day'),
      has_google_ads: false,
      includes_samples: true,
      synced_at: null,
    });
    renderCard();
    expect(
      await screen.findByText(/Includes made-up figures for the sample campaigns/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Last copied from Google Ads/)).toBeNull();
  });

  it('says nothing about samples for real figures', async () => {
    renderCard();
    await screen.findByText('Spend', { selector: 'dt' });
    expect(screen.queryByText(/made-up figures/)).toBeNull();
  });

  it('shows nothing without Google Ads', async () => {
    getPerformance.mockResolvedValue({ ...data('day'), has_google_ads: false, buckets: [] });
    renderCard();
    await vi.waitFor(() => expect(getPerformance).toHaveBeenCalled());
    expect(screen.queryByText('Campaign performance')).toBeNull();
  });
});
