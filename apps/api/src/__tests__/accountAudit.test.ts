import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { BusinessSummary, Campaign } from '@adnest/shared';
import { auditAccount, type AuditInput } from '../metrics/accountAudit';
import { buildSuggestionRequest, type PromptContext } from '../ai/suggestionPrompt';
import type { DailyMetrics, SearchTermDay, StoredConversionAction } from '../repositories/types';
import { ADMIN, CUSTOMER_A, ORG_A, createTestContext } from './helpers';

const TODAY = '2026-11-28';
const NOW = Date.parse('2026-11-28T10:00:00Z');

const campaign = (id: string, overrides: Partial<Campaign> = {}): Campaign => ({
  id,
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: id,
  name: `Campaign ${id}`,
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: '2026-11-28T08:00:00.000Z',
  created_at: '2026-11-01T00:00:00.000Z',
  ...overrides,
});
const day = (
  campaignId: string,
  date: string,
  clicks: number,
  cost: number,
  conversions: number,
): DailyMetrics => ({
  campaign_id: campaignId,
  date,
  impressions: clicks * 20,
  clicks,
  cost_micros: cost,
  conversions,
  conversion_value_micros: 0,
});
/** One row per day for the last `days` complete days. */
const days = (
  campaignId: string,
  count: number,
  clicks: number,
  cost: number,
  conversions: number,
) =>
  Array.from({ length: count }, (_, i) =>
    day(
      campaignId,
      new Date(NOW - (i + 1) * 86_400_000).toISOString().slice(0, 10),
      clicks,
      cost,
      conversions,
    ),
  );
const action = (overrides: Partial<StoredConversionAction> = {}): StoredConversionAction => ({
  external_id: '7',
  name: 'Purchase',
  status: 'ENABLED',
  type: 'WEBPAGE',
  category: 'PURCHASE',
  primary_for_goal: true,
  include_in_conversions: true,
  last_conversion_date: '2026-11-25',
  last_tag_seen_date: '2026-11-27',
  ...overrides,
});

const input = (overrides: Partial<AuditInput> = {}): AuditInput => ({
  today: TODAY,
  campaigns: [campaign('a')],
  daily: [],
  keywords: [],
  keywordDays: [],
  searchTermDays: [],
  campaignStates: [],
  conversionActions: [action()],
  conversionActionsSyncedAt: '2026-11-28T08:00:00.000Z',
  recommendations: [],
  business: null,
  profile: null,
  now: NOW,
  ...overrides,
});
const kinds = (overrides: Partial<AuditInput> = {}) =>
  auditAccount(input(overrides)).findings.map((f) => f.kind);

