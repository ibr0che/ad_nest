import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusinessSummary, Capability, Connection } from '@adnest/shared';
import { createWriterStack } from '../autopilot/stack';
import { chooseWork, DEFAULT_WRITING, type WriterFacts } from '../autopilot/writer';
import { autopilotDecision, DEFAULT_SETTINGS } from '../autopilot/policy';
import { createEntitlementService } from '../entitlements/service';
import type { AiClient } from '../lib/ai';
import { unadvertisedBestSellers } from '../metrics/business';
import { emptyProfile } from '../services/businessProfileService';
import { CUSTOMER_A, ORG_A, ORG_B, createFakeRepos } from './helpers';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const ALL: Capability[] = [
  'AUTOPILOT',
  'CREATIVE_STUDIO',
  'CAMPAIGN_PLANNING',
  'CAMPAIGN_CREATION',
  'GOOGLE_ADS_WRITE',
];

// ---------------------------------------------------------------- the pure decision
const facts = (over: Partial<WriterFacts> = {}): WriterFacts => ({
  autopilotOn: true,
  writing: {
    ...DEFAULT_WRITING,
    write_ad_ideas: true,
    write_campaign_plans: true,
    write_followup_ads: true,
  },
  capabilities: new Set(ALL),
  googleAdsConnected: true,
  figuresAgeMs: HOUR,
  ideaBatchesThisWeek: 0,
  plansThisWeek: 0,
  adWaiting: false,
  planWaiting: false,
  freshIdeas: [],
  bestSellers: [],
  followUps: [],
  ...over,
});
const fresh = { campaign_id: 'c1', campaign_name: 'Mugs Search', change_pct: -32 };
const seller = { product_id: 'p1', title: 'Blue Mug', units_sold: 12 };
const followUp = { campaign_id: 'c2', campaign_name: 'Mugs - US' };

describe('chooseWork: what Autopilot writes, decided by code', () => {
  it('writes nothing unless Autopilot is on and the owner asked for something', () => {
    expect(chooseWork(facts({ autopilotOn: false, freshIdeas: [fresh] })).kind).toBe('none');
    expect(chooseWork(facts({ writing: DEFAULT_WRITING, freshIdeas: [fresh] })).kind).toBe('none');
    // Each kind only when its own switch is on.
    const onlyPlans = { ...DEFAULT_WRITING, write_campaign_plans: true };
    expect(chooseWork(facts({ writing: onlyPlans, freshIdeas: [fresh] })).kind).toBe('none');
    expect(chooseWork(facts({ writing: onlyPlans, bestSellers: [seller] })).kind).toBe(
      'campaign_plan',
    );
  });

  it('writes nothing without Google Ads, without campaigns, or from figures over a day old', () => {
    const everything = { freshIdeas: [fresh], bestSellers: [seller], followUps: [followUp] };
    expect(chooseWork(facts({ ...everything, googleAdsConnected: false })).kind).toBe('none');
    expect(chooseWork(facts({ ...everything, figuresAgeMs: null })).kind).toBe('none');
    expect(chooseWork(facts({ ...everything, figuresAgeMs: 25 * HOUR })).kind).toBe('none');
  });

  it('does one thing at a time: a worsening campaign, then a best seller, then a second ad', () => {
    const all = chooseWork(
      facts({ freshIdeas: [fresh], bestSellers: [seller], followUps: [followUp] }),
    );
    expect(all).toMatchObject({ kind: 'ad_ideas', campaign_id: 'c1' });
    expect(all.kind === 'ad_ideas' && all.reason).toMatch(/click rate of Mugs Search fell 32%/);
    const plan = chooseWork(facts({ bestSellers: [seller], followUps: [followUp] }));
    expect(plan).toMatchObject({ kind: 'campaign_plan', product_id: 'p1' });
    expect(plan.kind === 'campaign_plan' && plan.reason).toMatch(
      /Blue Mug sold 12 in the last 30 days and no campaign advertises it/,
    );
    expect(chooseWork(facts({ followUps: [followUp] }))).toMatchObject({
      kind: 'ad_ideas',
      campaign_id: 'c2',
    });
  });

  it('stops at the owner’s weekly numbers and while an earlier one still waits', () => {
    expect(chooseWork(facts({ freshIdeas: [fresh], ideaBatchesThisWeek: 2 })).kind).toBe('none');
    expect(chooseWork(facts({ bestSellers: [seller], plansThisWeek: 1 })).kind).toBe('none');
    expect(chooseWork(facts({ freshIdeas: [fresh], adWaiting: true })).kind).toBe('none');
    expect(chooseWork(facts({ bestSellers: [seller], planWaiting: true })).kind).toBe('none');
    // A waiting ad does not hold back a plan, nor the other way round.
    expect(
      chooseWork(facts({ freshIdeas: [fresh], bestSellers: [seller], adWaiting: true })).kind,
    ).toBe('campaign_plan');
    // The second ad shares the ad-idea number.
    expect(chooseWork(facts({ followUps: [followUp], ideaBatchesThisWeek: 2 })).kind).toBe('none');
  });

  it('needs the plan’s own capabilities for each kind', () => {
    const without = (capability: Capability) => new Set(ALL.filter((c) => c !== capability));
    expect(
      chooseWork(facts({ freshIdeas: [fresh], capabilities: without('CREATIVE_STUDIO') })).kind,
    ).toBe('none');
    expect(
      chooseWork(facts({ bestSellers: [seller], capabilities: without('CAMPAIGN_CREATION') })).kind,
    ).toBe('none');
    expect(
      chooseWork(facts({ bestSellers: [seller], capabilities: without('GOOGLE_ADS_WRITE') })).kind,
    ).toBe('none');
  });
});

