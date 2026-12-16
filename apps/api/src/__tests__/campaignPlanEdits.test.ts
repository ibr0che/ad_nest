import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateCampaignPlanInput } from '@adnest/shared';
import type { AiClient } from '../lib/ai';
import { checkPlanEdit, type EditFacts } from '../planning/editPlan';
import { CUSTOMER_A, CUSTOMER_B, MEMBER_A, createTestContext } from './helpers';

const edit = (overrides: Partial<UpdateCampaignPlanInput> = {}): UpdateCampaignPlanInput => ({
  name: 'Snowboards - US',
  daily_budget_micros: 25_000_000,
  bidding: { strategy: 'maximize_clicks', target_cpa_micros: null },
  locations: ['United States'],
  final_url: 'https://boards.example.com',
  ad_groups: [
    {
      name: 'Beginner boards',
      theme: 'boards for beginners',
      keywords: [
        { text: 'beginner snowboard', match_type: 'phrase' },
        { text: 'first snowboard', match_type: 'exact' },
      ],
      negative_keywords: [{ text: 'rental', match_type: 'exact' }],
      ad: {
        headlines: ['Beginner Snowboards', 'Boards For New Riders', 'Shop Snowboards Online'],
        descriptions: [
          'Snowboards picked for first days on the snow.',
          'Find a board for learning.',
        ],
        path1: 'boards',
        path2: null,
      },
    },
  ],
  negative_keywords: [{ text: 'jobs', match_type: 'phrase' }],
  ...overrides,
});
const facts: EditFacts = {
  tracking: 'no_conversions_recorded',
  conversions30d: 0,
  facts: ['snowboards'],
};
const withAd = (ad: NonNullable<UpdateCampaignPlanInput['ad_groups'][number]['ad']>) =>
  edit({ ad_groups: [{ ...edit().ad_groups[0]!, ad }] });