describe('auditAccount', () => {
  it('has nothing to audit without Google Ads campaigns', () => {
    const audit = auditAccount(input({ campaigns: [] }));
    expect(audit).toMatchObject({ has_google_ads: false, findings: [], total: 0 });
  });

  it('puts missing conversion tracking first, with the money spent blind', () => {
    const audit = auditAccount(
      input({ conversionActions: [], daily: days('a', 30, 10, 2_000_000, 0) }),
    );
    expect(audit.findings[0]).toMatchObject({
      kind: 'tracking_not_set_up',
      severity: 'high',
      amount_micros: 60_000_000,
    });
    expect(audit.findings[0]!.detail).toContain('$60.00');
  });

  it('does not judge tracking it has never copied', () => {
    expect(kinds({ conversionActions: [], conversionActionsSyncedAt: null })).not.toContain(
      'tracking_not_set_up',
    );
  });

  it('reports spend without conversions only with enough clicks and working tracking', () => {
    const wasteful = [...days('a', 30, 2, 1_000_000, 0), ...days('b', 30, 5, 1_000_000, 1)];
    const campaigns = [campaign('a'), campaign('b')];
    expect(kinds({ campaigns, daily: wasteful })).toContain('spend_without_conversions');
    // 3 clicks: too few to say anything.
    expect(
      kinds({
        campaigns,
        daily: [day('a', '2026-11-27', 3, 1_000_000, 0), ...days('b', 30, 5, 1_000_000, 1)],
      }),
    ).not.toContain('spend_without_conversions');
    // Tracking records nothing: that finding covers it, not "spend without conversions".
    expect(
      kinds({
        campaigns,
        daily: wasteful.map((d) => ({ ...d, conversions: 0 })),
        conversionActions: [action({ last_conversion_date: null })],
      }),
    ).toEqual(expect.not.arrayContaining(['spend_without_conversions']));
  });

  it('sums wasted search terms per campaign and names the costliest', () => {
    const term = (text: string, clicks: number, cost: number, conversions = 0): SearchTermDay => ({
      campaign_id: 'a',
      ad_group_external_id: '501',
      search_term: text,
      date: '2026-11-20',
      status: 'none',
      impressions: 50,
      clicks,
      cost_micros: cost,
      conversions,
      conversion_value_micros: 0,
    });
    const audit = auditAccount(
      input({
        daily: days('a', 30, 5, 1_000_000, 1),
        searchTermDays: [
          term('free shoes', 5, 9_000_000),
          term('shoe jobs', 4, 3_000_000),
          term('one click', 1, 5_000_000),
          term('buy shoes', 9, 8_000_000, 2),
        ],
      }),
    );
    const wasted = audit.findings.find((f) => f.kind === 'wasted_search_terms')!;
    expect(wasted.amount_micros).toBe(12_000_000);
    expect(wasted.detail).toContain('"free shoes"');
    expect(wasted.detail).not.toContain('buy shoes');
    expect(wasted.detail).not.toContain('one click');
  });

  it('calls a budget-limited campaign an opportunity only when it converts at or below the account’s cost', () => {
    const daily = [...days('a', 30, 5, 1_000_000, 1), ...days('b', 30, 5, 3_000_000, 1)];
    const states = (id: string) => [
      {
        campaign_id: id,
        channel_type: 'SEARCH',
        bidding_strategy_type: null,
        primary_status: 'LIMITED',
        primary_status_reasons: ['BUDGET_CONSTRAINED'],
        optimization_score: null,
        search_impression_share: null,
        search_budget_lost_impression_share: null,
        search_rank_lost_impression_share: null,
        ad_strengths: [],
      },
    ];
    const campaigns = [campaign('a'), campaign('b')];
    const good = auditAccount(input({ campaigns, daily, campaignStates: states('a') }));
    expect(good.findings.find((f) => f.kind === 'budget_limited_performer')).toMatchObject({
      opportunity: true,
      campaign_id: 'a',
    });
    expect(kinds({ campaigns, daily, campaignStates: states('b') })).not.toContain(
      'budget_limited_performer',
    );
  });

  it('reports a rising cost per conversion only with enough conversions in both weeks', () => {
    const week = (from: number, cost: number, conversions: number) =>
      Array.from({ length: 7 }, (_, i) =>
        day(
          'a',
          new Date(NOW - (from + i) * 86_400_000).toISOString().slice(0, 10),
          20,
          cost,
          conversions,
        ),
      );
    expect(kinds({ daily: [...week(1, 20_000_000, 1), ...week(8, 10_000_000, 1)] })).toContain(
      'cost_per_conversion_rising',
    );
    expect(
      kinds({ daily: [...week(1, 20_000_000, 0.5), ...week(8, 10_000_000, 0.5)] }),
    ).not.toContain('cost_per_conversion_rising');
  });

  it('compares the campaigns’ budgets with the owner’s monthly budget', () => {
    const profile = {
      monthly_ad_budget_micros: 1_000_000_000,
      currency: 'USD',
    } as AuditInput['profile'];
    // 50 a day × 30.4 = 1,520, 52% over 1,000.
    expect(kinds({ profile })).toContain('budgets_over_plan');
    expect(
      kinds({ profile: { ...profile!, monthly_ad_budget_micros: 2_000_000_000 } }),
    ).not.toContain('budgets_over_plan');
  });

  it('flags products losing money after ads and ads for sold-out products', () => {
    const business = {
      has_store: true,
      currency: 'USD',
      ad_currency: 'USD',
      stock_alerts: [{ product_id: 'p2', level: 'out' }],
      advertised_products: [
        {
          product_id: 'p1',
          title: 'Board',
          ad_spend_micros: 30_000_000,
          contribution_after_ads_micros: -12_000_000,
        },
        {
          product_id: 'p2',
          title: 'Boots',
          ad_spend_micros: 8_000_000,
          contribution_after_ads_micros: 1_000_000,
        },
      ],
    } as unknown as BusinessSummary;
    const found = auditAccount(input({ business })).findings;
    expect(found.find((f) => f.kind === 'product_losing_money')).toMatchObject({
      amount_micros: 12_000_000,
    });
    expect(found.find((f) => f.kind === 'advertising_sold_out')!.title).toContain('Boots');
  });

  it('ranks by severity, then money, and shows at most eight', () => {
    const audit = auditAccount(
      input({
        conversionActions: [],
        campaigns: [campaign('a', { status: 'paused', synced_at: '2026-11-20T00:00:00.000Z' })],
        recommendations: Array.from({ length: 3 }, (_, i) => ({
          resource_name: `customers/1/recommendations/${i}`,
          type: 'KEYWORD',
          campaign_id: 'a',
          current_budget_micros: null,
          recommended_budget_micros: null,
        })),
      }),
    );
    const severities = audit.findings.map((f) => f.severity);
    expect(severities).toEqual(
      [...severities].sort(
        (a, b) => ['high', 'medium', 'low'].indexOf(a) - ['high', 'medium', 'low'].indexOf(b),
      ),
    );
    expect(audit.findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining(['nothing_running', 'figures_out_of_date', 'google_recommendations']),
    );
    expect(audit.findings.length).toBeLessThanOrEqual(8);
  });

  it('says when there is too little data to judge', () => {
    expect(auditAccount(input({ daily: days('a', 5, 2, 1_000_000, 0) })).data_note).toContain(
      'Only 10 clicks',
    );
    expect(auditAccount(input({ daily: days('a', 30, 10, 1_000_000, 1) })).data_note).toBeNull();
  });
});

