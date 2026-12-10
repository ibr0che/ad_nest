import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalCampaignCreate } from '@adnest/shared';
import type { AiClient } from '../lib/ai';
import { createGoogleAdsClient } from '../lib/googleAds';
import { createSecretBox } from '../lib/secretBox';
import { campaignCreateProblem } from '../policy/changePolicy';
import { campaignCreateOperations, createdCampaignName } from '../services/googleAdsCampaignCreate';
import { CUSTOMER_A, MEMBER_A, ORG_A, createTestContext, followConnectCallback } from './helpers';

const CLIENT = '1000000001';
const box = createSecretBox(randomBytes(32).toString('base64'));

const campaign = (overrides: Partial<ApprovalCampaignCreate> = {}): ApprovalCampaignCreate => ({
  plan_id: 'aaaaaaaa-0000-4000-8000-000000000001',
  name: 'Snowboards - US',
  currency: 'USD',
  daily_budget_micros: 15_000_000,
  bidding: { strategy: 'maximize_clicks', target_cpa_micros: null },
  geo_targets: [{ resource_name: 'geoTargetConstants/2840', name: 'United States' }],
  language: { resource_name: 'languageConstants/1000', name: 'English' },
  final_url: 'https://boards.example.com',
  ad_groups: [
    {
      name: 'Beginner boards',
      keywords: [
        { text: 'beginner snowboard', match_type: 'phrase' },
        { text: 'first snowboard', match_type: 'exact' },
      ],
      negative_keywords: [{ text: 'rental', match_type: 'exact' }],
      ad: {
        headlines: ['Beginner Snowboards', 'Boards For New Riders', 'Shop Snowboards Online'],
        descriptions: ['Snowboards picked for first days on the snow.', 'Find a board.'],
        path1: 'boards',
        path2: null,
      },
    },
  ],
  negative_keywords: [{ text: 'jobs', match_type: 'phrase' }],
  eu_political_advertising: 'does_not_contain',
  ...overrides,
});

describe('campaignCreateOperations', () => {
  const ops = campaignCreateOperations(CLIENT, campaign()) as Array<
    Record<string, { create: Record<string, unknown> }>
  >;
  const kinds = ops.map((op) => Object.keys(op)[0]);

  it('creates the parts in order, each after its parent, with temporary ids', () => {
    expect(kinds).toEqual([
      'campaignBudgetOperation',
      'campaignOperation',
      'campaignCriterionOperation', // location
      'campaignCriterionOperation', // language
      'campaignCriterionOperation', // negative
      'adGroupOperation',
      'adGroupCriterionOperation',
      'adGroupCriterionOperation',
      'adGroupCriterionOperation', // ad-group negative
      'adGroupAdOperation',
    ]);
    expect(ops[0]!.campaignBudgetOperation!.create).toMatchObject({
      resourceName: `customers/${CLIENT}/campaignBudgets/-1`,
      amountMicros: '15000000',
      explicitlyShared: false,
    });
    expect(ops[5]!.adGroupOperation!.create).toMatchObject({
      resourceName: `customers/${CLIENT}/adGroups/-3`,
      campaign: `customers/${CLIENT}/campaigns/-2`,
    });
  });

  it('creates the campaign paused, on Google Search only, with the declaration', () => {
    expect(ops[1]!.campaignOperation!.create).toMatchObject({
      status: 'PAUSED',
      advertisingChannelType: 'SEARCH',
      campaignBudget: `customers/${CLIENT}/campaignBudgets/-1`,
      networkSettings: {
        targetGoogleSearch: true,
        targetSearchNetwork: false,
        targetContentNetwork: false,
        targetPartnerSearchNetwork: false,
      },
      containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
      targetSpend: {},
    });
  });

  it('maps each bid strategy to Google’s fields', () => {
    const create = (bidding: ApprovalCampaignCreate['bidding']) =>
      (
        campaignCreateOperations(CLIENT, campaign({ bidding }))[1] as {
          campaignOperation: { create: Record<string, unknown> };
        }
      ).campaignOperation.create;
    expect(create({ strategy: 'maximize_conversions', target_cpa_micros: null })).toMatchObject({
      maximizeConversions: {},
    });
    expect(create({ strategy: 'target_cpa', target_cpa_micros: 20_000_000 })).toMatchObject({
      maximizeConversions: { targetCpaMicros: '20000000' },
    });
    expect(
      create({
        strategy: 'target_impression_share',
        target_cpa_micros: null,
        cpc_bid_ceiling_micros: 2_000_000,
      }),
    ).toMatchObject({
      targetImpressionShare: {
        location: 'TOP_OF_PAGE',
        locationFractionMicros: '500000',
        cpcBidCeilingMicros: '2000000',
      },
    });
  });

  it('sends nothing about conversions, and no audience or demographic targeting, without tracking', () => {
    for (const bidding of [
      { strategy: 'maximize_clicks' as const, target_cpa_micros: null },
      {
        strategy: 'target_impression_share' as const,
        target_cpa_micros: null,
        cpc_bid_ceiling_micros: 2_000_000,
      },
    ]) {
      const sent = JSON.stringify(
        campaignCreateOperations(CLIENT, campaign({ conversion_tracking_enabled: false, bidding })),
      );
      expect(sent).not.toMatch(/conversion|targetCpa|targetRoas/i);
      expect(sent).not.toMatch(/ageRange|gender|incomeRange|parentalStatus|userList|audience/i);
    }
  });

  it('finds the created campaign in Google’s results', () => {
    expect(
      createdCampaignName([
        { campaignBudgetResult: {} },
        { campaignResult: { resourceName: 'customers/1/campaigns/77' } },
      ]),
    ).toBe('customers/1/campaigns/77');
    expect(createdCampaignName([{}])).toBeNull();
  });
});