describe('checkPlanEdit', () => {
  it('accepts a sound plan', () => {
    const result = checkPlanEdit(edit(), facts);
    expect(result).toMatchObject({ ok: true, warnings: [] });
  });

  it('refuses conversion bidding without tracking, and a target without enough conversions', () => {
    const conversions = checkPlanEdit(
      edit({ bidding: { strategy: 'maximize_conversions', target_cpa_micros: null } }),
      facts,
    );
    expect(conversions.ok).toBe(false);
    const target = checkPlanEdit(
      edit({ bidding: { strategy: 'target_cpa', target_cpa_micros: 20_000_000 } }),
      { ...facts, tracking: 'recording', conversions30d: 8 },
    );
    expect(!target.ok && target.errors.join(' ')).toMatch(/at least 15 conversions/);
    const allowed = checkPlanEdit(
      edit({ bidding: { strategy: 'target_cpa', target_cpa_micros: 20_000_000 } }),
      { ...facts, tracking: 'recording', conversions30d: 40 },
    );
    expect(allowed.ok).toBe(true);
  });

  it('refuses a negative that would block the plan’s own keyword', () => {
    const result = checkPlanEdit(
      edit({ negative_keywords: [{ text: 'snowboard', match_type: 'phrase' }] }),
      facts,
    );
    expect(!result.ok && result.errors[0]).toMatch(/would block your keyword "beginner snowboard"/);
  });

  it('refuses the same keyword in two ad groups, and an ad group without keywords', () => {
    const group = edit().ad_groups[0]!;
    const result = checkPlanEdit(
      edit({
        ad_groups: [group, { ...group, name: 'Copy' }, { ...group, name: 'Empty', keywords: [] }],
      }),
      facts,
    );
    const errors = !result.ok ? result.errors.join(' ') : '';
    expect(errors).toMatch(/is in both "Beginner boards" and "Copy"/);
    expect(errors).toMatch(/"Empty" needs at least one keyword/);
  });

  it('blocks lines that break Google’s rules, and only warns about AdNest’s fact rules', () => {
    const tooLong = checkPlanEdit(
      withAd({
        ...edit().ad_groups[0]!.ad!,
        headlines: [
          'Beginner Snowboards',
          'Boards For New Riders',
          'A headline that is far too long for Google',
        ],
      }),
      facts,
    );
    expect(tooLong.ok).toBe(false);
    const owners = checkPlanEdit(
      withAd({
        ...edit().ad_groups[0]!.ad!,
        headlines: ['Beginner Snowboards', 'Boards For New Riders', 'Save 20% This Week'],
      }),
      facts,
    );
    expect(owners.ok).toBe(true);
    expect(owners.ok && owners.warnings.join(' ')).toMatch(/number 20/);
  });

  it('warns when an ad group has no ad yet', () => {
    const result = checkPlanEdit(
      edit({ ad_groups: [{ ...edit().ad_groups[0]!, ad: null }] }),
      facts,
    );
    expect(result.ok && result.warnings[0]).toMatch(/needs one before launch/);
  });

  it('refuses an owner’s line that implies knowing the reader’s health, age or money', () => {
    for (const line of ['Are You Over 65', 'Your Diabetes Diagnosis', 'Struggling With Debt?']) {
      const result = checkPlanEdit(
        withAd({
          ...edit().ad_groups[0]!.ad!,
          headlines: ['Beginner Snowboards', 'Boards For New Riders', line],
        }),
        facts,
      );
      expect(!result.ok && result.errors.join(' ')).toMatch(/age, health, money/);
    }
  });

  it('without conversion tracking: the objective decides the bidding, tracking is not needed', () => {
    // Traffic: Maximize clicks, even when the owner sent another strategy.
    const traffic = checkPlanEdit(
      edit({
        conversion_tracking_enabled: false,
        objective: 'traffic',
        bidding: { strategy: 'maximize_conversions', target_cpa_micros: null },
      }),
      facts,
    );
    expect(traffic).toMatchObject({
      ok: true,
      changes: {
        conversion_tracking_enabled: false,
        objective: 'traffic',
        bidding: { strategy: 'maximize_clicks', target_cpa_micros: null },
      },
    });
    // Awareness: Target impression share, with a ceiling no higher than the daily budget.
    const awareness = (cpc_bid_ceiling_micros: number | null) =>
      checkPlanEdit(
        edit({
          conversion_tracking_enabled: false,
          objective: 'awareness',
          bidding: { strategy: 'maximize_clicks', target_cpa_micros: null, cpc_bid_ceiling_micros },
        }),
        facts,
      );
    expect(awareness(2_000_000)).toMatchObject({
      ok: true,
      changes: {
        bidding: { strategy: 'target_impression_share', cpc_bid_ceiling_micros: 2_000_000 },
      },
    });
    expect(awareness(null).ok).toBe(false);
    const tooHigh = awareness(30_000_000);
    expect(!tooHigh.ok && tooHigh.errors.join(' ')).toMatch(/more than the daily budget/);
    // No objective chosen.
    expect(checkPlanEdit(edit({ conversion_tracking_enabled: false }), facts).ok).toBe(false);
  });

  it('with conversion tracking: unchanged, and impression share bidding is refused', () => {
    expect(checkPlanEdit(edit({ conversion_tracking_enabled: true }), facts)).toMatchObject({
      ok: true,
      changes: { conversion_tracking_enabled: undefined, objective: undefined },
    });
    const share = checkPlanEdit(
      edit({
        bidding: {
          strategy: 'target_impression_share',
          target_cpa_micros: null,
          cpc_bid_ceiling_micros: 1_000_000,
        },
      }),
      facts,
    );
    expect(!share.ok && share.errors.join(' ')).toMatch(/without conversion tracking/);
  });
});

