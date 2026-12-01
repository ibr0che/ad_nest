import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiClient } from '../lib/ai';
import type { Sandbox, SandboxProvider, SandboxSpec } from '../lib/sandbox';
import { createSandboxService } from '../services/sandboxService';
import { CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

const page = {
  headline: 'A Snowboard That Keeps Up With You',
  subheadline: 'Built for riders who want one board for the whole mountain.',
  bullets: ['Light enough to carry all day', 'Holds an edge on hard snow', 'Easy to turn'],
  sections: [{ title: 'Made for the whole day', body: 'From the first lift to the last run.' }],
  cta: 'See the board',
};

/** A sandbox provider that keeps written files in memory and serves index.html back. */
function fakeSandboxes(options: { failCreate?: boolean } = {}) {
  const specs: SandboxSpec[] = [];
  const destroyed: string[] = [];
  const files = new Map<string, string>();
  let count = 0;
  const provider: SandboxProvider = {
    name: 'fake',
    async create(spec) {
      specs.push(spec);
      if (options.failCreate) throw new Error('Daytona could not create a sandbox: no credit');
      count += 1;
      const id = `sbx-${count}`;
      const sandbox: Sandbox = {
        id,
        workDir: async () => '/home/daytona',
        run: async () => ({ exitCode: 0, output: 'Python 3.12.1' }),
        start: async () => undefined,
        async writeFiles(list) {
          for (const file of list) files.set(file.path, String(file.content));
        },
        preview: async (port, seconds) => ({
          url: `https://${port}-${id}.preview.example/?token=t`,
          expiresAt: new Date(Date.now() + seconds * 1000),
        }),
        async destroy() {
          destroyed.push(id);
        },
      };
      return sandbox;
    },
    close: async () => undefined,
  };
  const service = createSandboxService(provider, {
    logger: pino({ level: 'silent' }),
    maxMinutes: 15,
    sleep: async () => undefined,
    schedule: () => () => undefined,
    fetch: (async () =>
      new Response(files.get('/home/daytona/adnest-preview/index.html') ?? '')) as never,
  });
  return { service, specs, destroyed, files };
}

describe('landing page preview in a sandbox', () => {
  const generate = vi.fn<AiClient['generate']>();
  const ai = { provider: 'test', local: false, model: 'test-model', generate } as AiClient;
  let sandboxes: ReturnType<typeof fakeSandboxes>;
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  let pageId: string;

  const post = async (userId: string, path: string) =>
    request(ctx.app)
      .post(`/api/v1${path}`)
      .set({ Authorization: await ctx.bearer(userId) })
      .send({});

  let pageIds: string[] = [];

  async function setUp(
    fake = fakeSandboxes(),
    pages: object[] = [{ concept: 'product_spotlight', ...page }],
  ) {
    sandboxes = fake;
    ctx = await createTestContext({ ai: { ai }, sandboxes: fake.service });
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
    const productId = [...ctx.products.values()][0]!.id;
    generate.mockResolvedValue({
      output: { pages } as never,
      model: 'test-model',
      usage: { input_tokens: 800, output_tokens: 900 },
    });
    const made = await request(ctx.app)
      .post('/api/v1/org/landing-pages/generate')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) })
      .send({ product_id: productId });
    pageIds = made.body.drafts.map((d: { id: string }) => d.id);
    pageId = pageIds[0]!;
  }

  beforeEach(() => generate.mockReset());

  it('serves the page AdNest built from a sandbox and returns its address', async () => {
    await setUp();
    const list = await request(ctx.app)
      .get('/api/v1/org/landing-pages')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) });
    expect(list.body.sandbox_preview).toBe(true);

    const res = await post(CUSTOMER_A.id, `/org/landing-pages/${pageId}/preview`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: pageId,
      preview_url: `https://8080-sbx-1.preview.example/p/${pageId}/?token=t`,
      compare_url: null,
      variants: 1,
      expires_at: expect.any(String),
    });
    // The very page the Create tab shows, built and escaped by AdNest.
    expect(sandboxes.files.get('/home/daytona/adnest-preview/index.html')).toBe(
      list.body.data[0].html,
    );
    expect(sandboxes.files.get(`/home/daytona/adnest-preview/p/${pageId}/index.html`)).toBe(
      list.body.data[0].html,
    );
    expect(sandboxes.specs[0]!.labels).toEqual({ app: 'adnest', purpose: 'landing-page-preview' });
    // Kept ten minutes for the owner to look; not deleted yet.
    const minutes = (new Date(res.body.expires_at).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThanOrEqual(10);
    expect(sandboxes.destroyed).toEqual([]);
    // Nothing in AdNest's own records changes.
    expect(ctx.auditEntries.filter((e) => e.action.includes('preview'))).toEqual([]);
  });

  it('serves every variant of the product with a side-by-side page, from one link', async () => {
    await setUp(fakeSandboxes(), [
      { concept: 'product_spotlight', ...page },
      { concept: 'benefit_first', ...page, headline: 'One Board <b>for</b> Every Resort' },
    ]);
    expect(pageIds).toHaveLength(2);
    const [, second] = pageIds;

    const res = await post(CUSTOMER_A.id, `/org/landing-pages/${second}/preview`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      preview_url: `https://8080-sbx-1.preview.example/p/${second}/?token=t`,
      compare_url: 'https://8080-sbx-1.preview.example/?token=t',
      variants: 2,
    });
    const compare = sandboxes.files.get('/home/daytona/adnest-preview/index.html')!;
    for (const id of pageIds) {
      expect(compare).toContain(`src="/p/${id}/"`);
      expect(sandboxes.files.has(`/home/daytona/adnest-preview/p/${id}/index.html`)).toBe(true);
    }
    // Each variant shows in a frame that runs nothing, and written text stays text.
    expect(compare.match(/sandbox="allow-same-origin"/g)).toHaveLength(2);
    expect(compare).not.toMatch(/allow-scripts|allow-forms|allow-popups|allow-top/);
    expect(compare).toContain('One Board &lt;b&gt;for&lt;/b&gt; Every Resort');
    expect(compare).not.toContain('<b>for</b>');
    // One sandbox for both.
    expect(sandboxes.specs).toHaveLength(1);
  });

  it('replaces the organization’s previous preview with the new one', async () => {
    await setUp();
    await post(CUSTOMER_A.id, `/org/landing-pages/${pageId}/preview`);
    const second = await post(CUSTOMER_A.id, `/org/landing-pages/${pageId}/preview`);

    expect(second.status).toBe(200);
    expect(sandboxes.destroyed).toEqual(['sbx-1']);
    expect(sandboxes.service.running()).toBe(1);
  });

  it('says plainly when the preview could not be prepared, without Daytona details', async () => {
    await setUp(fakeSandboxes({ failCreate: true }));

    const res = await post(CUSTOMER_A.id, `/org/landing-pages/${pageId}/preview`);

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      'The preview could not be prepared. Try again in a minute.',
    );
  });

  it('is for owners of the page’s own organization, on a plan with landing pages', async () => {
    await setUp();
    expect((await post(MEMBER_A.id, `/org/landing-pages/${pageId}/preview`)).status).toBe(403);
    expect((await post(CUSTOMER_B.id, `/org/landing-pages/${pageId}/preview`)).status).toBe(404);
    expect(sandboxes.specs).toHaveLength(0);

    ctx.subscriptions.set(ORG_A.id, {
      ...ctx.subscriptions.get(ORG_A.id)!,
      plan_id: 'starter',
    });
    expect((await post(CUSTOMER_A.id, `/org/landing-pages/${pageId}/preview`)).status).toBe(403);
    expect(sandboxes.specs).toHaveLength(0);
  });

  it('refuses a discarded page', async () => {
    await setUp();
    await post(CUSTOMER_A.id, `/org/landing-pages/${pageId}/discard`);

    expect((await post(CUSTOMER_A.id, `/org/landing-pages/${pageId}/preview`)).status).toBe(409);
    expect(sandboxes.specs).toHaveLength(0);
  });

  it('is not offered when the server has no sandboxes', async () => {
    const plain = await createTestContext({ ai: { ai } });
    const list = await request(plain.app)
      .get('/api/v1/org/landing-pages')
      .set({ Authorization: await plain.bearer(CUSTOMER_A.id) });
    expect(list.body.sandbox_preview).toBe(false);

    const res = await request(plain.app)
      .post('/api/v1/org/landing-pages/00000000-0000-4000-8000-000000000000/preview')
      .set({ Authorization: await plain.bearer(CUSTOMER_A.id) })
      .send({});
    expect(res.status).toBe(409);
  });
});