describe('campaignCreateProblem', () => {
  it('accepts a sound campaign and refuses what breaks the ceilings or Google’s rules', () => {
    expect(campaignCreateProblem(campaign())).toBeNull();
    expect(campaignCreateProblem(campaign({ daily_budget_micros: 20_000 * 1_000_000 }))).toMatch(
      /ceiling/,
    );
    expect(
      campaignCreateProblem(
        campaign({ bidding: { strategy: 'target_cpa', target_cpa_micros: null } }),
      ),
    ).toMatch(/target/);
    expect(
      campaignCreateProblem(
        campaign({ geo_targets: [{ resource_name: 'United States', name: 'x' }] }),
      ),
    ).toMatch(/locations/);
    expect(
      campaignCreateProblem(
        campaign({ negative_keywords: [{ text: 'snowboard', match_type: 'phrase' }] }),
      ),
    ).toMatch(/would block/);
    const group = campaign().ad_groups[0]!;
    expect(
      campaignCreateProblem(
        campaign({ ad_groups: [{ ...group, ad: { ...group.ad, headlines: ['One', 'Two'] } }] }),
      ),
    ).toMatch(/headlines/);
  });

  it('checks the bidding of a campaign without conversion tracking', () => {
    const share = (cpc_bid_ceiling_micros: number | null) => ({
      strategy: 'target_impression_share' as const,
      target_cpa_micros: null,
      cpc_bid_ceiling_micros,
    });
    // Awareness: a ceiling in whole cents, no more than the daily budget.
    expect(
      campaignCreateProblem(
        campaign({ conversion_tracking_enabled: false, bidding: share(2_000_000) }),
      ),
    ).toBeNull();
    expect(campaignCreateProblem(campaign({ bidding: share(null) }))).toMatch(/click/);
    expect(campaignCreateProblem(campaign({ bidding: share(20_000_000) }))).toMatch(/click/);
    expect(
      campaignCreateProblem(
        campaign({
          bidding: {
            strategy: 'maximize_clicks',
            target_cpa_micros: null,
            cpc_bid_ceiling_micros: 1,
          },
        }),
      ),
    ).toMatch(/click/);
    // Traffic: Maximize clicks. Bidding for conversions is refused without tracking.
    expect(campaignCreateProblem(campaign({ conversion_tracking_enabled: false }))).toBeNull();
    expect(
      campaignCreateProblem(
        campaign({
          conversion_tracking_enabled: false,
          bidding: { strategy: 'maximize_conversions', target_cpa_micros: null },
        }),
      ),
    ).toMatch(/without conversion tracking/);
    // Requests from before the choice existed (no flag) keep working, conversion bidding too.
    expect(
      campaignCreateProblem(
        campaign({ bidding: { strategy: 'maximize_conversions', target_cpa_micros: null } }),
      ),
    ).toBeNull();
  });

  it('refuses ad copy that implies knowing the reader’s sensitive circumstances', () => {
    const group = campaign().ad_groups[0]!;
    const withHeadline = (line: string) =>
      campaign({
        ad_groups: [{ ...group, ad: { ...group.ad, headlines: [...group.ad.headlines, line] } }],
      });
    expect(campaignCreateProblem(withHeadline('Are You Over 65?'))).toMatch(/age, health/);
    expect(campaignCreateProblem(withHeadline('Struggling With Debt?'))).toMatch(/age, health/);
    expect(campaignCreateProblem(withHeadline('Life Cover For Retirees'))).toBeNull();
  });
});

