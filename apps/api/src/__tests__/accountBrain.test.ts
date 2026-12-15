import { describe, expect, it } from 'vitest';
import {
  accountBrainSchema,
  type BusinessProfile,
  type BusinessSummary,
  type Campaign,
} from '@adnest/shared';
import { buildAccountBrain, createAccountBrainService } from '../services/accountBrainService';
import { emptyProfile } from '../services/businessProfileService';
import { createFakeRepos, ORG_A } from './helpers';

const NOW = new Date('2026-12-15T12:00:00.000Z');

const campaign = (id: string, overrides: Partial<Campaign> = {}): Campaign => ({
  id,
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: id,
  name: `Campaign ${id}`,
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 100_000_000,
  clicks_month: 10,
  conversions_month: 2,
  synced_at: '2026-12-15T08:00:00.000Z',
  created_at: '2026-11-01T00:00:00.000Z',
  ...overrides,
});

const store = (overrides: Partial<BusinessSummary> = {}): BusinessSummary => ({
  period: { from: '2026-11-15', to: '2026-12-14', days: 30 },
  has_store: true,
  currency: 'USD',
  orders: 10,
  units_sold: 12,
  product_sales_micros: 600_000_000,
  refunded_micros: 0,
  sales_without_cost_micros: 0,
  cost_of_goods_micros: 240_000_000,
  estimated_contribution_micros: 360_000_000,
  ad_spend_micros: 100_000_000,
  ad_currency: 'USD',
  estimated_contribution_after_ads_micros: 260_000_000,
  unknown_because: null,
  products: [],
  stock_alerts: [],
  advertised_products: [],
  unlinked_product_ad_spend_micros: null,
  product_links: [],
  ...overrides,
});

const empty = {
  organizationId: ORG_A.id,
  now: NOW,
  profile: null,
  campaigns: [],
  googleConnection: null,
  accountStatus: null,
  signals: {
    campaignStates: [],
    conversionActions: [],
    recommendations: [],
    conversionActionsSyncedAt: null,
    accountOptimizationScore: null,
  },
  business: null,
  otherEvents: null,
  autopilot: null,
};

describe('Account Brain', () => {
  it('keeps every unanswered value explicitly unknown, never a default', () => {
    const brain = accountBrainSchema.parse(buildAccountBrain(empty));
    expect(brain.business.goal).toEqual({ known: false, why: 'The owner has not said.' });
    // The table's default currency is not an answer until an owner saves.
    expect(brain.business.currency.known).toBe(false);
    expect(brain.business.locations.known).toBe(false);
    expect(brain.business.average_order_value_micros.known).toBe(false);
    expect(brain.google_ads.connection).toEqual({
      known: false,
      why: 'Google Ads is not connected.',
    });
    expect(brain.google_ads.conversion_tracking.known).toBe(false);
    expect(brain.business.missing.map((m) => m.field)).toContain('primary_goal');
  });

  it('prefers the owner’s figures and falls back to the store’s, naming the source', () => {
    const profile: BusinessProfile = {
      ...emptyProfile(ORG_A.id),
      primary_goal: 'online_sales',
      average_order_value_micros: 75_000_000,
      updated_at: '2026-12-01T00:00:00.000Z',
    };
    const brain = buildAccountBrain({ ...empty, profile, business: store() });
    expect(brain.business.currency).toEqual({ known: true, value: 'USD', source: 'owner' });
    expect(brain.business.average_order_value_micros).toEqual({
      known: true,
      value: 75_000_000,
      source: 'owner',
    });
    // 360 of 600 kept after the cost of goods.
    expect(brain.business.gross_margin_pct).toEqual({ known: true, value: 60, source: 'store' });
    expect(brain.signals.store.known).toBe(true);
  });

  it('summarizes the Google account, tracking and live campaigns', () => {
    const brain = buildAccountBrain({
      ...empty,
      campaigns: [
        campaign('c1'),
        campaign('c2', { status: 'paused' }),
        campaign('c3', { status: 'removed' }),
        campaign('s1', { source: 'sample' }),
      ],
      googleConnection: {
        id: 'conn',
        organization_id: ORG_A.id,
        provider: 'google_ads',
        status: 'connected',
        external_account_id: '123',
        account_name: 'Shop',
        pending_account_ids: [],
        account_options: [],
        login_account_id: null,
        connected_by: null,
        last_synced_at: '2026-12-15T08:00:00.000Z',
        connected_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-12-15T08:00:00.000Z',
      },
      accountStatus: {
        account_status: 'ENABLED',
        budget_limit_micros: null,
        budget_served_micros: null,
        optimization_score: null,
        synced_at: '2026-12-15T08:00:00.000Z',
      },
      signals: {
        ...empty.signals,
        conversionActionsSyncedAt: '2026-12-15T08:00:00.000Z',
        conversionActions: [
          {
            external_id: '1',
            name: 'Purchase',
            status: 'ENABLED',
            type: 'WEBPAGE',
            category: 'PURCHASE',
            primary_for_goal: true,
            include_in_conversions: true,
            last_conversion_date: '2026-12-14',
            last_tag_seen_date: '2026-12-14',
          },
        ],
      },
    });
    expect(brain.google_ads.account_status).toEqual({
      known: true,
      value: 'ENABLED',
      source: 'google_ads',
    });
    expect(brain.google_ads.optimization_score).toEqual({
      known: false,
      why: 'Google has not scored the account.',
    });
    expect(brain.google_ads.conversion_tracking).toMatchObject({
      known: true,
      value: { status: 'recording', counted_actions: 1, days_since_last_conversion: 1 },
    });
    const campaigns = brain.google_ads.campaigns;
    if (!campaigns.known) throw new Error('campaigns should be known');
    // Removed and sample campaigns are left out; only enabled budgets count as running.
    expect(campaigns.value.list.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(campaigns.value.enabled_daily_budget_micros).toBe(50_000_000);
    expect(campaigns.value.spend_month_micros).toBe(200_000_000);
  });

  it('reads stored data and marks a failed load unknown instead of failing', async () => {
    const { repos } = createFakeRepos();
    repos.accountSignals.list = async () => {
      throw new Error('database down');
    };
    const warnings: string[] = [];
    const service = createAccountBrainService(repos, {
      logger: { warn: (_obj: unknown, message: string) => warnings.push(message) } as never,
      now: () => NOW,
      business: async () => {
        throw new Error('store down');
      },
    });
    const brain = accountBrainSchema.parse(await service.brainFor(ORG_A.id));
    expect(brain.organization_id).toBe(ORG_A.id);
    expect(brain.signals.store).toEqual({ known: false, why: 'Could not be read just now.' });
    expect(brain.autopilot).toEqual({ known: false, why: 'Not available here.' });
    expect(warnings).toEqual(
      expect.arrayContaining([
        'Account Brain could not read the account signals',
        'Account Brain could not read the store summary',
      ]),
    );
  });
});
