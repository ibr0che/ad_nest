import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adTextLength,
  allowedFrom,
  checkAd,
  cleanAd,
  cleanAdText,
  lineProblem,
} from '../ai/adCopyRules';
import { pickConcepts } from '../ai/adConcepts';
import { adProblem } from '../policy/changePolicy';
import { AiError, type AiClient } from '../lib/ai';
import { CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

const none = allowedFrom([]);
const good = {
  headlines: ['Blue Mug for Coffee', 'Made for Slow Mornings', 'Shop the Blue Mug'],
  descriptions: [
    'A sturdy blue mug that keeps your coffee warm for longer.',
    'Order online from our small store today.',
  ],
  path1: 'mugs',
  path2: 'blue',
};

describe('ad copy rules (pure)', () => {
  it('counts double-width characters as two, as Google does', () => {
    expect(adTextLength('Mug')).toBe(3);
    expect(adTextLength('マグカップ')).toBe(10);
    expect(lineProblem('マグカップ'.repeat(3) + 'ab', 'headline', none)).toMatch(/longer than 30/);
  });

  it('refuses what Google refuses and what AdNest cannot check', () => {
    const why = (text: string, kind: 'headline' | 'description' = 'headline') =>
      lineProblem(text, kind, none);
    expect(why('Great Mugs!!', 'description')).toMatch(/repeats punctuation/);
    expect(why('FREE Mugs Today')).toMatch(/"FREE" in capitals/);
    expect(why('Mugs ☕ for you')).toMatch(/emoji/);
    expect(why('Call 0800 123 4567', 'description')).toBeTruthy();
    expect(why('Great  Mugs')).toMatch(/extra spaces/);
    expect(why('Great Mugs!')).toMatch(/headline may not have "!"/);
    expect(why('The Best Mugs')).toMatch(/claim/);
    expect(why('#1 Mug Store')).toMatch(/claim/);
    expect(why('Mugs mugs everywhere')).toMatch(/repeats a word/);
    // Small words may repeat in a line; a repeated word that carries meaning may not.
    expect(why('Mugs for you and gifts for friends', 'description')).toBeNull();
    expect(why('Order online from our online store', 'description')).toMatch(/repeats a word/);
    expect(why('Save 20% on Mugs')).toMatch(/number 20/);
    expect(why('Visit www.shop.com')).toBeTruthy();
    expect(why('A Good Mug for Coffee')).toBeNull();
  });

  it('allows numbers and capital words that are in AdNest’s facts', () => {
    const allowed = allowedFrom(['$19.99', 'NIKE Air 90']);
    expect(lineProblem('Only $19.99', 'headline', allowed)).toBeNull();
    expect(lineProblem('From $19', 'headline', allowed)).toBeNull();
    expect(lineProblem('NIKE Air 90 Today', 'headline', allowed)).toBeNull();
    expect(lineProblem('Only $18.99', 'headline', allowed)).toMatch(/18\.99/);
  });

  it('drops bad lines, never rewrites them, and refuses an ad below Google’s minimum', () => {
    const checked = checkAd(
      { ...good, headlines: [...good.headlines, 'Best Mug Ever', 'Shop the Blue Mug'] },
      none,
    );
    expect(checked).toMatchObject({ headlines: good.headlines, path1: 'mugs', path2: 'blue' });
    expect('dropped' in checked && checked.dropped).toEqual([
      expect.stringMatching(/^headline "Best Mug Ever": it makes a claim/),
      expect.stringMatching(/^headline "Shop the Blue Mug": it is a duplicate/),
    ]);
    // A refused ad also says which lines did pass (a campaign plan completes it from them).
    expect(checkAd({ ...good, headlines: good.headlines.slice(0, 2) }, none)).toEqual({
      refused: 'fewer than 3 headlines passed the checks',
      kept: { headlines: good.headlines.slice(0, 2), descriptions: good.descriptions },
      dropped: [],
    });
    expect(
      checkAd(
        {
          ...good,
          descriptions: ['Warm coffee for longer, every day!', 'Order online from us now!'],
        },
        none,
      ),
    ).toMatchObject({ refused: 'the ad has more than one "!"' });
  });

  it('replaces look-alike characters with plain ones before checking', () => {
    expect(cleanAdText('Hand\u2011made\u00a0mugs\u200b ')).toBe('Hand-made mugs');
    expect(cleanAdText('\u201cWarm\u201d \u2014 it\u2019s ours')).toBe('"Warm" - it\'s ours');
    expect(cleanAdText('Two\u00a0 spaces')).toBe('Two spaces');
    const checked = checkAd(
      { ...good, headlines: ['Hand\u2011Made Blue Mug', ...good.headlines], path1: 'mug\u2011s' },
      none,
    );
    expect(checked).toMatchObject({ headlines: ['Hand-Made Blue Mug', ...good.headlines] });
    expect(checked).toMatchObject({ path1: 'mug-s' });
    expect(cleanAd({ ...good, path1: '\u200b' })).toMatchObject({ path1: null });
  });

  it('keeps a display path 2 only with a valid path 1', () => {
    const checked = checkAd({ ...good, path1: 'blue mugs', path2: 'sale' }, none);
    expect(checked).toMatchObject({ path1: null, path2: null });
  });
});

describe('the concept library (pure)', () => {
  const facts = { hasProduct: true, hasPrice: true, isBestSeller: true, hasKeywords: true };

  it('offers concepts backed by facts first, and only when the facts exist', () => {
    expect(pickConcepts(facts).map((c) => c.key)).toEqual([
      'best_seller',
      'product_spotlight',
      'clear_price',
    ]);
    const bare = { hasProduct: false, hasPrice: false, isBestSeller: false, hasKeywords: false };
    expect(pickConcepts(bare).map((c) => c.key)).toEqual([
      'benefit_first',
      'problem_solution',
      'question_hook',
    ]);
  });

  it('brings new concepts after recent ones, while enough others remain', () => {
    expect(
      pickConcepts(facts, {
        recentlyUsed: ['best_seller', 'product_spotlight', 'clear_price'],
      }).map((c) => c.key),
    ).toEqual(['searcher_words', 'benefit_first', 'problem_solution']);
  });
});

describe('ad drafts through the API', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const generate = vi.fn<AiClient['generate']>();
  const ai = { provider: 'test', local: false, model: 'test-model', generate } as AiClient;
  let campaignId: string;

  const post = async (userId: string, path: string, body: object = {}) =>
    request(ctx.app)
      .post(`/api/v1${path}`)
      .set({ Authorization: await ctx.bearer(userId) })
      .send(body);
  const get = async (userId: string, path: string) =>
    request(ctx.app)
      .get(`/api/v1${path}`)
      .set({ Authorization: await ctx.bearer(userId) });

  async function setup(options: { aiContextRecording?: boolean } = {}) {
    generate.mockReset();
    ctx = await createTestContext({ ai: { ai }, ...options });
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    await ctx.repos.campaigns.upsertMany(ORG_A.id, [
      {
        source: 'google_ads',
        external_id: '11',
        name: 'Mugs Search',
        status: 'enabled',
        currency: 'USD',
        daily_budget_micros: 10_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    campaignId = [...ctx.campaigns.values()][0]!.id;
    await ctx.repos.campaignLandingPages.replaceAll(
      ORG_A.id,
      [{ campaign_id: campaignId, url: 'https://shop.example/collections/mugs' }],
      new Date().toISOString(),
    );
  }
  beforeEach(() => setup());

  const answer = (drafts: object[]) =>
    generate.mockResolvedValue({
      output: { drafts } as never,
      model: 'test-model',
      usage: { input_tokens: 500, output_tokens: 300 },
    });

  it('records the prompt and answer with the run when context recording is on', async () => {
    await setup({ aiContextRecording: true });
    answer([{ concept: 'benefit_first', ...good }]);
    const res = await post(CUSTOMER_A.id, '/org/ad-drafts/generate', { campaign_id: campaignId });

    expect(res.status).toBe(201);
    expect(ctx.aiContexts).toHaveLength(1);
    const [context] = ctx.aiContexts;
    const sent = generate.mock.calls[0]![0];
    expect(context).toMatchObject({
      organization_id: ORG_A.id,
      purpose: 'ad_drafts',
      system_prompt: sent.system,
      user_message: sent.user,
      output: { drafts: [{ concept: 'benefit_first', ...good }] },
    });
    expect(ctx.aiRuns.find((run) => run.id === context!.ai_run_id)).toBeDefined();
  });

  it('stores the drafts that pass, says what was left out, and records the run', async () => {
    answer([
      { concept: 'benefit_first', ...good },
      // A concept it was not given.
      { concept: 'urgency', ...good },
      { concept: 'problem_solution', ...good, headlines: ['Only Two Lines', 'Not Enough'] },
    ]);
    const res = await post(CUSTOMER_A.id, '/org/ad-drafts/generate', { campaign_id: campaignId });

    expect(res.status).toBe(201);
    expect(res.body.drafts).toEqual([
      expect.objectContaining({
        concept: 'benefit_first',
        concept_name: 'Benefit first',
        headlines: good.headlines,
        final_url: 'https://shop.example/collections/mugs',
        status: 'draft',
      }),
    ]);
    expect(res.body.refused).toEqual([
      { concept: null, why: 'it did not follow one of the concepts given' },
      { concept: 'Problem, then solution', why: 'fewer than 3 headlines passed the checks' },
    ]);
    // The model is told the concepts and the facts, never an organization id.
    const { user } = generate.mock.calls[0]![0];
    expect(user).toContain('benefit_first');
    expect(user).toContain('Mugs Search');
    expect(user).not.toContain(ORG_A.id);
    expect(ctx.aiRuns.at(-1)).toMatchObject({
      purpose: 'ad_drafts',
      status: 'succeeded',
      proposals_created: 1,
      duration_ms: expect.any(Number),
    });
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'ad_drafts.generated',
      target_id: campaignId,
    });
    // Any member can read them.
    expect((await get(MEMBER_A.id, '/org/ad-drafts')).body.data).toHaveLength(1);
  });

  it('says so when it does not know where the ads lead, and where to add it', async () => {
    await ctx.repos.campaignLandingPages.replaceAll(ORG_A.id, [], new Date().toISOString());
    const res = await post(CUSTOMER_A.id, '/org/ad-drafts/generate', { campaign_id: campaignId });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Add your website in Settings, under Business/);
    // Syncing would not help: the campaign has no ads to read a page from.
    expect(res.body.error.message).not.toMatch(/Sync Google Ads/);
    expect(generate).not.toHaveBeenCalled();
  });

  it('uses the business’s website for a campaign whose ads show no page yet', async () => {
    await ctx.repos.campaignLandingPages.replaceAll(ORG_A.id, [], new Date().toISOString());
    const saved = await request(ctx.app)
      .put('/api/v1/org/business-profile')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) })
      .send({
        business_type: 'online_store',
        industry: 'Mugs',
        website: 'https://mugs.example.com',
        offering: 'handmade mugs',
        target_customer: null,
        primary_goal: 'online_sales',
        conversion_definition: null,
        locations_served: ['United States'],
        currency: 'USD',
        monthly_ad_budget_micros: null,
        average_order_value_micros: null,
        gross_margin_pct: null,
        customer_lifetime_value_micros: null,
        seasonality: null,
        competitors: [],
      });
    expect(saved.status).toBe(200);
    answer([
      {
        concept: 'benefit_first',
        headlines: ['Handmade Mugs', 'Mugs Made By Hand', 'Shop Mugs Online'],
        descriptions: ['Mugs shaped and glazed by hand.', 'Find a mug you will keep using.'],
        path1: null,
        path2: null,
      },
    ]);
    const res = await post(CUSTOMER_A.id, '/org/ad-drafts/generate', { campaign_id: campaignId });
    expect(res.status).toBe(201);
    expect(res.body.drafts[0].final_url).toBe('https://mugs.example.com');
  });

  it('refuses a campaign with no ad group before asking the AI, and points to a new campaign in the chat', async () => {
    const { createAdDraftService, NO_AD_GROUP } = await import('../services/adDraftService');
    const service = createAdDraftService(ctx.repos, {
      ai,
      // Google was read: the account has an ad group, but none in this campaign.
      keywords: async () => ({
        keywords: [],
        adGroups: [{ id: '1', name: 'Other', campaign_external_id: '999' }],
        negatives: [],
        searchTerms: [],
      }),
      logger: { warn: vi.fn(), error: vi.fn() },
    });
    const owner = {
      id: CUSTOMER_A.id,
      email: CUSTOMER_A.email,
      fullName: null,
      role: 'customer' as const,
      organizationId: ORG_A.id,
      orgRole: 'owner' as const,
    };
    await expect(service.generate(owner, { campaign_id: campaignId })).rejects.toMatchObject({
      status: 409,
      message: NO_AD_GROUP,
    });
    expect(NO_AD_GROUP).toMatch(/Ask AdNest AI to create a new campaign/);
    expect(generate).not.toHaveBeenCalled();
  });

  it('records a failed call and tells the owner to try again', async () => {
    generate.mockRejectedValue(new AiError('unavailable', 'down'));
    const res = await post(CUSTOMER_A.id, '/org/ad-drafts/generate', { campaign_id: campaignId });
    expect(res.status).toBe(409);
    expect(ctx.aiRuns.at(-1)).toMatchObject({ status: 'failed', error: 'unavailable' });
  });

  it('lets only owners write or discard, and only their own organization’s', async () => {
    expect(
      (await post(MEMBER_A.id, '/org/ad-drafts/generate', { campaign_id: campaignId })).status,
    ).toBe(403);
    expect(
      (await post(CUSTOMER_B.id, '/org/ad-drafts/generate', { campaign_id: campaignId })).status,
    ).toBe(404);

    answer([{ concept: 'benefit_first', ...good }]);
    const created = await post(CUSTOMER_A.id, '/org/ad-drafts/generate', {
      campaign_id: campaignId,
    });
    const id = created.body.drafts[0].id as string;
    expect((await post(CUSTOMER_B.id, `/org/ad-drafts/${id}/discard`)).status).toBe(404);
    expect((await post(MEMBER_A.id, `/org/ad-drafts/${id}/discard`)).status).toBe(403);
    expect((await post(CUSTOMER_A.id, `/org/ad-drafts/${id}/discard`)).body.status).toBe(
      'discarded',
    );
    expect((await post(CUSTOMER_A.id, `/org/ad-drafts/${id}/discard`)).status).toBe(409);
    expect((await get(CUSTOMER_A.id, '/org/ad-drafts')).body.data).toEqual([]);
    expect(ctx.auditEntries.at(-1)).toMatchObject({ action: 'ad_draft.discarded', target_id: id });
  });
});

describe('the ad checks on approval (pure)', () => {
  const ad = {
    ad_draft_id: 'd1',
    ad_group_id: '501',
    ad_group_name: 'Mugs',
    headlines: ['One', 'Two', 'Three'],
    descriptions: ['First line.', 'Second line.'],
    path1: 'mugs',
    path2: null,
    final_url: 'https://shop.example/',
  };

  it('passes a valid ad and refuses one Google would refuse', () => {
    expect(adProblem(ad)).toBeNull();
    expect(adProblem({ ...ad, headlines: ['One', 'Two'] })).toMatch(/3 to 15 headlines/);
    expect(adProblem({ ...ad, headlines: ['One', 'one', 'Three'] })).toMatch(/repeats a line/);
    expect(adProblem({ ...ad, path1: null, path2: 'x' })).toMatch(/second display path/);
    expect(adProblem({ ...ad, final_url: 'javascript:alert(1)' })).toMatch(/final URL/);
    expect(adProblem({ ...ad, ad_group_id: '501 OR 1=1' })).toMatch(/ad group/);
    expect(adProblem({ ...ad, headlines: ['x'.repeat(31), 'Two', 'Three'] })).toMatch(/30/);
  });
});
