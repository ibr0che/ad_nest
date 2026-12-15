import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { findAttention } from '../metrics/attention';
import { findFundsItems, type FundsInput } from '../metrics/funds';
import type { DailyMetrics } from '../repositories/types';
import { parseAccountStatus } from '../services/googleAdsAccountSignals';
import { CUSTOMER_A, ORG_A, createTestContext } from './helpers';

const TODAY = '2026-12-03';
const SYNCED = `${TODAY}T06:00:00.000Z`;
const day = (campaignId: string, date: string, extra: Partial<DailyMetrics> = {}) => ({
  campaign_id: campaignId,
  date,
  impressions: 100,
  clicks: 5,
  cost_micros: 10_000_000,
  conversions: 0,
  conversion_value_micros: 0,
  ...extra,
});
/** 2026-11-24 … 2026-11-30: the week before the two days checked for silence. */
const RUNNING_WEEK = [24, 25, 26, 27, 28, 29, 30].map((d) => `2026-11-${d}`);
const account = (extra: Partial<NonNullable<FundsInput['account']>> = {}) => ({
  account_status: 'ENABLED',
  budget_limit_micros: null,
  budget_served_micros: null,
  optimization_score: null,
  synced_at: SYNCED,
  ...extra,
});
const base: FundsInput = {
  account: account(),
  campaigns: [
    { id: 'search', currency: 'USD', status: 'enabled' },
    { id: 'old', currency: 'USD', status: 'paused' },
  ],
  daily: [],
  today: TODAY,
  figuresSyncedAt: SYNCED,
};

describe('funds warnings (pure)', () => {
  it('says nothing for a healthy account', () => {
    const daily = [...RUNNING_WEEK, '2026-12-01', '2026-12-02'].map((d) => day('search', d));
    expect(findFundsItems({ ...base, daily })).toEqual([]);
  });

  it('says a suspended or cancelled account shows no ads, but not a closed (test) one', () => {
    const suspended = findFundsItems({
      ...base,
      account: account({ account_status: 'SUSPENDED' }),
    });
    expect(suspended).toHaveLength(1);
    expect(suspended[0]).toMatchObject({
      kind: 'google_account_stopped',
      severity: 'urgent',
      title: 'Google has suspended your Google Ads account',
    });
    expect(
      findFundsItems({ ...base, account: account({ account_status: 'CANCELED' }) })[0]!.title,
    ).toBe('Your Google Ads account is cancelled');
    expect(findFundsItems({ ...base, account: account({ account_status: 'CLOSED' }) })).toEqual([]);
  });

  it('ignores what Google said at a sync two days ago', () => {
    expect(
      findFundsItems({
        ...base,
        account: account({ account_status: 'SUSPENDED', synced_at: '2026-12-01T23:00:00.000Z' }),
      }),
    ).toEqual([]);
  });

  it('warns when the account budget covers a week of spend or less', () => {
    // $10 a day over the last 7 days; $50 left of $500.
    const daily = ['2026-11-26', ...RUNNING_WEEK.slice(3), '2026-12-01', '2026-12-02']
      .slice(0, 7)
      .map((d) => day('search', d));
    const items = findFundsItems({
      ...base,
      daily,
      account: account({ budget_limit_micros: 500_000_000, budget_served_micros: 450_000_000 }),
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'account_budget_low',
      severity: 'warning',
      title: '$50.00 is left of your Google Ads account budget',
    });
    expect(items[0]!.detail).toContain('$450.00 of $500.00');
    expect(items[0]!.detail).toContain('($10.00 a day) that lasts about 5 days');
  });

  it('warns on the last tenth of the budget even with no recent spend', () => {
    const items = findFundsItems({
      ...base,
      account: account({ budget_limit_micros: 500_000_000, budget_served_micros: 460_000_000 }),
    });
    expect(items[0]!.kind).toBe('account_budget_low');
    expect(items[0]!.detail).not.toContain('lasts about');
  });

  it('says nothing while plenty of the budget is left', () => {
    const daily = ['2026-12-01', '2026-12-02'].map((d) => day('search', d));
    expect(
      findFundsItems({
        ...base,
        daily,
        account: account({ budget_limit_micros: 500_000_000, budget_served_micros: 100_000_000 }),
      }),
    ).toEqual([]);
  });

  it('says a used-up budget has stopped the ads, once', () => {
    const items = findFundsItems({
      ...base,
      // Also silent for two days: said once, with the reason Google gave.
      daily: RUNNING_WEEK.map((d) => day('search', d)),
      account: account({ budget_limit_micros: 500_000_000, budget_served_micros: 500_000_000 }),
    });
    expect(items.map((i) => [i.kind, i.severity])).toEqual([['account_budget_used_up', 'urgent']]);
  });

  it('notices switched-on campaigns that were shown and then not at all', () => {
    const items = findFundsItems({ ...base, daily: RUNNING_WEEK.map((d) => day('search', d)) });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'ads_stopped_showing',
      severity: 'urgent',
      title: 'Your ads have not been shown since 2026-11-30',
    });
    expect(items[0]!.detail).toContain('700 times from 2026-11-24 to 2026-11-30');
    expect(items[0]!.detail).toContain('not once on 2026-12-01 or 2026-12-02');
    expect(items[0]!.detail).toContain('check Billing in Google Ads');
  });

  it('does not call it stopped when the owner paused the campaigns, on thin figures, or before today’s sync', () => {
    const week = RUNNING_WEEK.map((d) => day('search', d));
    // The campaign that was running is paused now.
    expect(
      findFundsItems({
        ...base,
        daily: week,
        campaigns: [{ id: 'search', currency: 'USD', status: 'paused' }],
      }),
    ).toEqual([]);
    // One view yesterday.
    expect(
      findFundsItems({
        ...base,
        daily: [...week, day('search', '2026-12-02', { impressions: 1 })],
      }),
    ).toEqual([]);
    // Too few views, or too few days with any.
    expect(
      findFundsItems({ ...base, daily: week.map((row) => ({ ...row, impressions: 10 })) }),
    ).toEqual([]);
    expect(
      findFundsItems({ ...base, daily: week.slice(0, 4).map((r) => ({ ...r, impressions: 500 })) }),
    ).toEqual([]);
    // Figures last copied yesterday: the silence may only be a missing sync.
    expect(
      findFundsItems({ ...base, daily: week, figuresSyncedAt: '2026-12-02T20:00:00.000Z' }),
    ).toEqual([]);
  });

  it('comes right after broken connections on the attention list', () => {
    const items = findAttention({
      isOwner: true,
      connections: [],
      latestRuns: [],
      waitingApprovals: 1,
      stockAlerts: [],
      campaigns: [{ id: 'search', name: 'Search', currency: 'USD', status: 'enabled' }],
      daily: RUNNING_WEEK.map((d) => day('search', d, { conversions: 1 })),
      today: TODAY,
      account: account(),
      figuresSyncedAt: SYNCED,
    });
    expect(items.map((i) => i.kind)).toEqual(['ads_stopped_showing', 'approvals_waiting']);
  });
});

