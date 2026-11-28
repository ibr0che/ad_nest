import { beforeEach, describe, expect, it } from 'vitest';
import type { Campaign, Connection, ProductPerformance } from '@adnest/shared';
import { checkProposal } from '../policy/changePolicy';
import { cutBudget, proposeFromRules } from '../rules/stockAndContribution';
import { proposeFromRulesFor } from '../services/ruleProposalService';
import { ORG_A, createTestContext } from './helpers';

const TODAY = '2026-11-28';
const campaign = (overrides: Partial<Campaign> = {}): Campaign => ({
  id: 'shopping',
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: '11',
  name: 'Shopping',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: `${TODAY}T08:00:00.000Z`,
  created_at: '2026-11-01T00:00:00.000Z',
  ...overrides,
});
const product = (id: string, overrides: Partial<ProductPerformance> = {}): ProductPerformance => ({
  product_id: id,
  title: `Product ${id}`,
  units_sold: 10,
  sales_micros: 100_000_000,
  cost_micros: 40_000_000,
  contribution_micros: 60_000_000,
  margin_pct: 60,
  inventory: 50,
  days_of_stock: 150,
  ad_spend_micros: 10_000_000,
  contribution_after_ads_micros: 50_000_000,
  ...overrides,
});
const link = (productId: string, itemId: string, confidence = 'confirmed' as const) => ({
  campaign_id: 'shopping',
  product_id: productId,
  confidence,
  item_ids: confidence === 'confirmed' ? [itemId] : [],
});
const day = (itemId: string, date: string, cost: number) => ({
  campaign_id: 'shopping',
  item_id: itemId,
  date,
  cost_micros: cost,
});

describe("AdNest's stock and contribution rules (pure)", () => {
  it('cuts by the most the policy allows, in whole cents, never more', () => {
    expect(cutBudget(50_000_000)).toBe(40_000_000);
    // 20% of 12.34 is 2.468: the cut is 2.46, so the change stays within 20%.
    expect(cutBudget(12_340_000)).toBe(9_880_000);
    expect(cutBudget(30_000)).toBeNull();
    expect(cutBudget(null)).toBeNull();
    const c = campaign({ daily_budget_micros: 12_340_000 });
    expect(
      checkProposal(
        c,
        { kind: 'campaign.set_daily_budget', daily_budget_micros: cutBudget(12_340_000)! },
        { pending: [], source: 'rule', now: Date.parse(`${TODAY}T09:00:00Z`) },
      ),
    ).toBeNull();
  });

  it('proposes a cut when most of a week’s product spend went to products sold out or nearly', () => {
    const [proposal, ...rest] = proposeFromRules({
      campaigns: [campaign()],
      links: [link('a', 'shopify_us_1_1'), link('b', 'shopify_us_2_2')],
      productDays: [
        day('shopify_us_1_1', '2026-11-25', 6_000_000),
        day('shopify_us_2_2', '2026-11-26', 4_000_000),
        // Today is not over.
        day('shopify_us_2_2', TODAY, 90_000_000),
      ],
      products: [product('a', { inventory: 0, days_of_stock: 0 }), product('b')],
      today: TODAY,
    });
    expect(rest).toEqual([]);
    expect(proposal).toMatchObject({ rule: 'stock', daily_budget_micros: 40_000_000 });
    expect(proposal!.reason).toMatch(/^In the last 7 days, \$6\.00 of the \$10\.00/);
    expect(proposal!.evidence).toEqual([
      { label: 'Spent on products, last 7 days', value: '$10.00' },
      { label: 'On sold-out or nearly sold-out products', value: '$6.00' },
      { label: 'Product a', value: 'sold out' },
    ]);
  });

  it('leaves a campaign alone when less than half went to products running out', () => {
    expect(
      proposeFromRules({
        campaigns: [campaign()],
        links: [link('a', 'a1'), link('b', 'b1')],
        productDays: [day('a1', '2026-11-25', 4_000_000), day('b1', '2026-11-25', 6_000_000)],
        products: [product('a', { inventory: 3, days_of_stock: 5 }), product('b')],
        today: TODAY,
      }),
    ).toEqual([]);
  });

  it('never moves money on a link that is only likely', () => {
    expect(
      proposeFromRules({
        campaigns: [campaign()],
        links: [link('a', 'a1', 'likely' as never)],
        productDays: [day('a1', '2026-11-25', 9_000_000)],
        products: [product('a', { inventory: 0 })],
        today: TODAY,
      }),
    ).toEqual([]);
  });

  it('proposes a cut when most of a month’s product spend went to products losing money after ads', () => {
    const [proposal] = proposeFromRules({
      campaigns: [campaign()],
      links: [link('a', 'a1')],
      // Outside the last 7 days, inside the 30.
      productDays: [day('a1', '2026-11-05', 25_000_000)],
      products: [product('a', { contribution_after_ads_micros: -5_000_000 })],
      today: TODAY,
    });
    expect(proposal).toMatchObject({ rule: 'contribution', daily_budget_micros: 40_000_000 });
    expect(proposal!.reason).toMatch(/estimate, not profit/);
  });

  it('does not judge contribution on too little spend, or when it is unknown', () => {
    const base = { campaigns: [campaign()], links: [link('a', 'a1')], today: TODAY };
    expect(
      proposeFromRules({
        ...base,
        productDays: [day('a1', '2026-11-05', 19_000_000)],
        products: [product('a', { contribution_after_ads_micros: -5_000_000 })],
      }),
    ).toEqual([]);
    expect(
      proposeFromRules({
        ...base,
        productDays: [day('a1', '2026-11-05', 50_000_000)],
        products: [product('a', { contribution_after_ads_micros: null })],
      }),
    ).toEqual([]);
  });

  it('only looks at running Google Ads campaigns with a budget', () => {
    const input = {
      links: [link('a', 'a1')],
      productDays: [day('a1', '2026-11-25', 9_000_000)],
      products: [product('a', { inventory: 0 })],
      today: TODAY,
    };
    for (const c of [
      campaign({ status: 'paused' }),
      campaign({ source: 'sample' }),
      campaign({ daily_budget_micros: null }),
    ]) {
      expect(proposeFromRules({ ...input, campaigns: [c] })).toEqual([]);
    }
  });
});

