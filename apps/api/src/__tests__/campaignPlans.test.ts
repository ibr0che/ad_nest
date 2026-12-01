import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusinessProfile, Campaign } from '@adnest/shared';
import type { AiClient } from '../lib/ai';
import {
  checkModelPlan,
  decideBidding,
  decideBudget,
  planChecks,
  type ModelPlan,
} from '../planning/searchPlan';
import { emptyProfile } from '../services/businessProfileService';
import { CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

const campaign = (overrides: Partial<Campaign> = {}): Campaign => ({
  id: 'c1',
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: '11',
  name: 'Existing',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 20_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: '2026-11-28T08:00:00.000Z',
  created_at: '2026-11-01T00:00:00.000Z',
  ...overrides,
});
const profile = (overrides: Partial<BusinessProfile> = {}): BusinessProfile => ({
  ...emptyProfile(ORG_A.id),
  monthly_ad_budget_micros: 1_520_000_000,
  ...overrides,
});

describe('decideBudget', () => {
  it('gives the new campaign what is left of the monthly budget, per day', () => {
    // 1,520 a month − 20 a day × 30.4 (608) = 912 left: 30 a day.
    const budget = decideBudget(profile(), [campaign()]);
    expect(budget.daily_budget_micros).toBe(30_000_000);
    expect(budget.why).toContain('$608.00');
  });

  it('sets nothing without a monthly budget, or with no room left', () => {
    expect(decideBudget(emptyProfile(ORG_A.id), []).daily_budget_micros).toBeNull();
    expect(
      decideBudget(profile(), [campaign({ daily_budget_micros: 48_000_000 })]).daily_budget_micros,
    ).toBeNull();
  });

  it('ignores paused campaigns and rounds down to whole cents', () => {
    const budget = decideBudget(profile({ monthly_ad_budget_micros: 1_000_000_000 }), [
      campaign({ status: 'paused' }),
    ]);
    // 1,000 / 30.4 = 32.894…, kept at 32.89.
    expect(budget.daily_budget_micros).toBe(32_890_000);
  });
});

describe('decideBidding', () => {
  const decide = (tracking: Parameters<typeof decideBidding>[0]['tracking'], conversions: number) =>
    decideBidding({
      tracking,
      conversions30d: conversions,
      cost30dMicros: conversions * 25_000_000,
      currency: 'USD',
    });

  it('bids for clicks while tracking records nothing, however much history', () => {
    expect(decide('not_set_up', 100).strategy).toBe('maximize_clicks');
    expect(decide(null, 100).strategy).toBe('maximize_clicks');
  });

  it('never sets a target on a small sample', () => {
    expect(decide('recording', 3)).toMatchObject({
      strategy: 'maximize_conversions',
      target_cpa_micros: null,
    });
    expect(decide('recording', 20).strategy).toBe('maximize_conversions');
  });

  it('sets a target at the account’s own cost per conversion once there is enough history', () => {
    expect(decide('recording', 40)).toMatchObject({
      strategy: 'target_cpa',
      target_cpa_micros: 25_000_000,
    });
  });
});

const modelPlan = (overrides: Partial<ModelPlan> = {}): ModelPlan => ({
  name: 'Snowboards - US',
  summary: 'Two groups.',
  assumptions: [],
  negative_keywords: [
    { text: 'jobs', match_type: 'phrase' },
    { text: 'snowboard', match_type: 'phrase' },
  ],
  ad_groups: [
    {
      name: 'Beginner boards',
      theme: 'boards for beginners',
      keywords: [
        { text: 'beginner snowboard', match_type: 'phrase' },
        { text: 'buy snowboard', match_type: 'broad' },
        { text: 'snowboard <script>', match_type: 'exact' },
      ],
      negative_keywords: [{ text: 'rental', match_type: 'exact' }],
      headlines: [
        'Beginner Snowboards',
        'Boards For New Riders',
        'Shop Snowboards Online',
        'Save 50% Today',
      ],
      descriptions: ['Snowboards picked for first days on the snow.', 'Find a board for learning.'],
      path1: 'boards',
      path2: null,
    },
    {
      name: 'Repeat',
      theme: 'same keyword',
      keywords: [{ text: 'Beginner  Snowboard', match_type: 'phrase' }],
      negative_keywords: [],
      headlines: [],
      descriptions: [],
      path1: null,
      path2: null,
    },
  ],
  ...overrides,
});

describe('checkModelPlan', () => {
  const checked = checkModelPlan(modelPlan(), ['snowboards for beginners']);

  it('keeps exact and phrase keywords only, and drops odd text', () => {
    expect(checked.adGroups[0]!.keywords).toEqual([
      { text: 'beginner snowboard', match_type: 'phrase' },
    ]);
    expect(checked.dropped.join(' ')).toMatch(/only exact and phrase/);
    expect(checked.dropped.join(' ')).toMatch(/not allowed/);
  });

  it('drops an ad group whose keywords are all already in the plan', () => {
    expect(checked.adGroups.map((g) => g.name)).toEqual(['Beginner boards']);
  });

  it('drops a negative that would block the plan’s own keyword', () => {
    expect(checked.negatives).toEqual([{ text: 'jobs', match_type: 'phrase' }]);
    expect(checked.dropped.join(' ')).toMatch(
      /would block the plan's keyword "beginner snowboard"/,
    );
    expect(checked.adGroups[0]!.negative_keywords).toEqual([
      { text: 'rental', match_type: 'exact' },
    ]);
  });

  it('checks ad lines like ad ideas: a number not in the facts is dropped', () => {
    expect(checked.adGroups[0]!.ad!.headlines).not.toContain('Save 50% Today');
  });
});

describe('planChecks', () => {
  it('works out confidence and risk from the data, not from the AI', () => {
    const checks = planChecks({
      googleAdsConnected: true,
      tracking: 'no_conversions_recorded',
      conversions30d: 0,
      locations: [],
      budget: { daily_budget_micros: 40_000_000, currency: 'USD', why: 'x' },
      monthlyBudgetMicros: 1_500_000_000,
      finalUrl: null,
      finalUrlBuilt: false,
      adGroups: [],
      missing: [{ field: 'locations_served', why: 'y' }],
      dropped: [],
      assumptions: [],
    });
    expect(checks.confidence).toBe('low');
    // Over half the monthly budget, and nothing measured: high.
    expect(checks.risk_level).toBe('high');
    expect(checks.launch_requirements.filter((r) => !r.done).map((r) => r.what)).toEqual([
      'Conversion tracking records results',
      'Where to show the ads',
      'A page for the ads to lead to',
      'Every ad group has keywords and an ad',
    ]);
  });
});

describe('the campaign plan endpoints', () => {
  const generate = vi.fn<AiClient['generate']>();
  const ai = {
    provider: 'ollama',
    local: true,
    model: 'test-model',
    generate,
  } as unknown as AiClient;
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const as = async (id: string) => ({ Authorization: await ctx.bearer(id) });
  const post = async (id: string, path: string, body: object = {}) =>
    request(ctx.app)
      .post(`/api/v1${path}`)
      .set(await as(id))
      .send(body);

  beforeEach(async () => {
    generate.mockReset();
    generate.mockImplementation(async () => ({
      output: modelPlan() as never,
      model: 'test-model-1',
      usage: { input_tokens: 900, output_tokens: 700 },
    }));
    ctx = await createTestContext({ ai: { ai, now: () => new Date('2026-11-28T12:00:00Z') } });
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    await request(ctx.app)
      .put('/api/v1/org/business-profile')
      .set(await as(CUSTOMER_A.id))
      .send({
        business_type: 'online_store',
        industry: 'Snowboards',
        website: 'https://boards.example.com',
        offering: 'snowboards for beginners',
        target_customer: null,
        primary_goal: 'online_sales',
        conversion_definition: null,
        locations_served: ['United States'],
        currency: 'USD',
        monthly_ad_budget_micros: 912_000_000,
        average_order_value_micros: null,
        gross_margin_pct: 40,
        customer_lifetime_value_micros: null,
        seasonality: null,
        competitors: [],
      });
  });

  it('builds a plan where code sets the money, bidding and targeting', async () => {
    const res = await post(CUSTOMER_A.id, '/org/campaign-plans/generate', {
      brief: 'More online orders for beginner snowboards',
    });
    expect(res.status).toBe(201);
    expect(res.body.plan).toMatchObject({
      campaign_type: 'search',
      name: 'Snowboards - US',
      daily_budget_micros: 30_000_000,
      bidding: { strategy: 'maximize_clicks', target_cpa_micros: null },
      locations: ['United States'],
      networks: { google_search: true, search_partners: false, display: false },
      final_url: 'https://boards.example.com',
    });
    expect(res.body.checks.dropped.length).toBeGreaterThan(0);
    // The model is told what was decided and the owner's words as data.
    const { user } = generate.mock.calls[0]![0];
    expect(user).toContain('"daily_budget": 30');
    expect(user).toContain(
      '<owner_request>\nMore online orders for beginner snowboards\n</owner_request>',
    );
    expect(user).toContain('strategy.campaigns.new_search_campaign');
    // A whole new campaign runs on the complex model, and the run says so.
    expect(generate.mock.calls[0]![0].task).toBe('COMPLEX_ANALYSIS');
    expect(ctx.aiRuns.at(-1)).toMatchObject({
      purpose: 'campaign_plan',
      task_type: 'COMPLEX_ANALYSIS',
    });
    expect(ctx.auditEntries.at(-1)).toMatchObject({ action: 'campaign_plan.generated' });
  });

  it('is for owners only, and each organization sees only its own plans', async () => {
    expect(
      (await post(MEMBER_A.id, '/org/campaign-plans/generate', { brief: 'Some campaign' })).status,
    ).toBe(403);
    await post(CUSTOMER_A.id, '/org/campaign-plans/generate', { brief: 'Some campaign' });
    const mine = await request(ctx.app)
      .get('/api/v1/org/campaign-plans')
      .set(await as(MEMBER_A.id));
    expect(mine.body.data).toHaveLength(1);
    const theirs = await request(ctx.app)
      .get('/api/v1/org/campaign-plans')
      .set(await as(CUSTOMER_B.id));
    expect(theirs.body.data).toEqual([]);
  });

  it('refuses a plan with no ad group left after the checks, and stores nothing', async () => {
    generate.mockImplementation(async () => ({
      output: modelPlan({ ad_groups: [] }) as never,
      model: 'test-model-1',
      usage: { input_tokens: 1, output_tokens: 1 },
    }));
    const res = await post(CUSTOMER_A.id, '/org/campaign-plans/generate', {
      brief: 'Some campaign',
    });
    expect(res.status).toBe(409);
    expect(ctx.campaignPlans).toHaveLength(0);
  });

  it('lets an owner discard a plan, once', async () => {
    const made = await post(CUSTOMER_A.id, '/org/campaign-plans/generate', {
      brief: 'Some campaign',
    });
    const first = await post(CUSTOMER_A.id, `/org/campaign-plans/${made.body.id}/discard`);
    expect(first.body).toEqual({ id: made.body.id, status: 'discarded' });
    expect((await post(CUSTOMER_A.id, `/org/campaign-plans/${made.body.id}/discard`)).status).toBe(
      409,
    );
    expect((await post(CUSTOMER_B.id, `/org/campaign-plans/${made.body.id}/discard`)).status).toBe(
      404,
    );
  });
});

describe('keywords in Google’s own notation', () => {
  it('reads [exact] and "phrase" as the match type, and keeps the words', () => {
    const checked = checkModelPlan(
      modelPlan({
        negative_keywords: [{ text: '"jobs"', match_type: 'phrase' }],
        ad_groups: [
          {
            ...modelPlan().ad_groups[0]!,
            keywords: [
              { text: '[beginner snowboard]', match_type: 'phrase' },
              { text: '"buy first snowboard"', match_type: 'broad' },
              { text: '["odd"]', match_type: 'exact' },
            ],
            negative_keywords: [],
          },
        ],
      }),
      ['snowboards for beginners'],
    );
    expect(checked.adGroups[0]!.keywords).toEqual([
      { text: 'beginner snowboard', match_type: 'exact' },
      { text: 'buy first snowboard', match_type: 'phrase' },
    ]);
    expect(checked.negatives).toEqual([{ text: 'jobs', match_type: 'phrase' }]);
    expect(checked.dropped.join(' ')).toContain('["odd"]');
  });
});

describe('claims AdNest cannot check', () => {
  it('drops shipping promises, deals and price judgements from ad lines', async () => {
    const { lineProblem, allowedFrom } = await import('../ai/adCopyRules');
    const facts = allowedFrom(['snowboards']);
    for (const line of [
      'Fast US Shipping on Boards',
      'Ships Today',
      'Ready to Ship Snowboards',
      'Snowboard Deals',
      'Winter Sale on Boards',
      'Great Price on Boards',
      'Top-Rated Snowboards',
    ]) {
      expect(lineProblem(line, 'headline', facts), line).toMatch(/claim/);
    }
    for (const line of ['Snowboards for New Riders', 'Shop Snowboards Online']) {
      expect(lineProblem(line, 'headline', facts), line).toBeNull();
    }
  });
});

describe('shipping and quality wording', () => {
  it('is refused unless the business’s own facts speak of shipping or delivery', async () => {
    const { lineProblem, allowedFrom } = await import('../ai/adCopyRules');
    const store = allowedFrom(['snowboards for beginners']);
    for (const line of [
      'US Shipping Available',
      'Instant Delivery Gift Card',
      'Top Quality Snowboards',
    ]) {
      expect(lineProblem(line, 'headline', store), line).not.toBeNull();
    }
    const delivery = allowedFrom(['Pizza delivery in Austin']);
    expect(lineProblem('Pizza Delivered Hot', 'headline', delivery)).toBeNull();
  });
});