describe('reading the account status from Google', () => {
  const budget = (extra: Record<string, unknown> = {}) => ({
    accountBudget: {
      status: 'APPROVED',
      approvedSpendingLimitMicros: '500000000',
      amountServedMicros: '120000000',
      approvedStartDateTime: '2026-11-01 00:00:00',
      ...extra,
    },
  });

  it('reads the status and the running budget', () => {
    expect(
      parseAccountStatus(
        [{ customer: { id: '1', status: 'SUSPENDED', optimizationScore: 0.81 } }],
        [budget()],
        TODAY,
      ),
    ).toEqual({
      account_status: 'SUSPENDED',
      budget_limit_micros: 500_000_000,
      budget_served_micros: 120_000_000,
      optimization_score: 0.81,
    });
  });

  it('prefers the adjusted limit and the latest budget that is running', () => {
    const parsed = parseAccountStatus(
      [],
      [
        budget({ approvedEndDateTime: '2026-11-30 23:59:59' }),
        budget({ approvedStartDateTime: '2027-01-01 00:00:00' }),
        budget({
          approvedStartDateTime: '2026-12-01 00:00:00',
          adjustedSpendingLimitMicros: '480000000',
          amountServedMicros: '20000000',
        }),
      ],
      TODAY,
    );
    expect(parsed).toEqual({
      account_status: null,
      budget_limit_micros: 480_000_000,
      budget_served_micros: 20_000_000,
      optimization_score: null,
    });
  });

  it('has no budget when there is none, it has no limit, or it is not approved', () => {
    const none = {
      account_status: 'ENABLED',
      budget_limit_micros: null,
      budget_served_micros: null,
      optimization_score: null,
    };
    const customer = [{ customer: { status: 'ENABLED' } }];
    expect(parseAccountStatus(customer, [], TODAY)).toEqual(none);
    expect(
      parseAccountStatus(
        customer,
        [budget({ approvedSpendingLimitMicros: undefined, approvedSpendingLimitType: 'INFINITE' })],
        TODAY,
      ),
    ).toEqual(none);
    expect(parseAccountStatus(customer, [budget({ status: 'PENDING' })], TODAY)).toEqual(none);
    // Rows of another shape (or an odd status) are not trusted.
    expect(parseAccountStatus([{ customer: { status: 'drop table' } }], [{}], TODAY)).toEqual({
      ...none,
      account_status: null,
    });
  });
});

describe('GET /org/attention with a stopped account', () => {
  it('puts the suspension on the list', async () => {
    const ctx = await createTestContext();
    ctx.signalStore.accountStatus.set(ORG_A.id, {
      account_status: 'SUSPENDED',
      budget_limit_micros: null,
      budget_served_micros: null,
      optimization_score: null,
      synced_at: new Date().toISOString(),
    });
    const res = await request(ctx.app)
      .get('/api/v1/org/attention')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) });
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ kind: 'google_account_stopped', severity: 'urgent' });
  });
});
