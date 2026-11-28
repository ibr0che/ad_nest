import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { marginPct } from '../services/shopifyService';
import { CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, ORG_B, createTestContext } from './helpers';

let ctx: Awaited<ReturnType<typeof createTestContext>>;
const get = async (userId: string, path: string) =>
  request(ctx.app)
    .get(`/api/v1${path}`)
    .set({ Authorization: await ctx.bearer(userId) });

beforeEach(async () => {
  ctx = await createTestContext();
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

describe('attempts to apply a change, on the approvals lists', () => {
  const propose = async (organizationId: string) => {
    await ctx.repos.campaigns.upsertMany(organizationId, [
      {
        source: 'google_ads',
        external_id: `c-${organizationId.slice(0, 4)}`,
        name: 'Search',
        status: 'enabled',
        currency: 'USD',
        daily_budget_micros: 10_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    const campaign = [...ctx.campaigns.values()].find((c) => c.organization_id === organizationId)!;
    return ctx.repos.approvals.create({
      organization_id: organizationId,
      campaign_id: campaign.id,
      campaign_name: campaign.name,
      kind: 'campaign.set_status',
      proposed: { status: 'paused' },
      previous: { status: 'enabled', currency: 'USD', daily_budget_micros: 10_000_000 },
      note: null,
      source: 'person',
      reason: null,
      evidence: null,
      requested_by: null,
    });
  };
  const attempt = async (
    organizationId: string,
    approvalId: string,
    startedAt: string,
    result: { status: 'succeeded' | 'failed'; verified: boolean; error: string | null },
  ) => {
    const id = await ctx.repos.changeActions.begin(
      {
        organization_id: organizationId,
        approval_request_id: approvalId,
        campaign_id: null,
        kind: 'campaign.set_status',
        provider: 'google_ads',
        executed_by: CUSTOMER_A.id,
        started_at: startedAt,
      },
      '2000-01-01T00:00:00.000Z',
    );
    await ctx.repos.changeActions.finish(id!, {
      ...result,
      already_applied: false,
      previous_state: { status: 'ENABLED' },
      request: [{ update: {} }],
      finished_at: startedAt,
    });
  };

  it('lists every attempt, newest first, without what was sent', async () => {
    const waiting = await propose(ORG_A.id);
    await attempt(ORG_A.id, waiting.id, '2026-11-28T08:00:00.000Z', {
      status: 'failed',
      verified: false,
      error: 'Google Ads could not be reached.',
    });
    await attempt(ORG_A.id, waiting.id, '2026-11-28T09:00:00.000Z', {
      status: 'failed',
      verified: false,
      error: 'Changed in Google Ads after this was proposed.',
    });

    const res = await get(MEMBER_A.id, '/org/approvals?state=pending');
    expect(res.status).toBe(200);
    expect(res.body.data[0].attempts).toEqual([
      {
        status: 'failed',
        already_applied: false,
        verified: false,
        error: 'Changed in Google Ads after this was proposed.',
        executed_by: CUSTOMER_A.id,
        started_at: '2026-11-28T09:00:00.000Z',
        finished_at: '2026-11-28T09:00:00.000Z',
      },
      expect.objectContaining({ error: 'Google Ads could not be reached.' }),
    ]);
  });

  it('never shows another organization’s attempts', async () => {
    const mine = await propose(ORG_A.id);
    const theirs = await propose(ORG_B.id);
    // A row naming my request but belonging to another organization (cannot happen through
    // the API; checked anyway).
    await attempt(ORG_B.id, mine.id, '2026-11-28T09:00:00.000Z', {
      status: 'succeeded',
      verified: true,
      error: null,
    });
    await attempt(ORG_B.id, theirs.id, '2026-11-28T09:00:00.000Z', {
      status: 'succeeded',
      verified: true,
      error: null,
    });

    expect((await get(CUSTOMER_A.id, '/org/approvals')).body.data[0].attempts).toEqual([]);
    expect((await get(CUSTOMER_B.id, '/org/approvals')).body.data[0].attempts).toHaveLength(1);
  });
});

describe('variants on the products list', () => {
  it('lists each product with its variants and the share kept after cost', async () => {
    await ctx.repos.products.upsertMany(
      ORG_A.id,
      [
        {
          source: 'shopify',
          external_id: 'gid://shopify/Product/1',
          title: 'Blue mug',
          status: 'active',
          currency: 'USD',
          price_micros: 15_000_000,
          total_inventory: 5,
          source_updated_at: null,
        },
      ],
      '2026-11-28T09:00:00.000Z',
    );
    const mug = [...ctx.products.values()][0]!;
    const variant = {
      product_id: mug.id,
      currency: 'USD',
      inventory_tracked: true,
      source_updated_at: null,
    };
    await ctx.repos.productVariants.upsertMany(
      ORG_A.id,
      [
        {
          ...variant,
          external_id: 'gid://shopify/ProductVariant/2',
          title: 'Small',
          sku: null,
          price_micros: 15_000_000,
          unit_cost_micros: null,
          inventory_quantity: 0,
        },
        {
          ...variant,
          external_id: 'gid://shopify/ProductVariant/1',
          title: 'Large',
          sku: 'MUG-L',
          price_micros: 20_000_000,
          unit_cost_micros: 8_000_000,
          inventory_quantity: 5,
        },
      ],
      '2026-11-28T09:00:00.000Z',
    );

    const res = await get(MEMBER_A.id, '/org/products');
    expect(res.status).toBe(200);
    expect(res.body.data[0].variants).toEqual([
      {
        external_id: 'gid://shopify/ProductVariant/1',
        title: 'Large',
        sku: 'MUG-L',
        price_micros: 20_000_000,
        unit_cost_micros: 8_000_000,
        margin_pct: 60,
        inventory_tracked: true,
        inventory_quantity: 5,
      },
      expect.objectContaining({ title: 'Small', unit_cost_micros: null, margin_pct: null }),
    ]);
    // Another organization sees none of it.
    expect((await get(CUSTOMER_B.id, '/org/products')).body.data).toEqual([]);
  });

  it('works out the share kept only when price and cost are both known', () => {
    expect(marginPct(19_990_000, 7_000_000)).toBe(65);
    expect(marginPct(10_000_000, 12_000_000)).toBe(-20);
    expect(marginPct(null, 1)).toBeNull();
    expect(marginPct(10_000_000, null)).toBeNull();
    expect(marginPct(0, 0)).toBeNull();
  });
});
