import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allowedFrom } from '../ai/adCopyRules';
import { checkPage, escapeHtml, renderPage } from '../landing/landingPage';
import { AiError, type AiClient } from '../lib/ai';
import { emptyProfile } from '../services/businessProfileService';
import { CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

const page = {
  headline: 'A Snowboard That Keeps Up With You',
  subheadline: 'Built for riders who want one board for the whole mountain.',
  bullets: ['Light enough to carry all day', 'Holds an edge on hard snow', 'Easy to turn'],
  sections: [{ title: 'Made for the whole day', body: 'From the first lift to the last run.' }],
  cta: 'See the board',
};
const none = allowedFrom([]);

describe('landing page content (pure)', () => {
  it('keeps a page that passes, dropping only the pieces that do not', () => {
    const checked = checkPage(
      {
        ...page,
        bullets: [...page.bullets, 'The best board ever made', 'Easy to turn'],
        sections: [...page.sections, { title: 'Price', body: 'Now 50% off.' }],
      },
      none,
    );
    expect(checked).toMatchObject({ content: { bullets: page.bullets, sections: page.sections } });
    expect('dropped' in checked && checked.dropped).toEqual([
      expect.stringMatching(/^point "The best board ever made": it makes a claim/),
      expect.stringMatching(/^point "Easy to turn": it is a duplicate/),
      expect.stringMatching(/^section "Now 50% off\.": it makes a claim/),
    ]);
  });

  it('refuses a page without a usable headline, button or enough points', () => {
    expect(checkPage({ ...page, headline: 'GREAT Boards' }, none)).toEqual({
      refused: 'the headline did not pass the checks',
    });
    expect(checkPage({ ...page, cta: 'Buy now!!' }, none)).toEqual({
      refused: 'the button text did not pass the checks',
    });
    expect(checkPage({ ...page, bullets: page.bullets.slice(0, 2) }, none)).toEqual({
      refused: 'fewer than 3 points passed the checks',
    });
    // One "!" on the button is fine.
    expect(checkPage({ ...page, cta: 'Take a look!' }, none)).toHaveProperty('content');
  });

  it('builds a page where nothing written can become markup or script', () => {
    const html = renderPage(
      { ...page, headline: '<script>alert(1)</script>', bullets: ['<img src=x onerror=alert(1)>'] },
      {
        productTitle: 'Board "Pro" & co',
        price: '$19.99',
        targetUrl: 'javascript:alert(1)',
      },
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Board &quot;Pro&quot; &amp; co');
    // A target that is not http(s) never becomes a link.
    expect(html).toContain('href="#"');
    expect(escapeHtml(`'`)).toBe('&#39;');
  });
});

describe('landing pages through the API', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const generate = vi.fn<AiClient['generate']>();
  const ai = { provider: 'test', local: false, model: 'test-model', generate } as AiClient;
  let productId: string;

  const post = async (userId: string, path: string, body: object = {}) =>
    request(ctx.app)
      .post(`/api/v1${path}`)
      .set({ Authorization: await ctx.bearer(userId) })
      .send(body);
  const get = async (userId: string, path: string) =>
    request(ctx.app)
      .get(`/api/v1${path}`)
      .set({ Authorization: await ctx.bearer(userId) });

  beforeEach(async () => {
    generate.mockReset();
    ctx = await createTestContext({ ai: { ai } });
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    await ctx.repos.products.upsertMany(
      ORG_A.id,
      [
        {
          source: 'shopify',
          external_id: 'gid://shopify/Product/1',
          title: 'The Complete Snowboard',
          handle: 'the-complete-snowboard',
          description: 'A snowboard for every kind of day on the mountain.',
          online_store_url: 'https://shop.example/products/the-complete-snowboard',
          status: 'active',
          currency: 'USD',
          price_micros: 699_950_000,
          total_inventory: 10,
          source_updated_at: null,
        },
      ],
      new Date().toISOString(),
    );
    productId = [...ctx.products.values()][0]!.id;
  });

  const answer = (pages: object[]) =>
    generate.mockResolvedValue({
      output: { pages } as never,
      model: 'test-model',
      usage: { input_tokens: 800, output_tokens: 900 },
    });

  it('writes pages from the product’s facts, keeps those that pass, and builds them for preview', async () => {
    answer([
      { concept: 'product_spotlight', ...page },
      { concept: 'benefit_first', ...page, headline: 'BEST Board' },
    ]);
    const res = await post(CUSTOMER_A.id, '/org/landing-pages/generate', { product_id: productId });

    expect(res.status).toBe(201);
    expect(res.body.drafts).toEqual([
      expect.objectContaining({
        concept: 'product_spotlight',
        product_title: 'The Complete Snowboard',
        target_url: 'https://shop.example/products/the-complete-snowboard',
        html: expect.stringContaining('A Snowboard That Keeps Up With You'),
      }),
    ]);
    expect(res.body.refused).toEqual([
      { concept: 'Benefit first', why: 'the headline did not pass the checks' },
    ]);
    // The model is given the description, never an organization id.
    const { user } = generate.mock.calls[0]![0];
    expect(user).toContain('A snowboard for every kind of day');
    expect(user).not.toContain(ORG_A.id);
    expect(ctx.aiRuns.at(-1)).toMatchObject({ purpose: 'landing_pages', proposals_created: 1 });
    expect(ctx.auditEntries.at(-1)).toMatchObject({ action: 'landing_pages.generated' });
    expect((await get(MEMBER_A.id, '/org/landing-pages')).body.data).toHaveLength(1);
  });

  it('builds the usual address when Shopify gives none, and says so', async () => {
    const stored = ctx.products.get(productId)!;
    ctx.products.set(productId, { ...stored, online_store_url: null });
    ctx.connections.push({
      id: '11111111-0000-4000-8000-0000000000aa',
      organization_id: ORG_A.id,
      provider: 'shopify',
      status: 'connected',
      external_account_id: 'my-store.myshopify.com',
      account_name: null,
      pending_account_ids: [],
      account_options: [],
      login_account_id: null,
      connected_by: null,
      last_synced_at: null,
      connected_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-01T00:00:00.000Z',
    });
    answer([{ concept: 'product_spotlight', ...page }]);
    const res = await post(CUSTOMER_A.id, '/org/landing-pages/generate', { product_id: productId });
    expect(res.status).toBe(201);
    expect(res.body.drafts[0]).toMatchObject({
      target_url: 'https://my-store.myshopify.com/products/the-complete-snowboard',
      target_url_built: true,
    });
  });

  it('refuses before asking the AI when there is no address and none can be built', async () => {
    const stored = ctx.products.get(productId)!;
    // No store connection to build one from.
    ctx.products.set(productId, { ...stored, online_store_url: null });
    const res = await post(CUSTOMER_A.id, '/org/landing-pages/generate', { product_id: productId });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/cannot build one/);
    expect(generate).not.toHaveBeenCalled();
  });

  it('writes pages about the business from its website when it has no product', async () => {
    const profile = {
      ...emptyProfile(ORG_A.id),
      business_type: 'lead_generation' as const,
      website: 'https://www.insure.example',
      website_text: 'Family life insurance from a local agent who answers the phone.',
    };
    ctx.businessProfiles.set(ORG_A.id, profile);
    answer([{ concept: 'benefit_first', ...page, cta: 'Get a quote' }]);
    const res = await post(CUSTOMER_A.id, '/org/landing-pages/generate', {});

    expect(res.status).toBe(201);
    expect(res.body.drafts).toEqual([
      expect.objectContaining({
        product_id: null,
        product_title: 'insure.example',
        target_url: 'https://www.insure.example',
        target_url_built: false,
      }),
    ]);
    const { user } = generate.mock.calls[0]![0];
    expect(user).toContain('Family life insurance from a local agent');
    expect(user).not.toContain('"product"');
    // No product concept is offered for a business page.
    expect(user).not.toContain('product_spotlight');
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'landing_pages.generated',
      target_type: 'business_profile',
    });
    expect((await get(MEMBER_A.id, '/org/landing-pages')).body.data).toEqual([
      expect.objectContaining({ product_id: null, product_title: 'insure.example' }),
    ]);
  });

  it('asks for a website before writing a page about the business', async () => {
    const res = await post(CUSTOMER_A.id, '/org/landing-pages/generate', {});
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Add your website/);
    expect(generate).not.toHaveBeenCalled();
  });

  it('records a failed call', async () => {
    generate.mockRejectedValue(new AiError('unavailable', 'down'));
    const res = await post(CUSTOMER_A.id, '/org/landing-pages/generate', { product_id: productId });
    expect(res.status).toBe(409);
    expect(ctx.aiRuns.at(-1)).toMatchObject({ purpose: 'landing_pages', status: 'failed' });
  });

  it('lets only owners write or discard, and only their own', async () => {
    expect(
      (await post(MEMBER_A.id, '/org/landing-pages/generate', { product_id: productId })).status,
    ).toBe(403);
    expect(
      (await post(CUSTOMER_B.id, '/org/landing-pages/generate', { product_id: productId })).status,
    ).toBe(404);
    answer([{ concept: 'product_spotlight', ...page }]);
    const id = (await post(CUSTOMER_A.id, '/org/landing-pages/generate', { product_id: productId }))
      .body.drafts[0].id as string;
    expect((await post(CUSTOMER_B.id, `/org/landing-pages/${id}/discard`)).status).toBe(404);
    expect((await post(CUSTOMER_A.id, `/org/landing-pages/${id}/discard`)).body).toEqual({
      id,
      status: 'discarded',
    });
    expect((await get(CUSTOMER_A.id, '/org/landing-pages')).body.data).toEqual([]);
  });
});