describe('creating a campaign from a plan', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  let google: {
    mutates: Array<{ validateOnly: boolean; operations: Array<Record<string, unknown>> }>;
    campaigns: Array<{ id: string; name: string }>;
    created: {
      name: string;
      budget: string;
      groups: string[];
      keywords: number;
      ads: number;
    } | null;
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const googleFetch = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const raw = String(init?.body ?? '');
    if (url === 'https://oauth2.googleapis.com/token') {
      return json(200, { access_token: 'access-1', refresh_token: 'refresh-1' });
    }
    if (url.endsWith('/customers:listAccessibleCustomers')) {
      return json(200, { resourceNames: [`customers/${CLIENT}`] });
    }
    if (url.endsWith('/geoTargetConstants:suggest')) {
      const names = (JSON.parse(raw) as { locationNames: { names: string[] } }).locationNames.names;
      return json(200, {
        geoTargetConstantSuggestions: names
          .filter((name) => name === 'United States')
          .map((name) => ({
            searchTerm: name,
            geoTargetConstant: {
              resourceName: 'geoTargetConstants/2840',
              canonicalName: 'United States',
              status: 'ENABLED',
            },
          })),
      });
    }
    if (url.endsWith(`/customers/${CLIENT}/googleAds:mutate`)) {
      const body = JSON.parse(raw) as {
        mutateOperations: Array<Record<string, { create: Record<string, unknown> }>>;
        validateOnly?: boolean;
      };
      google.mutates.push({
        validateOnly: body.validateOnly === true,
        operations: body.mutateOperations,
      });
      if (body.validateOnly) return json(200, {});
      const of = (kind: string) =>
        body.mutateOperations.filter((op) => op[kind]).map((op) => op[kind]!.create);
      const campaignCreate = of('campaignOperation')[0]!;
      google.created = {
        name: String(campaignCreate.name),
        budget: String(of('campaignBudgetOperation')[0]!.amountMicros),
        groups: of('adGroupOperation').map((g) => String(g.name)),
        keywords: of('adGroupCriterionOperation').filter((c) => !c.negative).length,
        ads: of('adGroupAdOperation').length,
      };
      google.campaigns.push({ id: '777', name: google.created.name });
      return json(200, {
        mutateOperationResponses: [
          { campaignBudgetResult: { resourceName: `customers/${CLIENT}/campaignBudgets/555` } },
          { campaignResult: { resourceName: `customers/${CLIENT}/campaigns/777` } },
        ],
      });
    }
    if (!url.endsWith(`/customers/${CLIENT}/googleAds:searchStream`))
      throw new Error(`Unexpected ${url}`);
    const query = String((JSON.parse(raw) as { query: string }).query);
    const c = google.created;
    const rows = query.includes('FROM customer_client')
      ? [{ customerClient: { id: CLIENT, descriptiveName: 'Shop', manager: false, level: '0' } }]
      : query.includes('SELECT campaign.id, campaign.name\n')
        ? google.campaigns.map((x) => ({ campaign: { id: x.id, name: x.name } }))
        : query.includes('campaign.advertising_channel_type') &&
            query.includes('WHERE campaign.id = 777') &&
            c
          ? [
              {
                campaign: { id: '777', status: 'PAUSED', advertisingChannelType: 'SEARCH' },
                campaignBudget: { amountMicros: c.budget },
              },
            ]
          : query.includes('FROM ad_group\n') && query.includes('campaign.id = 777') && c
            ? c.groups.map((name, i) => ({ adGroup: { id: String(900 + i), name } }))
            : query.includes('FROM ad_group_criterion') && query.includes('campaign.id = 777') && c
              ? Array.from({ length: c.keywords }, (_, i) => ({
                  adGroupCriterion: { criterionId: String(i) },
                }))
              : query.includes('FROM ad_group_ad') && query.includes('campaign.id = 777') && c
                ? Array.from({ length: c.ads }, (_, i) => ({
                    adGroupAd: { resourceName: `x~${i}` },
                  }))
                : [];
    return json(200, [{ results: rows }]);
  });

  const generate = vi.fn<AiClient['generate']>();
  const ai = {
    provider: 'ollama',
    local: true,
    model: 'test-model',
    generate,
  } as unknown as AiClient;
  const as = async (id: string) => ({ Authorization: await ctx.bearer(id) });
  const post = async (id: string, path: string, body: object = {}) =>
    request(ctx.app)
      .post(`/api/v1${path}`)
      .set(await as(id))
      .send(body);
  let planId: string;
  const edit = (overrides: Record<string, unknown> = {}) => ({
    name: 'Snowboards - US',
    daily_budget_micros: 15_000_000,
    bidding: { strategy: 'maximize_clicks', target_cpa_micros: null },
    locations: ['United States'],
    final_url: 'https://boards.example.com',
    ad_groups: campaign().ad_groups.map((g) => ({ ...g, theme: 'beginners' })),
    negative_keywords: [{ text: 'jobs', match_type: 'phrase' }],
    ...overrides,
  });

  beforeEach(async () => {
    google = { mutates: [], campaigns: [], created: null };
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
            descriptions: ['Snowboards picked for first days on the snow.', 'Find a board.'],
            path1: null,
            path2: null,
          },
        ],
      } as never,
      model: 'test-model-1',
      usage: { input_tokens: 1, output_tokens: 1 },
    }));
    ctx = await createTestContext({
      ai: { ai, now: () => new Date('2026-11-28T12:00:00Z') },
      googleAds: {
        client: createGoogleAdsClient({
          clientId: 'id',
          clientSecret: 'secret',
          fetch: googleFetch,
        }),
        box,
        redirectUri: 'http://localhost:4000/api/v1/connections/google-ads/callback',
        now: () => Date.parse('2026-11-28T12:00:00.000Z'),
      },
    });
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    const started = await post(CUSTOMER_A.id, '/org/connections/google_ads/start');
    const state = new URL(started.body.url).searchParams.get('state')!;
    await followConnectCallback(
      ctx,
      CUSTOMER_A.id,
      await request(ctx.app)
        .get('/api/v1/connections/google-ads/callback')
        .query({ code: 'c', state }),
    );
    const made = await post(CUSTOMER_A.id, '/org/campaign-plans/generate', {
      brief: 'Beginner snowboards',
    });
    planId = made.body.id;
  });

  const putEdit = async (body: object) =>
    request(ctx.app)
      .put(`/api/v1/org/campaign-plans/${planId}`)
      .set(await as(CUSTOMER_A.id))
      .send(body);

  it('refuses to propose a plan without a budget or with a place Google does not know', async () => {
    await putEdit(edit({ daily_budget_micros: null }));
    expect(
      (await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`)).body.error.message,
    ).toMatch(/daily budget/);
    await putEdit(edit({ locations: ['Atlantis'] }));
    const res = await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/does not recognise "Atlantis"/);
    expect(google.mutates).toEqual([]);
  });

  it('proposes, and on approval dry-runs, creates paused and reads back, once', async () => {
    await putEdit(edit());
    const proposed = await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    expect(proposed.status).toBe(201);
    expect(proposed.body.status).toBe('proposed');
    const [waiting] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    expect(waiting).toMatchObject({ campaign_id: null, status: 'pending' });
    expect(waiting!.proposed.campaign!.geo_targets).toEqual([
      { resource_name: 'geoTargetConstants/2840', name: 'United States' },
    ]);
    expect(waiting!.reason).toMatch(/declares to Google/);
    // Proposing sends nothing to Google but the location lookup.
    expect(google.mutates).toEqual([]);

    // Only an owner decides.
    expect(
      (await post(MEMBER_A.id, `/org/approvals/${waiting!.id}/decision`, { decision: 'approve' }))
        .status,
    ).toBe(403);
    const approved = await post(CUSTOMER_A.id, `/org/approvals/${waiting!.id}/decision`, {
      decision: 'approve',
    });
    expect(approved.status).toBe(200);
    expect(google.mutates.map((m) => m.validateOnly)).toEqual([true, false]);
    expect(google.created).toMatchObject({
      name: 'Snowboards - US',
      budget: '15000000',
      keywords: 2,
      ads: 1,
    });
    expect(ctx.campaignPlans[0]).toMatchObject({
      status: 'created',
      google_resource_name: `customers/${CLIENT}/campaigns/777`,
    });
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'approval.approved',
      metadata: expect.objectContaining({
        verified: true,
        created: `customers/${CLIENT}/campaigns/777`,
      }),
    });
    // Created plans cannot be proposed or edited again.
    expect((await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`)).status).toBe(409);
  });

  it('records a campaign already there from a lost answer instead of creating it twice', async () => {
    await putEdit(edit());
    await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    const [waiting] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    // As if an earlier attempt had created it but its answer never arrived.
    google.created = {
      name: 'Snowboards - US',
      budget: '15000000',
      groups: ['Beginner boards'],
      keywords: 2,
      ads: 1,
    };
    google.campaigns.push({ id: '777', name: 'Snowboards - US' });
    const res = await post(CUSTOMER_A.id, `/org/approvals/${waiting!.id}/decision`, {
      decision: 'approve',
    });
    expect(res.status).toBe(200);
    expect(google.mutates).toEqual([]);
    expect(ctx.auditEntries.at(-1)!.metadata).toMatchObject({ already_applied: true });
  });

  it('refuses when someone else’s campaign has the same name', async () => {
    await putEdit(edit());
    await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    const [waiting] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    google.campaigns.push({ id: '123', name: 'Snowboards - US' });
    const res = await post(CUSTOMER_A.id, `/org/approvals/${waiting!.id}/decision`, {
      decision: 'approve',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/already exists/);
    expect(google.mutates).toEqual([]);
    expect(ctx.campaignPlans[0]!.status).toBe('proposed');
  });

  describe('a plan that passes every check', () => {
    const saveProfile = async () =>
      request(ctx.app)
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
    const write = () =>
      post(CUSTOMER_A.id, '/org/campaign-plans/generate', { brief: 'Beginner snowboards' });
    const requests = () => [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');

    it('stays a draft while something creation needs is missing', () => {
      // The plan written in beforeEach: no budget, no locations, no page yet.
      expect(ctx.campaignPlans[0]!.status).toBe('draft');
      expect(requests()).toEqual([]);
    });

    it('is sent for approval as soon as it is written, and nothing reaches Google', async () => {
      expect((await saveProfile()).status).toBe(200);
      const made = await write();
      expect(made.status).toBe(201);
      expect(made.body.status).toBe('proposed');
      const [waiting] = requests();
      expect(waiting).toMatchObject({ status: 'pending', campaign_id: null });
      expect(made.body.approval_request_id).toBe(waiting!.id);
      expect(waiting!.proposed.campaign!.geo_targets).toEqual([
        { resource_name: 'geoTargetConstants/2840', name: 'United States' },
      ]);
      // Still the owner's decision: nothing is created until they approve.
      expect(google.mutates).toEqual([]);
      expect(ctx.auditEntries.slice(-2).map((e) => e.action)).toEqual([
        'campaign_plan.generated',
        'approval.requested',
      ]);
    });

    it('stays a draft on a plan that cannot create campaigns', async () => {
      await saveProfile();
      ctx.subscriptions.set(ORG_A.id, { ...ctx.subscriptions.get(ORG_A.id)!, plan_id: 'starter' });
      const made = await write();
      expect(made.status).toBe(201);
      expect(made.body.status).toBe('draft');
      expect(requests()).toEqual([]);
    });

    it('stays a draft when Google does not know a place, and the plan is still written', async () => {
      await saveProfile();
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
          locations_served: ['Atlantis'],
          currency: 'USD',
          monthly_ad_budget_micros: 912_000_000,
          average_order_value_micros: null,
          gross_margin_pct: 40,
          customer_lifetime_value_micros: null,
          seasonality: null,
          competitors: [],
        });
      const made = await write();
      expect(made.status).toBe(201);
      expect(made.body.status).toBe('draft');
      expect(requests()).toEqual([]);
    });

    it('can still be edited while it waits: its request is withdrawn first', async () => {
      await saveProfile();
      const made = await write();
      planId = made.body.id;
      const [waiting] = requests();
      // A change that fails the checks withdraws nothing.
      const bad = await putEdit(
        edit({ bidding: { strategy: 'maximize_conversions', target_cpa_micros: null } }),
      );
      expect(bad.status).toBe(400);
      expect(ctx.approvals.get(waiting!.id)!.status).toBe('pending');

      const saved = await putEdit(edit({ daily_budget_micros: 12_000_000 }));
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ status: 'draft', approval_request_id: null });
      expect(saved.body.plan.daily_budget_micros).toBe(12_000_000);
      expect(ctx.approvals.get(waiting!.id)).toMatchObject({
        status: 'rejected',
        decision_note: 'The plan was changed.',
      });
      expect(google.mutates).toEqual([]);
    });
  });

  it('discards a plan waiting for approval by rejecting its request first', async () => {
    await putEdit(edit());
    await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    const [waiting] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    // Members cannot, and nothing changes when they try.
    expect((await post(MEMBER_A.id, `/org/campaign-plans/${planId}/discard`)).status).toBe(403);
    expect(ctx.approvals.get(waiting!.id)!.status).toBe('pending');

    const res = await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/discard`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: planId, status: 'discarded' });
    expect(ctx.approvals.get(waiting!.id)).toMatchObject({
      status: 'rejected',
      decision_note: 'The plan was discarded.',
    });
    expect(ctx.campaignPlans[0]!.status).toBe('discarded');
    expect(google.mutates).toEqual([]);
    expect(ctx.auditEntries.slice(-2).map((e) => e.action)).toEqual([
      'approval.rejected',
      'campaign_plan.discarded',
    ]);
  });

  it('refuses to discard a plan already created in Google Ads', async () => {
    await putEdit(edit());
    await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    const [create] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    await post(CUSTOMER_A.id, `/org/approvals/${create!.id}/decision`, { decision: 'approve' });
    const res = await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/discard`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/already created in Google Ads/);
    expect(ctx.campaignPlans[0]!.status).toBe('created');
  });

  it('marks a created plan gone once a later sync does not find its campaign', async () => {
    await putEdit(edit());
    await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    const [create] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    await post(CUSTOMER_A.id, `/org/approvals/${create!.id}/decision`, { decision: 'approve' });
    const launch = async () =>
      (
        await request(ctx.app)
          .get('/api/v1/org/campaign-plans')
          .set(await as(CUSTOMER_A.id))
      ).body.data[0].launch as { campaign_id: string | null; gone: boolean };
    const connection = (await ctx.repos.connections.findByProvider(ORG_A.id, 'google_ads'))!;

    // The fake decides at 2026-06-04T00:00Z. A sync from before, or one already under way
    // then, says nothing about the new campaign.
    await ctx.repos.connections.markSynced(connection.id, '2026-06-03T00:00:00.000Z');
    expect(await launch()).toMatchObject({ campaign_id: null, gone: false });
    await ctx.repos.connections.markSynced(connection.id, '2026-06-04T00:01:00.000Z');
    expect((await launch()).gone).toBe(false);

    // A later sync that did not copy it: the campaign is no longer in Google Ads.
    await ctx.repos.connections.markSynced(connection.id, '2026-06-05T00:00:00.000Z');
    expect(await launch()).toMatchObject({ campaign_id: null, gone: true });

    // One that did copy it: listed as usual.
    await ctx.repos.campaigns.upsertMany(ORG_A.id, [
      {
        source: 'google_ads',
        external_id: '777',
        name: 'Snowboards - US',
        status: 'paused',
        currency: 'USD',
        daily_budget_micros: 15_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    expect(await launch()).toMatchObject({ gone: false });
    expect((await launch()).campaign_id).not.toBeNull();
  });

  it('launches a created campaign only once conversion tracking records, judged again on approval', async () => {
    await putEdit(edit());
    await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    const [create] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    await post(CUSTOMER_A.id, `/org/approvals/${create!.id}/decision`, { decision: 'approve' });
    // The next sync copies the campaign, paused.
    await ctx.repos.campaigns.upsertMany(ORG_A.id, [
      {
        source: 'google_ads',
        external_id: '777',
        name: 'Snowboards - US',
        status: 'paused',
        currency: 'USD',
        daily_budget_micros: 15_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    const id = [...ctx.campaigns.values()].find((c) => c.external_id === '777')!.id;
    const list = async () =>
      (
        await request(ctx.app)
          .get('/api/v1/org/campaign-plans')
          .set(await as(CUSTOMER_A.id))
      ).body.data as Array<{ launch?: Record<string, unknown> }>;
    expect((await list())[0]!.launch).toEqual({
      campaign_id: id,
      campaign_status: 'paused',
      blocked_because: expect.stringMatching(/has not read the account’s conversion tracking/),
      waiting_approval_id: null,
      gone: false,
    });

    const day = (daysAgo: number) =>
      new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    const tracking = (last: string | null) =>
      ctx.repos.accountSignals.replaceConversionActions(
        ORG_A.id,
        'connection',
        [
          {
            external_id: '1',
            name: 'Purchase',
            status: 'ENABLED',
            type: 'WEBPAGE',
            category: 'PURCHASE',
            primary_for_goal: true,
            include_in_conversions: true,
            last_conversion_date: last,
            last_tag_seen_date: null,
          },
        ],
        new Date().toISOString(),
      );
    const launch = () =>
      post(MEMBER_A.id, '/org/approvals', {
        kind: 'campaign.set_status',
        campaign_id: id,
        status: 'enabled',
      });

    await tracking(null);
    const refused = await launch();
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/never recorded a conversion/);

    await tracking(day(2));
    expect((await list())[0]!.launch!.blocked_because).toBeNull();
    const waiting = await launch();
    expect(waiting.status).toBe(201);
    expect((await list())[0]!.launch!.waiting_approval_id).toBe(waiting.body.id);

    // Tracking goes quiet before the decision: refused, nothing sent, still waiting.
    await tracking(day(60));
    const sent = google.mutates.length;
    const decided = await post(CUSTOMER_A.id, `/org/approvals/${waiting.body.id}/decision`, {
      decision: 'approve',
    });
    expect(decided.status).toBe(409);
    expect(decided.body.error.message).toMatch(/no conversion was recorded in the last 30 days/);
    expect(google.mutates).toHaveLength(sent);
    expect(ctx.approvals.get(waiting.body.id)!.status).toBe('pending');
  });

  it('creates a campaign without conversion tracking, sends nothing about conversions and may launch it', async () => {
    const saved = await putEdit(
      edit({
        conversion_tracking_enabled: false,
        objective: 'awareness',
        bidding: {
          strategy: 'maximize_clicks',
          target_cpa_micros: null,
          cpc_bid_ceiling_micros: 1_500_000,
        },
      }),
    );
    expect(saved.status).toBe(200);
    // The objective decides the bidding; nothing about conversions is required.
    expect(saved.body.plan).toMatchObject({
      conversion_tracking_enabled: false,
      objective: 'awareness',
      bidding: { strategy: 'target_impression_share', cpc_bid_ceiling_micros: 1_500_000 },
    });
    expect(saved.body.checks.launch_requirements).toContainEqual(
      expect.objectContaining({ what: 'Conversion tracking', done: true }),
    );
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'campaign_plan.edited',
      metadata: { conversion_tracking_enabled: false, objective: 'awareness' },
    });

    // No conversion action is set up at all: proposing is not blocked.
    const proposed = await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    expect(proposed.status).toBe(201);
    const [create] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    expect(create!.proposed.campaign).toMatchObject({
      conversion_tracking_enabled: false,
      bidding: { strategy: 'target_impression_share', cpc_bid_ceiling_micros: 1_500_000 },
    });
    const approved = await post(CUSTOMER_A.id, `/org/approvals/${create!.id}/decision`, {
      decision: 'approve',
    });
    expect(approved.status).toBe(200);
    expect(google.mutates.map((m) => m.validateOnly)).toEqual([true, false]);
    for (const mutate of google.mutates) {
      expect(JSON.stringify(mutate.operations)).not.toMatch(/conversion|targetCpa/i);
    }
    expect(JSON.stringify(google.mutates[1]!.operations)).toMatch(/targetImpressionShare/);

    // Launching is not held back by conversion tracking that never recorded.
    await ctx.repos.campaigns.upsertMany(ORG_A.id, [
      {
        source: 'google_ads',
        external_id: '777',
        name: 'Snowboards - US',
        status: 'paused',
        currency: 'USD',
        daily_budget_micros: 15_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    const id = [...ctx.campaigns.values()].find((c) => c.external_id === '777')!.id;
    const plans = await request(ctx.app)
      .get('/api/v1/org/campaign-plans')
      .set(await as(CUSTOMER_A.id));
    expect(plans.body.data[0].launch.blocked_because).toBeNull();
    const launch = await post(MEMBER_A.id, '/org/approvals', {
      kind: 'campaign.set_status',
      campaign_id: id,
      status: 'enabled',
    });
    expect(launch.status).toBe(201);
  });

  it('validates the choice: an objective without tracking, a ceiling for awareness', async () => {
    const off = (overrides: Record<string, unknown>) =>
      putEdit(edit({ conversion_tracking_enabled: false, ...overrides }));
    expect((await off({})).body.error.message).toMatch(/traffic or awareness/);
    expect((await off({ objective: 'awareness' })).body.error.message).toMatch(
      /highest amount to pay for a click/,
    );
    // With tracking on, impression share bidding and (without recording tracking) conversion
    // bidding stay refused, as before.
    expect(
      (
        await putEdit(
          edit({
            bidding: {
              strategy: 'target_impression_share',
              target_cpa_micros: null,
              cpc_bid_ceiling_micros: 1_000_000,
            },
          }),
        )
      ).body.error.message,
    ).toMatch(/without conversion tracking/);
    expect(
      (
        await putEdit(
          edit({ bidding: { strategy: 'maximize_conversions', target_cpa_micros: null } }),
        )
      ).status,
    ).toBe(400);

    // Traffic: Maximize clicks; switching tracking back on drops the objective.
    const traffic = await off({ objective: 'traffic' });
    expect(traffic.body.plan).toMatchObject({
      conversion_tracking_enabled: false,
      objective: 'traffic',
      bidding: { strategy: 'maximize_clicks', target_cpa_micros: null },
    });
    const back = await putEdit(edit({ conversion_tracking_enabled: true }));
    expect(back.body.plan.conversion_tracking_enabled).toBeUndefined();
    expect(back.body.plan.objective).toBeUndefined();
    expect(back.body.checks.launch_requirements).toContainEqual(
      expect.objectContaining({ what: 'Conversion tracking records results', done: false }),
    );
  });

  it('keeps the earlier choice when an edit leaves it out', async () => {
    await putEdit(edit({ conversion_tracking_enabled: false, objective: 'traffic' }));
    const again = await putEdit(edit({ name: 'Snowboards - United States' }));
    expect(again.body.plan).toMatchObject({
      conversion_tracking_enabled: false,
      objective: 'traffic',
    });
  });

  it('turns the plan back into a draft when the request is rejected', async () => {
    await putEdit(edit());
    await post(CUSTOMER_A.id, `/org/campaign-plans/${planId}/propose`);
    const [waiting] = [...ctx.approvals.values()].filter((a) => a.kind === 'campaign.create');
    await post(CUSTOMER_A.id, `/org/approvals/${waiting!.id}/decision`, { decision: 'reject' });
    expect(ctx.campaignPlans[0]).toMatchObject({ status: 'draft', approval_request_id: null });
    expect(google.mutates).toEqual([]);
  });
});
