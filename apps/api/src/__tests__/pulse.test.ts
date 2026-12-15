import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type {
  AccountAudit,
  AuditFinding,
  CampaignPerformance,
  PerformanceBucket,
} from '@adnest/shared';
import { buildPulse } from '../metrics/pulse';
import { ADMIN, CUSTOMER_A, createTestContext } from './helpers';

const NOW = Date.parse('2026-12-15T10:00:00Z');
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

const figures = (cost: number, conversions: number) => ({
  impressions: 0,
  clicks: 0,
  cost_micros: cost,
  conversions,
  conversion_value_micros: 0,
  ctr: null,
  cpc_micros: null,
  cost_per_conversion_micros: conversions > 0 ? Math.round(cost / conversions) : null,
  roas: null,
});
const bucket = (
  from: string,
  campaigns: Array<[string, number, number]>,
  complete = true,
): PerformanceBucket => {
  const cost = campaigns.reduce((s, [, c]) => s + c, 0);
  const conv = campaigns.reduce((s, [, , v]) => s + v, 0);
  return {
    from,
    to: from,
    complete,
    covered: true,
    totals: figures(cost, conv),
    change_pct: { cost: 0, clicks: 0, conversions: 0, cost_per_conversion: 0, roas: 0 },
    campaigns: campaigns.map(([id, c, v]) => ({ campaign_id: id, ...figures(c, v) })),
  };
};
const performance = (buckets: PerformanceBucket[]): CampaignPerformance => ({
  period: 'week',
  has_google_ads: true,
  includes_samples: false,
  currency: 'USD',
  data_from: '2026-11-01',
  synced_at: null,
  campaigns: [
    { id: A, name: 'Shoes', status: 'enabled', created_by_adnest: false },
    { id: B, name: 'Hats', status: 'paused', created_by_adnest: false },
  ],
  buckets,
});
const finding = (overrides: Partial<AuditFinding>): AuditFinding => ({
  kind: 'spend_without_conversions',
  severity: 'medium',
  opportunity: false,
  title: 'A finding',
  detail: 'Its detail',
  evidence: [],
  campaign_id: null,
  amount_micros: null,
  currency: null,
  review: 'campaigns',
  ...overrides,
});
const audit = (findings: AuditFinding[], conversions = 0): AccountAudit => ({
  has_google_ads: true,
  findings,
  total: findings.length,
  period: { from: '2026-11-15', to: '2026-12-14' },
  totals: { spend_micros: 0, clicks: 0, conversions, currency: 'USD' },
  data_note: null,
});
const build = (perf: CampaignPerformance, auditAnswer = audit([])) =>
  buildPulse({
    now: NOW,
    performance: perf,
    attention: { count: 0, items: [] },
    audit: auditAnswer,
    approvalsWaiting: 2,
    decided: [],
  });

describe('the Pulse', () => {
  it('compares the last complete week with the one before, ignoring the running week', () => {
    const pulse = build(
      performance([
        bucket('2026-11-30', [[A, 100_000_000, 5]]),
        bucket('2026-12-07', [
          [A, 80_000_000, 10],
          [B, 20_000_000, 0],
        ]),
        bucket('2026-12-14', [[A, 1_000_000, 0]], false),
      ]),
    );
    expect(pulse.doing.verdict).toBe('better');
    expect(pulse.doing.headline).toBe(
      'Last week your ads brought 10 sales or leads for $100.00, 100% more than the week before.',
    );
    expect(pulse.changed.map((l) => l.title)).toEqual([
      '"Hats" started spending',
      '"Shoes": 10 sales or leads, up from 5',
    ]);
    expect(pulse.worked[0]!.title).toBe('"Shoes" brought 10 sales or leads');
    expect(pulse.campaigns).toEqual({ running: 1, paused: 1, not_serving: 0 });
    expect(pulse.approvals_waiting).toBe(2);
  });

  it('says it does not know rather than guessing, without a full week', () => {
    const pulse = build(performance([bucket('2026-12-14', [[A, 1_000_000, 1]], false)]));
    expect(pulse.doing.verdict).toBe('unknown');
    expect(pulse.changed).toEqual([]);
    expect(pulse.tracking.status).toBe('unknown');
  });

  it("lists the audit's problems, not its opportunities, and reads tracking from it", () => {
    const pulse = build(
      performance([]),
      audit([
        finding({ kind: 'tracking_not_set_up', title: 'Conversion tracking is not set up' }),
        finding({ kind: 'budget_limited_performer', opportunity: true, title: 'Grow' }),
        finding({ kind: 'campaign_not_serving', severity: 'high' }),
      ]),
    );
    expect(pulse.tracking).toEqual({
      status: 'not_working',
      detail: 'Conversion tracking is not set up',
    });
    expect(pulse.recommending).toHaveLength(2);
    expect(pulse.recommending.map((l) => l.title)).not.toContain('Grow');
    expect(pulse.campaigns.not_serving).toBe(1);
  });
});

describe('GET /org/pulse', () => {
  it('answers for the caller’s organization and refuses admins', async () => {
    const ctx = await createTestContext();
    const as = async (id: string) => ({ Authorization: await ctx.bearer(id) });
    const none = await request(ctx.app)
      .get('/api/v1/org/pulse')
      .set(await as(CUSTOMER_A.id));
    expect(none.status).toBe(200);
    expect(none.body.has_google_ads).toBe(false);
    expect(none.body.doing.verdict).toBe('unknown');

    const refused = await request(ctx.app)
      .get('/api/v1/org/pulse')
      .set(await as(ADMIN.id));
    expect(refused.status).toBe(403);
  });
});