describe('queueing what the rules find', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const now = Date.now();
  const yesterday = new Date(now - 86_400_000).toISOString().slice(0, 10);
  const connection = (provider: Connection['provider'], id: string): Connection => ({
    id,
    organization_id: ORG_A.id,
    provider,
    status: 'connected',
    external_account_id: provider === 'shopify' ? 'store.myshopify.com' : '1000000001',
    account_name: null,
    pending_account_ids: [],
    account_options: [],
    login_account_id: null,
    connected_by: null,
    last_synced_at: null,
    connected_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
  });

  beforeEach(async () => {
    ctx = await createTestContext();
    const google = connection('google_ads', '11111111-0000-4000-8000-0000000000bb');
    ctx.connections.push(connection('shopify', '11111111-0000-4000-8000-0000000000aa'), google);
    const run = await ctx.repos.syncRuns.start({
      organization_id: ORG_A.id,
      connection_id: google.id,
      provider: 'google_ads',
      automatic: true,
      started_at: new Date(now - 60_000).toISOString(),
    });
    await ctx.repos.syncRuns.finish(run, {
      status: 'succeeded',
      records: 1,
      error: null,
      finished_at: new Date(now - 30_000).toISOString(),
    });
    await ctx.repos.campaigns.upsertMany(
      ORG_A.id,
      [
        {
          source: 'google_ads',
          external_id: '11',
          name: 'Shopping',
          status: 'enabled',
          currency: 'USD',
          daily_budget_micros: 50_000_000,
          spend_month_micros: 0,
          clicks_month: 0,
          conversions_month: 0,
        },
      ],
      new Date(now - 60_000).toISOString(),
    );
    await ctx.repos.products.upsertMany(
      ORG_A.id,
      [
        {
          source: 'shopify',
          external_id: 'gid://shopify/Product/1',
          title: 'Blue Mug',
          status: 'active',
          currency: 'USD',
          price_micros: 10_000_000,
          total_inventory: 0,
          source_updated_at: null,
        },
      ],
      new Date(now).toISOString(),
    );
    const mug = [...ctx.products.values()][0]!;
    await ctx.repos.productVariants.upsertMany(
      ORG_A.id,
      [
        {
          product_id: mug.id,
          external_id: 'gid://shopify/ProductVariant/2',
          title: 'Default Title',
          sku: 'MUG',
          currency: 'USD',
          price_micros: 10_000_000,
          unit_cost_micros: 4_000_000,
          inventory_tracked: true,
          inventory_quantity: 0,
          source_updated_at: null,
        },
      ],
      new Date(now).toISOString(),
    );
    const shopping = [...ctx.campaigns.values()][0]!;
    await ctx.repos.productMappings.replaceAll(
      ORG_A.id,
      [
        {
          campaign_id: shopping.id,
          product_id: mug.id,
          confidence: 'confirmed',
          evidence: [{ kind: 'product_id', detail: 'Google named it.' }],
          item_ids: ['shopify_us_1_2'],
        },
      ],
      new Date(now).toISOString(),
    );
    await ctx.repos.productMetricsDaily.replaceRange(
      ORG_A.id,
      yesterday,
      yesterday,
      [
        {
          campaign_id: shopping.id,
          item_id: 'shopify_us_1_2',
          date: yesterday,
          impressions: 100,
          clicks: 10,
          cost_micros: 7_000_000,
          conversions: 0,
          conversion_value_micros: 0,
        },
      ],
      new Date(now).toISOString(),
    );
  });

  const waiting = () => [...ctx.approvals.values()].filter((a) => a.status === 'pending');

  it('queues a proposal from AdNest rules, with its reason, and applies nothing', async () => {
    expect(await proposeFromRulesFor(ctx.repos, ORG_A.id)).toBe(1);
    expect(waiting()).toEqual([
      expect.objectContaining({
        source: 'rule',
        requested_by: null,
        kind: 'campaign.set_daily_budget',
        proposed: { daily_budget_micros: 40_000_000 },
        previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
        reason: expect.stringMatching(/Blue Mug/),
      }),
    ]);
    // Nothing changed on the campaign itself, and nothing was audited as a person's act.
    expect([...ctx.campaigns.values()][0]!.daily_budget_micros).toBe(50_000_000);
    expect(ctx.auditEntries).toEqual([]);
  });

  it('does not queue a second change for a campaign that already has one waiting', async () => {
    await proposeFromRulesFor(ctx.repos, ORG_A.id);
    expect(await proposeFromRulesFor(ctx.repos, ORG_A.id)).toBe(0);
    expect(waiting()).toHaveLength(1);
  });

  it('leaves a campaign alone for a week after an owner rejects its proposal', async () => {
    await proposeFromRulesFor(ctx.repos, ORG_A.id);
    const id = waiting()[0]!.id;
    await ctx.repos.approvals.decide(id, {
      status: 'rejected',
      decided_by: 'someone',
      decision_note: null,
    });
    const rejectedAt = (daysAgo: number) =>
      ctx.approvals.set(id, {
        ...ctx.approvals.get(id)!,
        decided_at: new Date(now - daysAgo * 86_400_000).toISOString(),
      });

    rejectedAt(1);
    expect(await proposeFromRulesFor(ctx.repos, ORG_A.id)).toBe(0);
    // A week on, the rules may suggest it again.
    rejectedAt(8);
    expect(await proposeFromRulesFor(ctx.repos, ORG_A.id)).toBe(1);
  });

  it('does not judge figures more than a day old', async () => {
    const shopping = [...ctx.campaigns.values()][0]!;
    ctx.campaigns.set(shopping.id, {
      ...shopping,
      synced_at: new Date(now - 25 * 3_600_000).toISOString(),
    });
    expect(await proposeFromRulesFor(ctx.repos, ORG_A.id)).toBe(0);
  });
});