describe('unadvertisedBestSellers', () => {
  const product = (id: string, units: number, contribution: number | null = 1) =>
    ({
      product_id: id,
      title: `Product ${id}`,
      units_sold: units,
      sales_micros: units * 10_000_000,
      contribution_micros: contribution,
    }) as BusinessSummary['products'][number];

  it('keeps products that sell, are in stock, lose no money and have no campaign or recent plan', () => {
    const summary = {
      products: [
        product('linked', 9),
        product('low', 8),
        product('loss', 7, -1),
        product('planned', 6),
        product('unsold', 0),
        product('second', 3),
        product('first', 5, null),
      ],
      product_links: [{ product_id: 'linked', confidence: 'uncertain' }],
      stock_alerts: [{ product_id: 'low' }],
    } as unknown as Pick<BusinessSummary, 'products' | 'product_links' | 'stock_alerts'>;
    expect(unadvertisedBestSellers(summary, ['planned', null]).map((p) => p.product_id)).toEqual([
      'first',
      'second',
    ]);
  });
});

// ---------------------------------------------------------------- the writer, end to end
describe('Autopilot writing after a sync', () => {
  let fakes: ReturnType<typeof createFakeRepos>;
  let clock: number;
  const generate = vi.fn<AiClient['generate']>();
  const ai = { provider: 'test', local: false, model: 'test-model', generate } as AiClient;
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  let campaignId: string;
  let productId: string;
  let summary: BusinessSummary;

  const writer = () =>
    createWriterStack({
      repos: fakes.repos,
      ai,
      entitlements: createEntitlementService(fakes.repos, { now: () => clock }),
      logger: logger as never,
      googleAds: {
        keywordContext: async () => ({
          keywords: [],
          adGroups: [{ id: '501', name: 'Mugs', campaign_external_id: '11' }],
          negatives: [],
          searchTerms: [],
        }),
        resolveLocations: async (_organizationId, names) => ({
          found: names.map((name) => ({ resource_name: 'geoTargetConstants/2840', name })),
          unknown: [],
        }),
      },
      // The store's orders are what make a best seller; the summary stands in for them.
      business: async () => summary,
      now: () => clock,
    });
  const waiting = () => [...fakes.approvals.values()].filter((a) => a.status === 'pending');
  const turnOn = async (writing: Partial<typeof DEFAULT_WRITING>) => {
    await fakes.repos.autopilotSettings.upsert(ORG_A.id, {
      ...DEFAULT_SETTINGS,
      enabled: true,
      updated_by: CUSTOMER_A.id,
    });
    await fakes.repos.autopilotWriting.upsert(
      ORG_A.id,
      { ...DEFAULT_WRITING, ...writing },
      CUSTOMER_A.id,
    );
  };
  const adAnswer = () => ({
    output: {
      drafts: [
        {
          concept: 'benefit_first',
          headlines: ['Handmade Mugs', 'Mugs Made By Hand', 'Shop Mugs Online'],
          descriptions: ['Mugs shaped and glazed by hand.', 'Find a mug you will keep using.'],
          path1: null,
          path2: null,
        },
      ],
    } as never,
    model: 'test-model',
    usage: { input_tokens: 500, output_tokens: 300 },
  });
  const planAnswer = () => ({
    output: {
      name: 'Blue Mug - US',
      summary: 'One product.',
      assumptions: [],
      negative_keywords: [{ text: 'jobs', match_type: 'phrase' }],
      ad_groups: ['Blue mug', 'Handmade mug'].map((name, i) => ({
        name,
        theme: name,
        keywords: ['buy', 'order', 'shop'].map((verb) => ({
          text: `${verb} ${name.toLowerCase()} ${i}`,
          match_type: 'phrase',
        })),
        negative_keywords: [],
        headlines: [
          'Blue Mugs Online',
          'Handmade Mugs',
          'Mugs Made By Hand',
          'Shop Mugs Online',
          'A Mug For Every Morning',
          'Order Your Mug',
        ],
        descriptions: ['Mugs shaped and glazed by hand.', 'Find a mug you will keep using.'],
        path1: null,
        path2: null,
      })),
    } as never,
    model: 'test-model',
    usage: { input_tokens: 900, output_tokens: 700 },
  });

  beforeEach(async () => {
    generate.mockReset();
    for (const fn of Object.values(logger)) fn.mockReset();
    fakes = createFakeRepos();
    clock = Date.parse('2026-12-01T12:00:00.000Z');
    const synced = new Date(clock - HOUR).toISOString();
    fakes.connections.push({
      id: 'aaaaaaaa-1111-4000-8000-000000000001',
      organization_id: ORG_A.id,
      provider: 'google_ads',
      status: 'connected',
      external_account_id: '1000000001',
      account_name: null,
      pending_account_ids: [],
      account_options: [],
      login_account_id: null,
      connected_by: null,
      last_synced_at: synced,
      connected_at: '2026-11-01T00:00:00.000Z',
      updated_at: synced,
    } satisfies Connection);
    await fakes.repos.campaigns.upsertMany(
      ORG_A.id,
      [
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
      ],
      synced,
    );
    campaignId = [...fakes.campaigns.values()].find((c) => c.organization_id === ORG_A.id)!.id;
    await fakes.repos.campaignLandingPages.replaceAll(
      ORG_A.id,
      [{ campaign_id: campaignId, url: 'https://shop.example/collections/mugs' }],
      synced,
    );
    await fakes.repos.products.upsertMany(
      ORG_A.id,
      [
        {
          source: 'shopify',
          external_id: 'gid://shopify/Product/1',
          title: 'Blue Mug',
          status: 'active',
          currency: 'USD',
          price_micros: 10_000_000,
          total_inventory: 5,
          source_updated_at: null,
        },
      ],
      synced,
    );
    productId = [...fakes.products.values()][0]!.id;
    await fakes.repos.businessProfiles.upsert(
      ORG_A.id,
      {
        ...emptyProfile(ORG_A.id),
        website: 'https://mugs.example.com',
        offering: 'handmade mugs',
        locations_served: ['United States'],
        currency: 'USD',
        monthly_ad_budget_micros: 912_000_000,
      },
      CUSTOMER_A.id,
    );
    summary = {
      period: { from: '2026-11-02', to: '2026-12-01', days: 30 },
      has_store: true,
      currency: 'USD',
      orders: 4,
      units_sold: 4,
      product_sales_micros: 40_000_000,
      refunded_micros: 0,
      sales_without_cost_micros: 0,
      cost_of_goods_micros: 20_000_000,
      estimated_contribution_micros: 20_000_000,
      ad_spend_micros: 0,
      ad_currency: 'USD',
      estimated_contribution_after_ads_micros: 20_000_000,
      unknown_because: null,
      unlinked_product_ad_spend_micros: 0,
      products: [
        {
          product_id: productId,
          title: 'Blue Mug',
          units_sold: 4,
          sales_micros: 40_000_000,
          contribution_micros: 20_000_000,
        },
      ],
      product_links: [],
      stock_alerts: [],
      advertised_products: [],
    } as unknown as BusinessSummary;
  });

  it('writes nothing until an owner asks for it', async () => {
    expect(await writer()(ORG_A.id)).toBe('none');
    await fakes.repos.autopilotSettings.upsert(ORG_A.id, {
      ...DEFAULT_SETTINGS,
      enabled: true,
      updated_by: CUSTOMER_A.id,
    });
    // Autopilot on, but none of the writing switches: still nothing, and no AI call.
    expect(await writer()(ORG_A.id)).toBe('none');
    expect(generate).not.toHaveBeenCalled();
    expect(waiting()).toEqual([]);
  });

  it('writes a campaign plan for a best seller nobody advertises and sends it for approval', async () => {
    await turnOn({ write_campaign_plans: true });
    generate.mockImplementation(async () => planAnswer());
    const did = await writer()(ORG_A.id);
    expect(did).toBe('campaign_plan');

    const [plan] = fakes.campaignPlans;
    expect(plan).toMatchObject({
      organization_id: ORG_A.id,
      product_id: productId,
      brief: 'Get more online orders for Blue Mug',
      // No author: Autopilot wrote it.
      created_by: null,
      status: 'proposed',
    });
    const [request] = waiting();
    expect(request).toMatchObject({
      kind: 'campaign.create',
      source: 'ai',
      requested_by: null,
      status: 'pending',
    });
    expect(request!.reason).toMatch(/^Written by Autopilot because Blue Mug sold 4/);
    // It waits for an owner: Autopilot's own policy never applies it.
    expect(
      autopilotDecision({ ...DEFAULT_SETTINGS, enabled: true }, request!, {
        campaign: null,
        enabledCampaigns: [],
        lastAutomaticChangeAt: null,
        now: clock,
      }),
    ).toMatchObject({ automatic: false });
    // Counted against the plan's usage like an owner's request; logged, not audited.
    await vi.waitFor(() =>
      expect(
        fakes.usageEvents.filter(
          (e) => e.feature === 'campaign_plan_generation' && e.status === 'counted',
        ),
      ).toHaveLength(1),
    );
    expect(fakes.auditEntries).toEqual([]);
    expect(fakes.aiRuns.at(-1)).toMatchObject({ requested_by: null, purpose: 'campaign_plan' });
  });

  it('does not write a second plan while the first waits, nor for the same product again', async () => {
    await turnOn({ write_campaign_plans: true, max_plans_per_week: 7 });
    generate.mockImplementation(async () => planAnswer());
    await writer()(ORG_A.id);
    generate.mockClear();
    expect(await writer()(ORG_A.id)).toBe('none');
    // Even once the owner has rejected it: the product is left alone for a month.
    const [request] = waiting();
    fakes.approvals.set(request!.id, { ...request!, status: 'rejected' });
    fakes.campaignPlans[0]!.status = 'discarded';
    expect(await writer()(ORG_A.id)).toBe('none');
    expect(generate).not.toHaveBeenCalled();
  });

  it('never writes for another organization’s products', async () => {
    await turnOn({ write_campaign_plans: true });
    generate.mockImplementation(async () => planAnswer());
    // Organization B has Autopilot off: nothing, whatever the store says.
    expect(await writer()(ORG_B.id)).toBe('none');
    expect(fakes.campaignPlans).toEqual([]);
  });

  it('writes nothing once the plan’s AI allowance is used up, and a failure never throws', async () => {
    await turnOn({ write_campaign_plans: true });
    generate.mockImplementation(async () => {
      throw new Error('the model is down');
    });
    expect(await writer()(ORG_A.id)).toBe('none');
    expect(logger.warn).toHaveBeenCalled();
    expect(fakes.campaignPlans).toEqual([]);
    // The reservation is given back: a failed attempt is not charged.
    await vi.waitFor(() =>
      expect(fakes.usageEvents.filter((e) => e.status === 'counted')).toEqual([]),
    );
  });

  it('leaves an organization alone for a day after a failure, in the same process', async () => {
    await turnOn({ write_campaign_plans: true });
    generate.mockImplementationOnce(async () => {
      throw new Error('the model is down');
    });
    generate.mockImplementation(async () => planAnswer());
    const run = writer();
    expect(await run(ORG_A.id)).toBe('none');
    expect(await run(ORG_A.id)).toBe('none');
    expect(generate).toHaveBeenCalledTimes(1);
    clock += DAY + HOUR;
    // A sync has run since: the figures are fresh again.
    const synced = fakes.campaigns.get(campaignId)!;
    fakes.campaigns.set(campaignId, {
      ...synced,
      synced_at: new Date(clock - HOUR).toISOString(),
    });
    expect(await run(ORG_A.id)).toBe('campaign_plan');
  });

  it('writes fresh ad ideas for a running campaign whose click rate fell', async () => {
    await turnOn({ write_ad_ideas: true });
    // Last week 1% of people clicked, the week before 3%: a clear fall on enough views.
    const today = new Date(clock).toISOString().slice(0, 10);
    const day = (offset: number, clicks: number) => ({
      campaign_id: campaignId,
      date: new Date(clock - offset * DAY).toISOString().slice(0, 10),
      impressions: 400,
      clicks,
      cost_micros: 1_000_000,
      conversions: 0,
      conversion_value_micros: 0,
    });
    await fakes.repos.metricsDaily.replaceRange(
      ORG_A.id,
      new Date(clock - 20 * DAY).toISOString().slice(0, 10),
      today,
      [
        ...[8, 9, 10, 11, 12, 13, 14].map((offset) => day(offset, 12)),
        ...[1, 2, 3, 4, 5, 6, 7].map((offset) => day(offset, 4)),
      ],
      new Date(clock - HOUR).toISOString(),
    );
    generate.mockImplementation(async () => adAnswer());
    expect(await writer()(ORG_A.id)).toBe('ad_ideas');
    const [request] = waiting();
    expect(request).toMatchObject({ kind: 'ad.create_rsa', source: 'ai', requested_by: null });
    expect(request!.reason).toMatch(/click rate of Mugs Search fell/);
    expect(fakes.adDrafts[0]).toMatchObject({ created_by: null, status: 'proposed' });
    await vi.waitFor(() =>
      expect(
        fakes.usageEvents.filter(
          (e) => e.feature === 'creative_generation' && e.status === 'counted',
        ),
      ).toHaveLength(1),
    );
  });

  it('writes a second ad for a campaign AdNest created, and sends the first idea for approval', async () => {
    await turnOn({ write_followup_ads: true });
    // The campaign came from one of AdNest's plans and has run for two weeks.
    fakes.campaignPlans.push({
      id: 'aaaaaaaa-0000-4000-8000-000000000999',
      organization_id: ORG_A.id,
      brief: 'Mugs',
      product_id: null,
      plan: {} as never,
      checks: {} as never,
      model: 'test-model',
      created_by: CUSTOMER_A.id,
      status: 'created',
      created_at: '2026-11-01T00:00:00.000Z',
      edited_at: null,
      edited_by: null,
      approval_request_id: null,
      google_resource_name: 'customers/1000000001/campaigns/11',
    } as never);
    const day = (offset: number, impressions: number) => ({
      campaign_id: campaignId,
      date: new Date(clock - offset * DAY).toISOString().slice(0, 10),
      impressions,
      clicks: 5,
      cost_micros: 1_000_000,
      conversions: 0,
      conversion_value_micros: 0,
    });
    await fakes.repos.metricsDaily.replaceRange(
      ORG_A.id,
      new Date(clock - 20 * DAY).toISOString().slice(0, 10),
      new Date(clock).toISOString().slice(0, 10),
      [day(18, 100), day(5, 150), day(2, 120)],
      new Date(clock - HOUR).toISOString(),
    );
    generate.mockImplementation(async () => adAnswer());
    expect(await writer()(ORG_A.id)).toBe('ad_ideas');

    const [draft] = fakes.adDrafts;
    expect(draft).toMatchObject({
      campaign_id: campaignId,
      ad_group_id: '501',
      created_by: null,
      status: 'proposed',
    });
    const [request] = waiting();
    expect(request).toMatchObject({ kind: 'ad.create_rsa', source: 'ai', requested_by: null });
    expect(request!.reason).toMatch(/second ad for Mugs Search/);
    expect(fakes.auditEntries).toEqual([]);

    // The same campaign is left alone for two weeks, and nothing more while that ad waits.
    generate.mockClear();
    expect(await writer()(ORG_A.id)).toBe('none');
    expect(generate).not.toHaveBeenCalled();
  });
});
