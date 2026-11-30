import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountAudit } from '@adnest/shared';
import { AccountAuditCard } from '@/components/AccountAuditCard';
import type * as ApiModule from '@/lib/api';

const getAudit = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, getAudit } } };
});

const AUDIT: AccountAudit = {
  has_google_ads: true,
  findings: [
    {
      kind: 'tracking_not_set_up',
      severity: 'high',
      opportunity: false,
      title: 'Conversion tracking is not set up',
      detail: '$60.00 was spent over the last 30 days.',
      evidence: [{ label: 'Conversion actions counted', value: '0' }],
      campaign_id: null,
      amount_micros: 60_000_000,
      currency: 'USD',
      review: 'campaigns',
    },
    {
      kind: 'budget_limited_performer',
      severity: 'medium',
      opportunity: true,
      title: '"Brand" works well but its budget holds it back',
      detail: 'A careful raise is worth considering.',
      evidence: [],
      campaign_id: 'c1',
      amount_micros: null,
      currency: 'USD',
      review: 'approvals',
    },
  ],
  total: 11,
  period: { from: '2026-10-29', to: '2026-11-27' },
  totals: { spend_micros: 60_000_000, clicks: 40, conversions: 0, currency: 'USD' },
  data_note: 'Only 40 clicks in the last 30 days: too little to judge how campaigns perform.',
};

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AccountAuditCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  getAudit.mockReset().mockResolvedValue(AUDIT);
});

describe('AccountAuditCard', () => {
  it('lists findings in plain words, with the figures on request', async () => {
    renderCard();
    expect(await screen.findByText('Conversion tracking is not set up')).toBeInTheDocument();
    // Badges coloured by kind: high impact red, an opportunity green.
    expect(screen.getByText('High impact')).toHaveAttribute('data-variant', 'destructive');
    expect(screen.getByText('Opportunity')).toHaveAttribute('data-variant', 'success');
    expect(screen.getByText('$60.00 over 30 days')).toBeInTheDocument();
    expect(screen.queryByText('Conversion actions counted')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Details/ }));
    expect(screen.getByText('Conversion actions counted')).toBeInTheDocument();
    expect(screen.getByText('The 2 most important of 11 findings.')).toBeInTheDocument();
    expect(screen.getByText(/too little to judge/)).toBeInTheDocument();
  });

  it('colours worth-a-look amber and good-to-know green', async () => {
    getAudit.mockResolvedValue({
      ...AUDIT,
      findings: [
        { ...AUDIT.findings[0]!, kind: 'campaign_pending', severity: 'medium', title: 'A' },
        { ...AUDIT.findings[0]!, kind: 'recommendations_open', severity: 'low', title: 'B' },
      ],
    });
    renderCard();
    expect(await screen.findByText('Worth a look')).toHaveAttribute('data-variant', 'warning');
    expect(screen.getByText('Good to know')).toHaveAttribute('data-variant', 'success');
  });

  it('shows nothing without Google Ads', async () => {
    getAudit.mockResolvedValue({ ...AUDIT, has_google_ads: false, findings: [], total: 0 });
    renderCard();
    await vi.waitFor(() => expect(getAudit).toHaveBeenCalled());
    expect(screen.queryByText('Account audit')).toBeNull();
  });
});
