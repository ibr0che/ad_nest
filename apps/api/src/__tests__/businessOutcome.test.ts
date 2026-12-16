import type { BusinessSummary, CampaignPerformance, ExternalEventSummary } from '@adnest/shared';
import { describe, expect, it } from 'vitest';
import { buildBusinessOutcome, outcomeModel } from '../metrics/outcome';

const period = { from: '2026-11-16', to: '2026-12-15', days: 30 };

function performance(
  days: Array<{ cost: number; clicks: number; conversions: number }>,
): CampaignPerformance {
  return {
    period: 'day',
    has_google_ads: true,
    includes_samples: false,
    currency: 'USD',
    data_from: period.from,
    synced_at: null,
    campaigns: [],
    buckets: days.map((d, i) => ({
      from: `2026-12-0${i + 1}`,
      to: `2026-12-0${i + 1}`,
      complete: true,
      covered: true,
      change_pct: null,
      campaigns: [],
      totals: {
        impressions: 0,
        clicks: d.clicks,
        cost_micros: d.cost,
        conversions: d.conversions,
        conversion_value_micros: 0,
        ctr: null,
        cpc_micros: null,
        cost_per_conversion_micros: null,
        roas: null,
      },
    })),
  };
}

const ads = performance([
  { cost: 30_000_000, clicks: 60, conversions: 2 },
  { cost: 20_000_000, clicks: 40, conversions: 3 },
]);

const store = {
  has_store: true,
  currency: 'USD',
  orders: 4,
  product_sales_micros: 400_000_000,
  refunded_micros: 0,
  estimated_contribution_after_ads_micros: null,
  unknown_because: 'Some items sold have no cost entered in Shopify.',
} as BusinessSummary;

function events(rows: Array<Partial<ExternalEventSummary['rows'][number]>>): ExternalEventSummary {
  return {
    days: 30,
    total: rows.length,
    rows: rows.map((row) => ({
      type: 'lead',
      currency: null,
      count: 1,
      amount_micros: null,
      attributed_to_campaign: 0,
      unattributed: 0,
      ...row,
    })),
  };
}

const keys = (outcome: ReturnType<typeof buildBusinessOutcome>) =>
  outcome.stages.map((stage) => [stage.key, stage.value]);

describe('outcomeModel', () => {
  it('follows the profile, then the goal, then the store', () => {
    expect(outcomeModel({ business_type: 'saas', primary_goal: null }, true)).toEqual({
      model: 'saas',
      guessed: false,
    });
    expect(outcomeModel({ business_type: 'other', primary_goal: 'leads' }, false)).toEqual({
      model: 'lead_generation',
      guessed: true,
    });
    expect(outcomeModel(null, true)).toEqual({ model: 'ecommerce', guessed: true });
    expect(outcomeModel({ business_type: 'other', primary_goal: null }, false)).toEqual({
      model: 'general',
      guessed: false,
    });
  });
});

describe('buildBusinessOutcome', () => {
  it('follows an online store from spend to store sales and leaves unknown contribution out', () => {
    const outcome = buildBusinessOutcome({
      profile: { business_type: 'online_store', primary_goal: null },
      performance: ads,
      business: store,
      events: null,
      period,
    });
    expect(keys(outcome)).toEqual([
      ['spend', 50_000_000],
      ['clicks', 100],
      ['purchases', 4],
      ['revenue', 400_000_000],
      ['refunds', 0],
    ]);
    expect(outcome.stages[2]).toMatchObject({ source: 'shopify', rate_from_previous: 0.04 });
    expect(outcome.primary_result).toBe('purchases');
    expect(outcome.primary_value).toBe('revenue');
    expect(outcome.missing).toEqual([
      { label: 'Estimated contribution', how: store.unknown_because },
    ]);
  });

  it('shows a lead business only the stages it has data for, never a zero', () => {
    const outcome = buildBusinessOutcome({
      profile: { business_type: 'lead_generation', primary_goal: null },
      performance: ads,
      business: null,
      events: events([
        { type: 'sale', count: 2, attributed_to_campaign: 1 },
        { type: 'revenue', count: 2, currency: 'USD', amount_micros: 900_000_000 },
        { type: 'revenue', count: 1, currency: 'EUR', amount_micros: 100_000_000 },
      ]),
      period,
    });
    // Revenue in two currencies cannot be added up: unknown, not shown.
    expect(keys(outcome)).toEqual([
      ['spend', 50_000_000],
      ['clicks', 100],
      ['leads', 5],
      ['sales', 2],
    ]);
    expect(outcome.stages[3]).toMatchObject({ source: 'zapier', rate_from_previous: 0.4 });
    expect(outcome.stages[3]!.note).toMatch(/not only from ads/);
    expect(outcome.missing.map((m) => m.label)).toEqual(['Revenue']);
  });

  it('does not show Google’s zero conversions, and lists what is missing without Google Ads', () => {
    const none = buildBusinessOutcome({
      profile: { business_type: 'local_service', primary_goal: null },
      performance: performance([{ cost: 10_000_000, clicks: 20, conversions: 0 }]),
      business: null,
      events: null,
      period,
    });
    expect(none.stages.map((s) => s.key)).toEqual(['spend', 'clicks']);
    expect(none.primary_result).toBeNull();
    expect(none.missing.map((m) => m.label)).toEqual(['Calls and leads', 'Booked jobs', 'Revenue']);

    const nothing = buildBusinessOutcome({
      profile: null,
      performance: null,
      business: null,
      events: null,
      period,
    });
    expect(nothing.stages).toEqual([]);
    expect(nothing.missing.map((m) => m.label)).toContain('Ad spend');
  });
});