describe('PUT /org/campaign-plans/:id', () => {
  const generate = vi.fn<AiClient['generate']>();
  const ai = {
    provider: 'ollama',
    local: true,
    model: 'test-model',
    generate,
  } as unknown as AiClient;
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const as = async (id: string) => ({ Authorization: await ctx.bearer(id) });
  let planId: string;

  beforeEach(async () => {
    generate.mockReset();
    generate.mockImplementation(async () => ({
      output: {
        name: 'Snowboards',
        summary: 'Plan.',
        assumptions: [],
        negative_keywords: [],
        ad_groups: [
          {
            name: 'Beginner boards',
            theme: 'beginners',
            keywords: [{ text: 'beginner snowboard', match_type: 'phrase' }],
            negative_keywords: [],
            headlines: ['Beginner Snowboards', 'Boards For New Riders', 'Shop Snowboards Online'],
            descriptions: [
              'Snowboards picked for first days on the snow.',
              'Find a board for learning.',
            ],
            path1: null,
            path2: null,
          },
        ],
      } as never,
      model: 'test-model-1',
      usage: { input_tokens: 1, output_tokens: 1 },
    }));
    ctx = await createTestContext({ ai: { ai, now: () => new Date('2026-11-28T12:00:00Z') } });
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    const made = await request(ctx.app)
      .post('/api/v1/org/campaign-plans/generate')
      .set(await as(CUSTOMER_A.id))
      .send({ brief: 'Beginner snowboards' });
    planId = made.body.id;
  });
  const put = async (id: string, body: unknown) =>
    request(ctx.app)
      .put(`/api/v1/org/campaign-plans/${planId}`)
      .set(await as(id))
      .send(body as object);

  it('saves the owner’s changes, keeps the AI’s original once, and records the edit', async () => {
    const original = ctx.campaignPlans[0]!.plan;
    const first = await put(CUSTOMER_A.id, edit({ name: 'Renamed' }));
    expect(first.status).toBe(200);
    expect(first.body.plan).toMatchObject({ name: 'Renamed', daily_budget_micros: 25_000_000 });
    expect(first.body.plan.budget_why).toBe('Set by you: $25.00 a day.');
    expect(first.body.edited_by).toBe(CUSTOMER_A.id);
    await put(CUSTOMER_A.id, edit({ name: 'Renamed again' }));
    expect((ctx.campaignPlans[0] as unknown as { original_plan: unknown }).original_plan).toEqual(
      original,
    );
    expect(ctx.auditEntries.at(-1)).toMatchObject({ action: 'campaign_plan.edited' });
  });

  it('works the forecast out again from the edited budget', async () => {
    expect(ctx.campaignPlans[0]!.plan.forecast).toBeDefined();
    const res = await put(CUSTOMER_A.id, edit({ daily_budget_micros: 10_000_000 }));
    expect(res.status).toBe(200);
    expect(res.body.plan.forecast.max_month_spend_micros.value).toBe(304_000_000);
    expect(res.body.plan.forecast.keywords_total).toBe(2);
    expect(res.body.plan.evidence).toEqual(ctx.campaignPlans[0]!.plan.evidence);
  });

  it('keeps keyword themes pointing only at ad groups the edited plan still has', async () => {
    ctx.campaignPlans[0]!.plan.keyword_themes = [
      { theme: 'Boards', why: '', ad_groups: ['Beginner boards'], evidence_ids: [] },
      { theme: 'Gone', why: '', ad_groups: ['Old group'], evidence_ids: [] },
    ];
    const kept = await put(CUSTOMER_A.id, edit());
    expect(kept.body.plan.keyword_themes).toEqual([
      { theme: 'Boards', why: '', ad_groups: ['Beginner boards'], evidence_ids: [] },
    ]);
    const renamed = edit();
    renamed.ad_groups[0]!.name = 'Renamed group';
    const res = await put(CUSTOMER_A.id, renamed);
    expect(res.status).toBe(200);
    expect(res.body.plan.keyword_themes).toBeUndefined();
  });

  it('edits a plan written before Flight Plans as before, without adding a forecast', async () => {
    const stored = ctx.campaignPlans[0]!.plan;
    delete stored.forecast;
    delete stored.evidence;
    const res = await put(CUSTOMER_A.id, edit());
    expect(res.status).toBe(200);
    expect(res.body.plan.forecast).toBeUndefined();
    expect(res.body.checks.confidence_reasons.join(' ')).not.toContain('searches in your account');
  });

  it('refuses a change that breaks the rules, with the reasons, and saves nothing', async () => {
    const res = await put(
      CUSTOMER_A.id,
      edit({ bidding: { strategy: 'maximize_conversions', target_cpa_micros: null } }),
    );
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/conversion tracking/);
    expect(ctx.campaignPlans[0]!.edited_at).toBeNull();
  });

  it('is for owners of the same organization, and only for drafts', async () => {
    expect((await put(MEMBER_A.id, edit())).status).toBe(403);
    expect((await put(CUSTOMER_B.id, edit())).status).toBe(404);
    await request(ctx.app)
      .post(`/api/v1/org/campaign-plans/${planId}/discard`)
      .set(await as(CUSTOMER_A.id));
    expect((await put(CUSTOMER_A.id, edit())).status).toBe(409);
  });

  it('refuses fields an owner may not set', async () => {
    const res = await put(CUSTOMER_A.id, { ...edit(), networks: { display: true } });
    expect(res.status).toBe(400);
  });
});
