import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusinessProfile, Campaign } from '@adnest/shared';
import { AiError, type AiClient } from '../lib/ai';
import {
  applyPlanRepair,
  checkModelPlan,
  decideBidding,
  decideBudget,
  planChecks,
  planGaps,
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

  it('writes a Flight Plan: evidence, a forecast from the account, the model’s words checked', async () => {
    ctx.keywordStore.searchTermDays.push({
      organization_id: ORG_A.id,
      synced_at: '2026-11-28T08:00:00.000Z',
      date: '2026-11-20',
      campaign_id: 'c1',
      ad_group_external_id: '1',
      search_term: 'beginner snowboard sale',
      status: 'none',
      impressions: 400,
      clicks: 25,
      cost_micros: 50_000_000,
      conversions: 0,
      conversion_value_micros: 0,
    });
    ctx.marketResearch.push({
      id: 'r1',
      organization_id: ORG_A.id,
      status: 'done',
      started_at: '2026-11-27T08:00:00.000Z',
      finished_at: '2026-11-27T08:05:00.000Z',
      error: null,
      findings: [
        {
          category: 'keyword_themes',
          observation: 'People search for beginner boards by size.',
          basis: 'fact',
          confidence: 'high',
          relevance: 'high',
          sources: [
            {
              url: 'https://a.example',
              source_type: 'public_web',
              checked_at: '2026-11-27T08:05:00.000Z',
            },
          ],
        },
      ],
      account_terms: [],
      account_currency: 'USD',
      dropped: 0,
      model: 'm',
    });
    generate.mockImplementation(async () => ({
      output: {
        ...modelPlan(),
        business_outcome: 'More online orders from new riders. About 40 a month.',
        research_summary: 'Searchers compare board sizes.',
        negative_strategy: 'Keep out job searches.',
        keyword_themes: [
          {
            theme: 'Beginner boards',
            why: 'New riders search this way.',
            ad_groups: ['Beginner boards'],
            evidence_ids: ['niche:0', 'niche:5'],
          },
        ],
      } as never,
      model: 'test-model-1',
      usage: { input_tokens: 1, output_tokens: 1 },
    }));
    const res = await post(CUSTOMER_A.id, '/org/campaign-plans/generate', {
      brief: 'Beginner boards',
    });
    expect(res.status).toBe(201);
    const { plan } = res.body;
    expect(plan.business_outcome).toBe('More online orders from new riders.');
    expect(plan.keyword_themes).toEqual([
      expect.objectContaining({ evidence_ids: ['niche:0'], ad_groups: ['Beginner boards'] }),
    ]);
    const ids = plan.evidence.map((e: { id: string }) => e.id);
    expect(ids).toEqual(
      expect.arrayContaining(['niche:0', 'history:terms', 'brain:monthly_budget']),
    );
    expect(plan.forecast.matched_clicks).toMatchObject({ value: 25, kind: 'reported' });
    expect(plan.forecast.cost_per_click_micros).toMatchObject({
      value: 2_000_000,
      kind: 'derived',
    });
    expect(plan.forecast.google_forecast.available).toBe(false);
    expect(res.body.checks.confidence_reasons.join(' ')).toContain(
      'keywords match searches in your account',
    );
    // The model sees the evidence and the searches as words, never the figures.
    const { user } = generate.mock.calls[0]![0];
    expect(user).toContain('"id": "niche:0"');
    expect(user).toContain('beginner snowboard sale');
    expect(user).not.toContain('50000000');
    const data = JSON.parse(/<plan_data>\n([\s\S]*?)\n<\/plan_data>/.exec(user)![1]!);
    expect(data.evidence).toContainEqual(
      expect.objectContaining({ id: 'brain:monthly_budget', says: null }),
    );
  });

  it('still writes the plan when an evidence source cannot be read', async () => {
    ctx.marketResearch.filter = () => {
      throw new Error('database down');
    };
    const res = await post(CUSTOMER_A.id, '/org/campaign-plans/generate', {
      brief: 'Some campaign',
    });
    expect(res.status).toBe(201);
    expect(res.body.plan.forecast).toBeDefined();
    expect(res.body.plan.evidence.some((e: { id: string }) => e.id.startsWith('niche:'))).toBe(
      false,
    );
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

/** A plan every part of which passes the checks: nothing for a second call to complete. */
const wholePlan = (): ModelPlan => ({
  name: 'Snowboards - US',
  summary: 'Two groups.',
  assumptions: [],
  negative_keywords: [{ text: 'jobs', match_type: 'phrase' }],
  ad_groups: [
    {
      name: 'Beginner boards',
      theme: 'boards for beginners',
      keywords: [
        { text: 'beginner snowboard', match_type: 'phrase' },
        { text: 'buy beginner snowboard', match_type: 'exact' },
        { text: 'snowboard for beginners', match_type: 'phrase' },
      ],
      negative_keywords: [],
      headlines: [
        'Beginner Snowboards',
        'Boards For New Riders',
        'Shop Snowboards Online',
        'Your First Snowboard',
        'Learn On The Right Board',
        'Snowboards Made For Learning',
      ],
      descriptions: ['Snowboards picked for first days on the snow.', 'Find a board for learning.'],
      path1: 'boards',
      path2: null,
    },
    {
      name: 'Kids boards',
      theme: 'boards for children',
      keywords: [
        { text: 'kids snowboard', match_type: 'phrase' },
        { text: 'buy kids snowboard', match_type: 'exact' },
        { text: 'youth snowboard', match_type: 'phrase' },
      ],
      negative_keywords: [],
      headlines: [
        'Kids Snowboards',
        'Boards For Young Riders',
        'Shop Youth Snowboards',
        'A First Board For Kids',
        'Snowboards Sized For Children',
        'Start Them On Snow',
      ],
      descriptions: [
        'Boards sized for young riders learning the basics.',
        'Pick a snowboard your child can grow with.',
      ],
      path1: null,
      path2: null,
    },
  ],
});

describe('plans that pass without editing', () => {
  const facts = ['snowboards for beginners'];

  it('tells the model only claim words the check really refuses', async () => {
    const { CLAIM_EXAMPLES, lineProblem, allowedFrom } = await import('../ai/adCopyRules');
    // "10" is allowed here so "10% off" is judged as a claim, not as an unknown number.
    const allowed = allowedFrom(['10 snowboards']);
    for (const claim of CLAIM_EXAMPLES) {
      expect(lineProblem(`Boards ${claim}`, 'description', allowed), claim).toMatch(/claim/);
    }
  });

  it('leaves a whole plan alone: no gaps, nothing dropped', () => {
    const checked = checkModelPlan(wholePlan(), facts);
    expect(checked.dropped).toEqual([]);
    expect(planGaps(checked)).toEqual([]);
  });

  it('numbers a second ad group with the same name instead of failing at creation', () => {
    const plan = wholePlan();
    plan.ad_groups[1]!.name = 'beginner  BOARDS';
    const checked = checkModelPlan(plan, facts);
    expect(checked.adGroups.map((g) => g.name)).toEqual(['Beginner boards', 'beginner BOARDS 2']);
  });

  it('drops a second line with "!" instead of losing the whole ad', () => {
    const plan = wholePlan();
    plan.ad_groups[0]!.descriptions = [
      'Snowboards picked for first days on the snow!',
      'Find a board for learning!',
      'Gear chosen with new riders in mind.',
    ];
    const checked = checkModelPlan(plan, facts);
    expect(checked.adGroups[0]!.ad!.descriptions).toEqual([
      'Snowboards picked for first days on the snow!',
      'Gear chosen with new riders in mind.',
    ]);
    expect(checked.dropped.join(' ')).toMatch(/only one "!"/);
  });

  it('completes a short ad group from a second answer, through the same checks', () => {
    const plan = wholePlan();
    // Three headlines break rules, so the ad is refused; one keyword is left.
    plan.ad_groups[0]!.headlines = [
      'Beginner Snowboards',
      'Save 50% Today',
      'Best Boards In Town',
      'This headline is far too long to be shown by Google',
    ];
    plan.ad_groups[0]!.keywords = [{ text: 'beginner snowboard', match_type: 'phrase' }];
    const checked = checkModelPlan(plan, facts);
    expect(checked.adGroups[0]!.ad).toBeNull();
    const gaps = planGaps(checked);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({
      ad_group: 'Beginner boards',
      kept_headlines: ['Beginner Snowboards'],
      headlines_to_write: 9,
      descriptions_to_write: 1,
      keywords_to_write: 7,
    });

    const repaired = applyPlanRepair(
      checked,
      {
        ad_groups: [
          {
            name: 'beginner boards',
            keywords: [
              { text: 'first snowboard', match_type: 'phrase' },
              { text: 'snowboard jobs', match_type: 'phrase' },
              { text: 'kids snowboard', match_type: 'phrase' },
              { text: 'learner snowboard', match_type: 'broad' },
              { text: '[easy snowboard]', match_type: 'phrase' },
            ],
            headlines: [
              'Boards For New Riders',
              'Your First Snowboard',
              'Beginner snowboards',
              'Top-Rated Snowboards',
              'Learn On The Right Board',
            ],
            descriptions: ['Gear chosen with new riders in mind.'],
          },
          // An ad group that was whole is never touched, whatever the model sends for it.
          { name: 'Kids boards', keywords: [], headlines: ['Sneaked In'], descriptions: [] },
        ],
      },
      facts,
    );
    const [first, second] = repaired.adGroups;
    expect(first!.ad!.headlines).toEqual([
      'Beginner Snowboards',
      'Boards For New Riders',
      'Your First Snowboard',
      'Learn On The Right Board',
    ]);
    expect(first!.ad!.descriptions).toHaveLength(3);
    expect(first!.keywords).toEqual([
      { text: 'beginner snowboard', match_type: 'phrase' },
      { text: 'first snowboard', match_type: 'phrase' },
      { text: 'easy snowboard', match_type: 'exact' },
    ]);
    expect(second!.ad!.headlines).not.toContain('Sneaked In');
    const dropped = repaired.dropped.join(' | ');
    expect(dropped).toMatch(/negative keyword "jobs" would block it/);
    expect(dropped).toMatch(/"kids snowboard": already in the plan/);
    expect(dropped).toMatch(/Top-Rated Snowboards/);
    // The refusal of the first ad is no longer listed: the ad is whole now.
    expect(dropped).not.toMatch(/the ad for "Beginner boards": fewer than/);
    expect(planGaps(repaired).map((g) => g.ad_group)).toEqual(['Beginner boards']);
  });
});

describe('writing a plan that needs no editing', () => {
  const generate = vi.fn<AiClient['generate']>();
  const ai = {
    provider: 'ollama',
    local: true,
    model: 'test-model',
    generate,
  } as unknown as AiClient;
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const write = async () =>
    request(ctx.app)
      .post('/api/v1/org/campaign-plans/generate')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) })
      .send({ brief: 'More online orders for beginner snowboards' });
  const completing = (call: Parameters<AiClient['generate']>[0]) =>
    call.system.startsWith('You are completing');
  const answer = (output: unknown) => ({
    output: output as never,
    model: 'test-model-1',
    usage: { input_tokens: 900, output_tokens: 700 },
  });

  beforeEach(async () => {
    generate.mockReset();
    ctx = await createTestContext({ ai: { ai, now: () => new Date('2026-11-28T12:00:00Z') } });
    await request(ctx.app)
      .put('/api/v1/org/business-profile')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) })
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

  it('makes one call when the plan comes through whole, and tells the model its limits', async () => {
    generate.mockImplementation(async () => answer(wholePlan()));
    const res = await write();
    expect(res.status).toBe(201);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(res.body.checks.dropped).toEqual([]);
    expect(res.body.checks.warnings).toEqual([]);
    const { system, user } = generate.mock.calls[0]![0];
    expect(user).toContain('"ad_text_limits"');
    expect(user).toContain('"may_mention_shipping_or_delivery": false');
    expect(system).toContain('top-rated');
  });

  it('completes what the checks removed with one more call, so nothing is left to edit', async () => {
    generate.mockImplementation(async (call) =>
      completing(call)
        ? answer({
            ad_groups: [
              {
                name: 'Beginner boards',
                keywords: [
                  { text: 'first snowboard', match_type: 'phrase' },
                  { text: 'buy beginner snowboard', match_type: 'exact' },
                ],
                headlines: [
                  'Your First Snowboard',
                  'Learn On The Right Board',
                  'Snowboards Made For Learning',
                  'BEST Boards',
                ],
                descriptions: ['Gear chosen with new riders in mind.'],
              },
            ],
          })
        : answer(modelPlan()),
    );
    const res = await write();
    expect(res.status).toBe(201);
    expect(generate).toHaveBeenCalledTimes(2);
    const [group] = res.body.plan.ad_groups;
    expect(group.ad.headlines).toHaveLength(6);
    expect(group.ad.descriptions).toHaveLength(3);
    expect(group.keywords.map((k: { text: string }) => k.text)).toEqual([
      'beginner snowboard',
      'first snowboard',
      'buy beginner snowboard',
    ]);
    // What was removed stays listed, but a whole plan carries no warning to act on.
    expect(res.body.checks.dropped.join(' ')).toMatch(/Save 50% Today/);
    expect(res.body.checks.warnings).toEqual([]);
    // The second request says what is missing and why the first lines were removed.
    const second = generate.mock.calls[1]![0];
    expect(second.task).toBe('COMPLEX_ANALYSIS');
    expect(second.user).toContain('"headlines_to_write": 7');
    expect(second.user).toContain('Save 50% Today');
    // Both calls are recorded; one plan was made.
    const runs = ctx.aiRuns.filter((r) => r.purpose === 'campaign_plan');
    expect(runs.map((r) => r.proposals_created)).toEqual([0, 1]);
    expect(ctx.campaignPlans).toHaveLength(1);
  });

  it('keeps the plan as checked when the completing call fails', async () => {
    generate.mockImplementation(async (call) => {
      if (completing(call)) throw new AiError('unavailable', 'down');
      return answer(modelPlan());
    });
    const res = await write();
    expect(res.status).toBe(201);
    expect(res.body.plan.ad_groups[0].ad.headlines).toHaveLength(3);
    const runs = ctx.aiRuns.filter((r) => r.purpose === 'campaign_plan');
    expect(runs.map((r) => r.status)).toEqual(['failed', 'succeeded']);
  });
});
