import { describe, expect, it } from 'vitest';
import type { ApprovalRequest, Campaign } from '@adnest/shared';
import { SUGGESTION_LIMITS, reviewProposals } from '../ai/suggestionPolicy';
import type { ModelProposal } from '../ai/suggestionPrompt';
import { createdByAdNest, launchProblem } from '../policy/changePolicy';

const ORG = '11111111-1111-4111-8111-111111111111';
const SYNCED = '2026-06-01T00:00:00.000Z';
/** An hour after the figures were synced: fresh. */
const NOW = Date.parse(SYNCED) + 3_600_000;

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
  synced_at: SYNCED,
  created_at: SYNCED,
  ...overrides,
});

const budgetTo = (target: Campaign, amount: number): ModelProposal => ({
  campaign_id: target.id,
  action: 'set_daily_budget',
  daily_budget: amount,
  reason: 'Because of the numbers.',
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
  it('no longer applies the old daily cap or monthly budget: only the ±20% rule', () => {
    const one = campaign(1);
    const recentClicks = new Map([[one.id, 100]]);
    const { accepted, skipped } = reviewProposals([budgetTo(one, 60)], {
      campaigns: [one],
      pending: [],
      now: NOW,
      recentClicks,
    });
    expect(skipped).toEqual([]);
    expect(accepted).toHaveLength(1);
    expect(
      reviewProposals([budgetTo(one, 61)], {
        campaigns: [one],
        pending: [],
        now: NOW,
        recentClicks,
      }).skipped,
    ).toEqual([
      {
        campaign_name: 'Campaign 1',
        why: 'the change is larger than 20% of the current daily budget',
      },
    ]);
  });

  it('refuses a budget change for a Google Ads campaign with too few recent clicks', () => {
    const quiet = campaign(1);
    const busy = campaign(2);
    const sample = campaign(3, { source: 'sample' });
    const { accepted, skipped } = reviewProposals(
      [budgetTo(quiet, 55), budgetTo(busy, 55), budgetTo(sample, 55)],
      {
        campaigns: [quiet, busy, sample],
        pending: [],
        now: NOW,
        recentClicks: new Map([
          [quiet.id, 29],
          [busy.id, 30],
        ]),
      },
    );
    expect(skipped).toEqual([
      {
        campaign_name: 'Campaign 1',
        why: 'it had 29 clicks in the last 14 days, too few to judge a budget change from (at least 30 are needed)',
      },
    ]);
    // Sample campaigns are made up; pausing never needs clicks.
    expect(accepted.map((item) => item.campaign.id)).toEqual([busy.id, sample.id]);
    expect(
      reviewProposals([{ ...budgetTo(quiet, 50), action: 'pause' }], {
        campaigns: [quiet],
        pending: [],
        now: NOW,
      }).accepted,
    ).toHaveLength(1);
  });

  it('refuses to judge a Google Ads campaign from figures more than a day old', () => {
    const old = campaign(1);
    const sample = campaign(2, { source: 'sample' });
    const later = Date.parse(SYNCED) + 25 * 3_600_000;
    const { accepted, skipped } = reviewProposals([budgetTo(old, 55), budgetTo(sample, 55)], {
      campaigns: [old, sample],
      pending: [],
      now: later,
    });
    expect(skipped).toEqual([
      {
        campaign_name: 'Campaign 1',
        why: 'its figures are more than 24 hours old; sync Google Ads first',
      },
    ]);
    // Sample campaigns are made up: nothing to sync.
    expect(accepted.map((item) => item.campaign.id)).toEqual([sample.id]);
  });

  it('refuses a second change to a campaign that already has one waiting', () => {
    const one = campaign(1);
    const waiting = {
      campaign_id: one.id,
      kind: 'campaign.set_status',
      proposed: { status: 'paused' },
    } as ApprovalRequest;
    const { skipped } = reviewProposals([budgetTo(one, 55)], {
      campaigns: [one],
      pending: [waiting],
      now: NOW,
    });
    expect(skipped[0]!.why).toBe('this campaign already has a change waiting for a decision');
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
        pending: [],
        now: NOW,
      });

      expect(accepted.length + skipped.length).toBe(proposals.length);
      expect(accepted.length).toBeLessThanOrEqual(SUGGESTION_LIMITS.maxProposals);
      // One per campaign, and only this organization's campaigns.
      const ids = accepted.map((item) => item.campaign.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every((id) => campaigns.some((c) => c.id === id))).toBe(true);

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
        } else if (item.proposed.status === 'enabled') {
          expect(item.campaign.status).toBe('paused');
        } else {
          expect(item.campaign.status).toBe('enabled');
        }
      }
    }
  });
});

describe('switching on a campaign AdNest created', () => {
  const plans = [{ status: 'created', google_resource_name: 'customers/1/campaigns/c-1' }];
  const resume = { kind: 'campaign.set_status', status: 'enabled' } as const;

  it('needs conversion tracking that records; the owner’s own campaigns are not affected', () => {
    expect(createdByAdNest(campaign(1), plans)).toBe(true);
    expect(createdByAdNest(campaign(2), plans)).toBe(false);
    expect(createdByAdNest(campaign(1), [{ ...plans[0]!, status: 'proposed' }])).toBe(false);
    expect(launchProblem(resume, { createdByAdNest: true, tracking: 'recording' })).toBeNull();
    expect(launchProblem(resume, { createdByAdNest: false, tracking: null })).toBeNull();
    expect(
      launchProblem(
        { kind: 'campaign.set_status', status: 'paused' },
        {
          createdByAdNest: true,
          tracking: null,
        },
      ),
    ).toBeNull();
    expect(launchProblem(resume, { createdByAdNest: true, tracking: 'not_set_up' })).toMatch(
      /no conversion action counts/,
    );
    expect(launchProblem(resume, { createdByAdNest: true, tracking: null })).toMatch(
      /sync Google Ads first/,
    );
  });

  it('skips the AI’s resume of a blocked campaign, with the reason', () => {
    const paused = campaign(1, { status: 'paused' });
    const { accepted, skipped } = reviewProposals(
      [
        {
          campaign_id: paused.id,
          action: 'resume',
          daily_budget: null,
          reason: 'Turn it back on.',
        },
      ],
      {
        campaigns: [paused],
        pending: [],
        now: NOW,
        launchBlocked: new Map([[paused.id, 'tracking records nothing']]),
      },
    );
    expect(accepted).toEqual([]);
    expect(skipped).toEqual([{ campaign_name: 'Campaign 1', why: 'tracking records nothing' }]);
  });
});
