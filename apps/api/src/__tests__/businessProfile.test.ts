import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusinessSummary } from '@adnest/shared';
import type { AiClient } from '../lib/ai';
import { buildSuggestionRequest } from '../ai/suggestionPrompt';
import { badRequest } from '../lib/errors';
import { fetchPageText } from '../lib/webpage';
import { emptyProfile, missingAnswers, storeFigures } from '../services/businessProfileService';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createTestContext,
} from './helpers';

// The real fetch would open the network: only the page reader is replaced.
vi.mock('../lib/webpage', () => ({ fetchPageText: vi.fn() }));

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

const generate = vi.fn<AiClient['generate']>();
const ai = {
  provider: 'ollama',
  local: true,
  model: 'test-model',
  generate,
} as unknown as AiClient;

beforeEach(async () => {
  generate.mockReset();
  generate.mockImplementation(async () => ({
    output: { summary: 'Nothing to change.', proposals: [] } as never,
    model: 'test-model-1',
    usage: { input_tokens: 10, output_tokens: 10 },
  }));
  ctx = await createTestContext({ ai: { ai, now: () => new Date('2026-06-20T12:00:00Z') } });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const getProfile = async (userId: string) =>
  request(ctx.app)
    .get('/api/v1/org/business-profile')
    .set(await as(userId));
const putProfile = async (userId: string, body: unknown) =>
  request(ctx.app)
    .put('/api/v1/org/business-profile')
    .set(await as(userId))
    .send(body as object);

const ANSWERS = {
  business_type: 'local_service',
  industry: 'Roofing',
  website: 'https://roofs.example.com',
  offering: 'Roof repair and replacement',
  target_customer: 'Home owners',
  primary_goal: 'phone_calls',
  conversion_definition: 'A call longer than 60 seconds',
  locations_served: ['San Diego, CA'],
  currency: 'USD',
  monthly_ad_budget_micros: 2_000_000_000,
  average_order_value_micros: null,
  gross_margin_pct: 40,
  customer_lifetime_value_micros: null,
  seasonality: null,
  competitors: [],
};

describe('GET /org/business-profile', () => {
  it('starts empty and lists what would change the advice', async () => {
    const res = await getProfile(CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(res.body.profile).toEqual(emptyProfile(ORG_A.id));
    expect(res.body.from_store).toBeNull();
    expect(res.body.missing.map((m: { field: string }) => m.field)).toEqual([
      'business_type',
      'primary_goal',
      'offering',
      'locations_served',
      'monthly_ad_budget_micros',
      'gross_margin_pct',
    ]);
  });

  it('lets a member read what an owner saved, and never shows it to another organization', async () => {
    await putProfile(CUSTOMER_A.id, ANSWERS);
    const member = await getProfile(MEMBER_A.id);
    expect(member.body.profile).toMatchObject({ ...ANSWERS, organization_id: ORG_A.id });
    expect(member.body.missing).toEqual([]);

    const other = await getProfile(CUSTOMER_B.id);
    expect(other.body.profile).toEqual(emptyProfile(ORG_B.id));
  });

  it('is refused to admins, who have no organization', async () => {
    expect((await getProfile(ADMIN.id)).status).toBe(403);
  });
});

describe('PUT /org/business-profile', () => {
  it('saves the answers and records which ones changed, not their text', async () => {
    const res = await putProfile(CUSTOMER_A.id, ANSWERS);
    expect(res.status).toBe(200);
    expect(res.body.profile).toMatchObject({ ...ANSWERS, updated_by: CUSTOMER_A.id });
    const entry = ctx.auditEntries.at(-1)!;
    expect(entry).toMatchObject({
      organization_id: ORG_A.id,
      action: 'business_profile.updated',
      target_type: 'business_profile',
    });
    expect(entry.metadata.changed).toContain('offering');
    expect(JSON.stringify(entry.metadata)).not.toContain('Roof repair');
  });

  it('records nothing when nothing changed', async () => {
    await putProfile(CUSTOMER_A.id, ANSWERS);
    const before = ctx.auditEntries.length;
    await putProfile(CUSTOMER_A.id, ANSWERS);
    expect(ctx.auditEntries.length).toBe(before);
  });

  it('turns empty text into null and trims', async () => {
    const res = await putProfile(CUSTOMER_A.id, {
      ...ANSWERS,
      industry: '',
      offering: '  Roofs  ',
    });
    expect(res.body.profile).toMatchObject({ industry: null, offering: 'Roofs' });
  });

  it('is for owners only', async () => {
    const res = await putProfile(MEMBER_A.id, ANSWERS);
    expect(res.status).toBe(403);
    expect((await getProfile(CUSTOMER_A.id)).body.profile.updated_at).toBeNull();
  });

  it.each([
    ['an unknown goal', { primary_goal: 'world_domination' }],
    ['a margin over 100%', { gross_margin_pct: 120 }],
    ['a website that is not a web address', { website: 'javascript:alert(1)' }],
    ['the same location twice', { locations_served: ['Austin', 'austin'] }],
    ['too many locations', { locations_served: Array.from({ length: 21 }, (_, i) => `City ${i}`) }],
    ['a budget in fractions of a cent', { monthly_ad_budget_micros: 1_000_001 }],
    ['an organization id', { organization_id: ORG_B.id }],
  ])('refuses %s', async (_, change) => {
    const res = await putProfile(CUSTOMER_A.id, { ...ANSWERS, ...change });
    expect(res.status).toBe(400);
  });
});

describe('POST /org/business-profile/website', () => {
  const readWebsite = async (userId: string) =>
    request(ctx.app)
      .post('/api/v1/org/business-profile/website')
      .set(await as(userId));

  beforeEach(() => {
    vi.mocked(fetchPageText).mockReset();
    vi.mocked(fetchPageText).mockResolvedValue('Roofs\nWe repair roofs in San Diego');
  });

  it('reads the saved address once, keeps the text and records it without the text', async () => {
    await putProfile(CUSTOMER_A.id, ANSWERS);
    const res = await readWebsite(CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(res.body.profile).toMatchObject({
      website_text: 'Roofs\nWe repair roofs in San Diego',
      website_read_at: expect.any(String),
    });
    expect(fetchPageText).toHaveBeenCalledExactlyOnceWith('https://roofs.example.com');
    const entry = ctx.auditEntries.at(-1)!;
    expect(entry).toMatchObject({
      action: 'business_profile.website_read',
      organization_id: ORG_A.id,
    });
    expect(JSON.stringify(entry.metadata)).not.toContain('San Diego');
  });

  it('asks for an address first, and is for owners only', async () => {
    expect((await readWebsite(CUSTOMER_A.id)).status).toBe(400);
    await putProfile(CUSTOMER_A.id, ANSWERS);
    expect((await readWebsite(MEMBER_A.id)).status).toBe(403);
    expect(fetchPageText).not.toHaveBeenCalled();
  });

  it('passes on why a page cannot be read', async () => {
    vi.mocked(fetchPageText).mockRejectedValue(badRequest('AdNest could not find that website.'));
    await putProfile(CUSTOMER_A.id, ANSWERS);
    const res = await readWebsite(CUSTOMER_A.id);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('AdNest could not find that website.');
  });

  it('forgets the text when the address changes, not when other answers do', async () => {
    await putProfile(CUSTOMER_A.id, ANSWERS);
    await readWebsite(CUSTOMER_A.id);
    const other = await putProfile(CUSTOMER_A.id, { ...ANSWERS, industry: 'Gutters' });
    expect(other.body.profile.website_text).not.toBeNull();
    const moved = await putProfile(CUSTOMER_A.id, {
      ...ANSWERS,
      website: 'https://new.example.com',
    });
    expect(moved.body.profile).toMatchObject({ website_text: null, website_read_at: null });
  });

  it('is given to the AI as data', async () => {
    await request(ctx.app)
      .post(`/api/v1/admin/organizations/${ORG_A.id}/sample-campaigns`)
      .set(await as(ADMIN.id));
    await putProfile(CUSTOMER_A.id, ANSWERS);
    await readWebsite(CUSTOMER_A.id);
    await request(ctx.app)
      .post('/api/v1/org/approvals/suggest')
      .set(await as(CUSTOMER_A.id));
    const { user } = generate.mock.calls.at(-1)![0];
    expect(user).toContain('We repair roofs in San Diego');
  });
});

const summary = (overrides: Partial<BusinessSummary> = {}): BusinessSummary =>
  ({
    has_store: true,
    currency: 'USD',
    period: { from: '2026-05-21', to: '2026-06-19', days: 30 },
    orders: 4,
    product_sales_micros: 200_000_000,
    estimated_contribution_micros: 80_000_000,
    ...overrides,
  }) as BusinessSummary;

describe('what the store already shows', () => {
  it('works out order value and margin in code', () => {
    expect(storeFigures(summary())).toMatchObject({
      average_order_value_micros: 50_000_000,
      gross_margin_pct: 40,
      orders: 4,
    });
    expect(storeFigures(summary({ orders: 0, estimated_contribution_micros: null }))).toMatchObject(
      { average_order_value_micros: null, gross_margin_pct: null },
    );
    expect(storeFigures(null)).toBeNull();
    expect(storeFigures(summary({ has_store: false }))).toBeNull();
  });

  it('is never asked for again', () => {
    const profile = { ...emptyProfile(ORG_A.id), business_type: 'online_store' as const };
    const fields = (fromStore: ReturnType<typeof storeFigures>) =>
      missingAnswers(profile, fromStore).map((m) => m.field);
    expect(fields(null)).toEqual(
      expect.arrayContaining(['offering', 'average_order_value_micros', 'gross_margin_pct']),
    );
    const known = fields(storeFigures(summary()));
    expect(known).not.toContain('offering');
    expect(known).not.toContain('average_order_value_micros');
    expect(known).not.toContain('gross_margin_pct');
  });

  it('asks what counts as a result only for lead, call and visit goals', () => {
    const base = emptyProfile(ORG_A.id);
    const fields = (primary_goal: typeof base.primary_goal) =>
      missingAnswers({ ...base, primary_goal }, null).map((m) => m.field);
    expect(fields('leads')).toContain('conversion_definition');
    expect(fields('online_sales')).not.toContain('conversion_definition');
  });
});

describe('the AI is told about the business', () => {
  const shownData = () => {
    const { user } = generate.mock.calls.at(-1)![0];
    return JSON.parse(
      user.slice(user.indexOf('<account_data>') + 14, user.indexOf('</account_data>')),
    );
  };

  it('gets the owner’s answers, money in units, and what is still unknown', async () => {
    await request(ctx.app)
      .post(`/api/v1/admin/organizations/${ORG_A.id}/sample-campaigns`)
      .set(await as(ADMIN.id));
    await putProfile(CUSTOMER_A.id, { ...ANSWERS, gross_margin_pct: null });
    const res = await request(ctx.app)
      .post('/api/v1/org/approvals/suggest')
      .set(await as(CUSTOMER_A.id));
    expect(res.status).toBe(200);

    const data = shownData();
    expect(data.business_profile).toMatchObject({
      business_type: 'local_service',
      main_goal: 'phone_calls',
      what_they_sell: 'Roof repair and replacement',
      locations_served: ['San Diego, CA'],
      monthly_ad_budget: 2000,
    });
    expect(data.unknown_answers.map((m: { field: string }) => m.field)).toEqual([
      'gross_margin_pct',
    ]);
    expect(JSON.stringify(data)).not.toContain(ORG_A.id);
    expect(generate.mock.calls.at(-1)![0].system).toContain('business_profile');
  });
});

describe('budgets compared in code', () => {
  it('gives the enabled campaigns’ budgets over a month against the owner’s budget', () => {
    const campaign = (id: string, daily: number | null, status: 'enabled' | 'paused') => ({
      id,
      organization_id: ORG_A.id,
      source: 'google_ads',
      external_id: id,
      name: id,
      status,
      currency: 'USD',
      daily_budget_micros: daily,
      spend_month_micros: 0,
      clicks_month: 0,
      conversions_month: 0,
      synced_at: '2026-11-28T08:00:00.000Z',
      created_at: '2026-11-01T00:00:00.000Z',
    });
    const profile = { ...emptyProfile(ORG_A.id), monthly_ad_budget_micros: 1_500_000_000 };
    const user = buildSuggestionRequest({
      campaigns: [
        campaign('a', 50_000_000, 'enabled'),
        campaign('b', 15_000_000, 'enabled'),
        campaign('c', 40_000_000, 'paused'),
      ] as never,
      budget: null,
      products: [],
      productTotal: 0,
      pending: [],
      decided: [],
      profile: { profile, missing: [] },
      today: new Date('2026-11-28T12:00:00Z'),
    });
    const data = JSON.parse(
      user.slice(user.indexOf('<account_data>') + 14, user.indexOf('</account_data>')),
    );
    // (50 + 15) × 30.4 = 1,976, which is 31.7% over 1,500.
    expect(data.business_profile).toMatchObject({
      enabled_campaign_budgets_per_month: 1976,
      enabled_campaign_budgets_vs_monthly_ad_budget_pct: 31.7,
    });
  });
});
