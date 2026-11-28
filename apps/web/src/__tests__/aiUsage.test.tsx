import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiUsage } from '@adnest/shared';
import type * as ApiModule from '@/lib/api';
import { AiUsagePage } from '@/pages/admin/AiUsagePage';

const getAiUsage = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, admin: { ...actual.api.admin, getAiUsage } } };
});

const usage = (): AiUsage => ({
  period: { from: '2026-10-29', to: '2026-11-28', days: 30 },
  runs: { total: 12, succeeded: 10, failed: 2, failure_rate_pct: 16.7 },
  failures: [{ reason: 'out_of_credit', count: 2 }],
  tokens: { input: 40_000, output: 6_000 },
  duration_ms: { median: 8400, p95: 21000, max: 30000 },
  timed_runs: 12,
  by_model: [
    {
      model: 'openai/gpt-oss-120b',
      runs: 12,
      failed: 2,
      input_tokens: 40_000,
      output_tokens: 6_000,
      median_ms: 8400,
    },
  ],
  proposals_refused_by_policy: 3,
  proposals: {
    ai: { created: 5, approved: 3, rejected: 1, waiting: 1, approval_rate_pct: 75 },
    rule: { created: 0, approved: 0, rejected: 0, waiting: 0, approval_rate_pct: null },
  },
  by_organization: [
    { organization_id: 'org-1', name: 'Test shop', runs: 12, failed: 2, tokens: 46_000 },
  ],
});

const show = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AiUsagePage />
      </QueryClientProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  getAiUsage.mockReset();
  getAiUsage.mockResolvedValue(usage());
});

describe('the AI usage page', () => {
  it('shows runs, failures, response time, tokens and approval rates', async () => {
    show();
    expect(await screen.findAllByText('8.4 s')).toHaveLength(2);
    expect(screen.getByText('16.7% of runs')).toBeInTheDocument();
    expect(screen.getByText('95% within 21.0 s · slowest 30.0 s')).toBeInTheDocument();
    expect(screen.getByText('The provider account is out of credit')).toBeInTheDocument();
    const ai = screen.getByText('AdNest AI').closest('tr')!;
    expect(within(ai).getByText('75%')).toBeInTheDocument();
    const rules = screen.getByText('AdNest rules').closest('tr')!;
    expect(within(rules).getByText('—')).toBeInTheDocument();
    expect(screen.getByText('Test shop')).toBeInTheDocument();
    expect(getAiUsage).toHaveBeenCalledWith(30);
  });

  it('switches the period', async () => {
    show();
    await screen.findAllByText('8.4 s');
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(getAiUsage).toHaveBeenLastCalledWith(7);
  });
});