describe('GET /org/audit', () => {
  it('reads from AdNest’s copies for the caller’s organization only', async () => {
    const ctx = await createTestContext();
    const as = async (id: string) => ({ Authorization: await ctx.bearer(id) });
    const none = await request(ctx.app)
      .get('/api/v1/org/audit')
      .set(await as(CUSTOMER_A.id));
    expect(none.status).toBe(200);
    expect(none.body.has_google_ads).toBe(false);

    const refused = await request(ctx.app)
      .get('/api/v1/org/audit')
      .set(await as(ADMIN.id));
    expect(refused.status).toBe(403);
  });
});

describe('the AI is given the audit', () => {
  it('sees the most important findings with their words, never the raw evidence list', () => {
    const audit = auditAccount(
      input({ conversionActions: [], daily: days('a', 30, 10, 2_000_000, 0) }),
    );
    const context: PromptContext = {
      campaigns: [campaign('a')],
      budget: null,
      products: [],
      productTotal: 0,
      pending: [],
      decided: [],
      audit,
      today: new Date(NOW),
    };
    const user = buildSuggestionRequest(context);
    const data = JSON.parse(
      user.slice(user.indexOf('<account_data>') + 14, user.indexOf('</account_data>')),
    );
    expect(data.account_audit.findings[0]).toEqual({
      severity: 'high',
      opportunity: false,
      finding: 'Conversion tracking is not set up',
      detail: expect.stringContaining('$60.00'),
    });
    expect(data.account_audit.total_findings).toBe(audit.total);
  });
});
