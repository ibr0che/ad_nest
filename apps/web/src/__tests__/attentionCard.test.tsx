import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@adnest/shared';
import { AttentionCard } from '@/components/AttentionCard';
import type * as ApiModule from '@/lib/api';

const getAttention = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, getAttention } } };
});

const item = (overrides: Partial<AttentionItem> = {}): AttentionItem => ({
  kind: 'running_low',
  severity: 'warning',
  title: 'Blue Mug is running low',
  detail: '3 units left.',
  review: 'products',
  ...overrides,
});

const show = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AttentionCard />
      </QueryClientProvider>
    </MemoryRouter>,
  );

beforeEach(() => getAttention.mockReset());

describe('the attention card on the Overview', () => {
  it('counts what needs attention and links each to where it is dealt with', async () => {
    getAttention.mockResolvedValue({
      count: 2,
      items: [
        item({
          kind: 'sync_failed',
          severity: 'urgent',
          title: 'The last Shopify sync failed',
          detail: 'Shopify could not be reached.',
          review: 'connections',
        }),
        item(),
      ],
    });
    show();

    expect(await screen.findByText('2 things need your attention')).toBeInTheDocument();
    expect(screen.getByText('Shopify could not be reached.')).toBeInTheDocument();
    expect(screen.getByLabelText('Urgent')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Review' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/settings/connections',
      '/app/campaigns?view=products',
    ]);
  });

  it('says so when nothing needs attention', async () => {
    getAttention.mockResolvedValue({ count: 0, items: [] });
    show();
    expect(await screen.findByText('Nothing needs your attention')).toBeInTheDocument();
  });

  it('shows the first five, and the rest on request', async () => {
    const items = Array.from({ length: 7 }, (_, i) => item({ title: `Item ${i + 1}` }));
    getAttention.mockResolvedValue({ count: 7, items });
    show();

    expect(await screen.findByText('Item 5')).toBeInTheDocument();
    expect(screen.queryByText('Item 6')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(screen.getByText('Item 7')).toBeInTheDocument();
  });
});
