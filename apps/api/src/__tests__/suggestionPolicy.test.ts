import { describe, expect, it } from 'vitest';
import type { BudgetSettings, Campaign } from '@adnest/shared';
import { SUGGESTION_LIMITS, reviewProposals } from '../ai/suggestionPolicy';
import type { ModelProposal } from '../ai/suggestionPrompt';

const ORG = '11111111-1111-4111-8111-111111111111';

const campaign = (index: number, overrides: Partial<Campaign> = {}): Campaign => ({
  id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`,
  organization_id: ORG,
  source: 'google_ads',
  external_id: `c-${index}`,
  name: `Campaign ${index}`,
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: '2026-06-01T00:00:00.000Z',
  created_at: '2026-06-01T00:00:00.000Z',
  ...overrides,
});

const budget = (overrides: Partial<BudgetSettings> = {}): BudgetSettings => ({
  organization_id: ORG,
  currency: 'USD',
  monthly_budget_micros: null,
  daily_cap_micros: null,
  alert_thresholds: [],
  updated_by: null,
  updated_at: '2026-06-01T00:00:00.000Z',
  ...overrides,
});

/** Small deterministic generator, so a failing case can be reproduced from its seed. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('reviewProposals', () => {
  it('refuses increases when the campaign’s currency is not the budget’s', () => {
    const euro = campaign(1, { currency: 'EUR' });
    const { accepted, skipped } = reviewProposals(
      [
        {
          campaign_id: euro.id,
          action: 'set_daily_budget',
          daily_budget: 55,
          reason: 'r',
        },
      ],
      { campaigns: [euro], budget: budget({ daily_cap_micros: 1_000_000_000 }), pending: [] },
    );
    expect(accepted).toEqual([]);
    expect(skipped[0]!.why).toMatch(/currency differs/);
  });

  it('allows a larger budget on a paused campaign, which spends nothing until resumed', () => {
    const paused = campaign(1, { status: 'paused' });
    const { accepted } = reviewProposals(
      [
        {
          campaign_id: paused.id,
          action: 'set_daily_budget',
          daily_budget: 60,
          reason: 'r',
        },
      ],
      { campaigns: [paused], budget: budget({ daily_cap_micros: 50_000_000 }), pending: [] },
    );
    expect(accepted).toHaveLength(1);
  });

  it('applies no spending limit when none is set', () => {
    const one = campaign(1);
    const { accepted } = reviewProposals(
      [
        {
          campaign_id: one.id,
          action: 'set_daily_budget',
          daily_budget: 60,
          reason: 'r',
        },
      ],
      { campaigns: [one], budget: null, pending: [] },
    );
    expect(accepted).toHaveLength(1);
  });

  it('holds its limits against any batch of proposals', () => {
    const actions = ['set_daily_budget', 'pause', 'resume'] as const;
    for (let seed = 1; seed <= 300; seed++) {
      const next = random(seed);
      const campaigns = Array.from({ length: 8 }, (_, index) =>
        campaign(index, {
          status: next() < 0.3 ? 'paused' : 'enabled',
          daily_budget_micros: next() < 0.15 ? null : (1 + Math.floor(next() * 200)) * 1_000_000,
        }),
      );
      const enabledTotal = campaigns
        .filter((c) => c.status === 'enabled')
        .reduce((sum, c) => sum + (c.daily_budget_micros ?? 0), 0);
      // A cap somewhere around what is already committed, sometimes below it.
      const cap = Math.max(1_000_000, Math.floor(enabledTotal * (0.8 + next() * 0.6)));
      const settings = budget({ daily_cap_micros: cap });

      const proposals: ModelProposal[] = Array.from({ length: 30 }, () => ({
        campaign_id:
          next() < 0.1 ? 'someone-elses-campaign' : campaigns[Math.floor(next() * 8)]!.id,
        action: actions[Math.floor(next() * 3)]!,
        // Anything from negative to ten times a plausible budget, with stray decimals.
        daily_budget: next() < 0.1 ? null : Math.round((next() * 500 - 20) * 1000) / 1000,
        reason: next() < 0.05 ? '' : 'Because of the numbers.',
      }));

      const { accepted, skipped } = reviewProposals(proposals, {
        campaigns,
        budget: settings,
        pending: [],
      });

      expect(accepted.length + skipped.length).toBe(proposals.length);
      expect(accepted.length).toBeLessThanOrEqual(SUGGESTION_LIMITS.maxProposals);
      // One per campaign, and only this organization's campaigns.
      const ids = accepted.map((item) => item.campaign.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every((id) => campaigns.some((c) => c.id === id))).toBe(true);

      let after = enabledTotal;
      for (const item of accepted) {
        const current = item.campaign.daily_budget_micros;
        if (item.proposed.daily_budget_micros !== undefined) {
          const proposed = item.proposed.daily_budget_micros;
          expect(current).not.toBeNull();
          expect(proposed).toBeGreaterThan(0);
          expect(proposed % 10_000).toBe(0);
          expect(Math.abs(proposed - current!) * 100).toBeLessThanOrEqual(
            current! * SUGGESTION_LIMITS.maxBudgetChangePct,
          );
          if (item.campaign.status === 'enabled') after += proposed - current!;
        } else if (item.proposed.status === 'enabled') {
          expect(item.campaign.status).toBe('paused');
          after += current ?? 0;
        } else {
          expect(item.campaign.status).toBe('enabled');
          after -= current ?? 0;
        }
      }
      // If every accepted suggestion were approved, spending stays inside the cap,
      // unless it was already over and the suggestions only reduce it.
      expect(after).toBeLessThanOrEqual(Math.max(cap, enabledTotal));
    }
  });
});
