import { randomBytes } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleAdsClient, googleErrorDetail } from '../lib/googleAds';
import { createSecretBox } from '../lib/secretBox';
import { createJobHandlers } from '../worker/jobs';
import { createWorker } from '../worker/runner';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  createTestContext,
  followConnectCallback,
} from './helpers';

const MANAGER = '9000000001';
const CLIENT = '1000000001';
const REDIRECT_URI = 'http://localhost:4000/api/v1/connections/google-ads/callback';
const box = createSecretBox(randomBytes(32).toString('base64'));

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
type Call = {
  url: string;
  body: Record<string, unknown>;
  login: string | null;
  auth: string | null;
};
let calls: Call[];
/** What the pretend Google answers; tests change these. */
let google: {
  accessible: string[];
  /** customer_client rows, by the account that was asked. */
  clients: Record<string, unknown[]>;
  campaigns: unknown[];
  metrics: unknown[];
  /** Rows for the daily-figures query, and how Google answers it. */
  daily: unknown[];
  dailyStatus: number;
  /** Rows for the product figures (shopping_performance_view), and how Google answers it. */
  products: unknown[];
  productsStatus: number;
  /** Rows for the ads' final URLs (ad_group_ad). */
  ads: unknown[];
  /** The ad group an ad is created in: which campaign holds it, or missing. */
  adGroup: { id: string; campaign: string; status: string } | null;
  /** Responsive search ads in that ad group, as Google returns them. */
  rsas: Array<{ adGroupAd: Record<string, unknown> }>;
  refresh: { status: number; body: unknown };
  queryStatus: number;
  mutateStatus: number;
  /** What a refused change is answered with. */
  mutateError: unknown;
  /** The campaigns' budget is shared with other campaigns. */
  budgetShared: boolean;
  /** Google answers changes with success but keeps nothing (to test the read-back). */
  forgetChanges: boolean;
  /** The next real change is made, but its answer is lost on the way back. */
  dropAnswer: boolean;
  /** Rows for the conversion actions and recommendations queries, and how the latter is answered. */
  conversionActions?: unknown[];
  recommendations?: unknown[];
  recommendationsStatus?: number;
};

const campaignRow = (id: number, name: string, status: string, budgetMicros: number | null) => ({
  campaign: { id: String(id), name, status, resourceName: `customers/${CLIENT}/campaigns/${id}` },
  campaignBudget: budgetMicros === null ? {} : { amountMicros: String(budgetMicros) },
  customer: { currencyCode: 'EUR' },
});
const metricRow = (id: number, costMicros: number, clicks: number, conversions: number) => ({
  campaign: { id: String(id) },
  metrics: { costMicros: String(costMicros), clicks: String(clicks), conversions },
});

type LiveCampaign = ReturnType<typeof campaignRow>;
const liveCampaigns = () => google.campaigns as LiveCampaign[];
const budgetOf = (campaignId: string) => `customers/${CLIENT}/campaignBudgets/${campaignId}0`;

const googleFetch = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  const headers = new Headers(init?.headers);
  const raw = String(init?.body ?? '');
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  if (url === 'https://oauth2.googleapis.com/token') {
    const params = new URLSearchParams(raw);
    return params.get('grant_type') === 'refresh_token'
      ? json(google.refresh.status, google.refresh.body)
      : json(200, { access_token: 'access-1', refresh_token: 'refresh-1' });
  }
  if (url === 'https://oauth2.googleapis.com/revoke') return json(200, {});
  if (url.endsWith('/customers:listAccessibleCustomers')) {
    return json(200, { resourceNames: google.accessible.map((id) => `customers/${id}`) });
  }

  const body = JSON.parse(raw) as Record<string, unknown>;
  calls.push({
    url,
    body,
    login: headers.get('login-customer-id'),
    auth: headers.get('Authorization'),
  });
  const search = /\/v26\/customers\/(\d+)\/googleAds:searchStream$/.exec(url);
  if (search) {
    const query = String(body.query);
    if (query.includes('FROM customer_client')) {
      const rows = google.clients[search[1]!];
      return rows ? json(200, [{ results: rows }]) : json(403, { error: { status: 'DENIED' } });
    }
    if (google.queryStatus !== 200) return json(google.queryStatus, { error: {} });
    if (query.includes('campaign.campaign_budget')) {
      const id = /campaign\.id = (\d+)/.exec(query)![1]!;
      const found = liveCampaigns().find((row) => row.campaign.id === id);
      return json(
        200,
        found
          ? [
              {
                results: [
                  {
                    campaign: {
                      resourceName: found.campaign.resourceName,
                      status: found.campaign.status,
                      campaignBudget: budgetOf(id),
                    },
                    campaignBudget: {
                      ...found.campaignBudget,
                      explicitlyShared: google.budgetShared,
                      referenceCount: google.budgetShared ? '2' : '1',
                    },
                  },
                ],
              },
            ]
          : [],
      );
    }
    if (query.includes('FROM shopping_performance_view')) {
      return google.productsStatus === 200
        ? json(200, [{ results: google.products }])
        : json(google.productsStatus, {
            error: { message: 'Bad query', details: [{ errors: [{ message: 'Not allowed' }] }] },
          });
    }
    if (query.includes("ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD'")) {
      return json(200, [{ results: google.rsas }]);
    }
    if (query.includes('FROM conversion_action')) {
      return json(200, [{ results: google.conversionActions ?? [] }]);
    }
    if (query.includes('FROM recommendation')) {
      return (google.recommendationsStatus ?? 200) === 200
        ? json(200, [{ results: google.recommendations ?? [] }])
        : json(google.recommendationsStatus!, { error: { message: 'Not allowed' } });
    }
    if (query.includes('WHERE ad_group.id =')) {
      const group = google.adGroup;
      return json(200, [
        {
          results: group
            ? [
                {
                  adGroup: { id: group.id, status: group.status },
                  campaign: { id: group.campaign },
                },
              ]
            : [],
        },
      ]);
    }
    if (query.includes('FROM ad_group_ad')) return json(200, [{ results: google.ads }]);
    if (query.includes('segments.date BETWEEN')) {
      return google.dailyStatus === 200
        ? json(200, [{ results: google.daily }])
        : json(google.dailyStatus, {
            error: { message: 'Bad query', details: [{ errors: [{ message: 'Too many rows' }] }] },
          });
    }
    if (query.includes('metrics.cost_micros')) return json(200, [{ results: google.metrics }]);
    // Two batches, as a real stream can arrive.
    return json(200, [
      { results: google.campaigns.slice(0, 1) },
      { results: google.campaigns.slice(1) },
    ]);
  }
  if (/\/v26\/customers\/\d+\/adGroupAds:mutate$/.test(url)) {
    if (google.mutateStatus !== 200) return json(google.mutateStatus, google.mutateError);
    if (body.validateOnly === true || google.forgetChanges) return json(200, {});
    const operations = body.operations as Array<{ create: Record<string, unknown> }>;
    const results = operations.map((operation, index) => {
      const resourceName = `customers/${CLIENT}/adGroupAds/501~${900 + google.rsas.length + index}`;
      google.rsas.push({ adGroupAd: { ...operation.create, resourceName } });
      return { resourceName };
    });
    return json(200, { results });
  }
  const mutate = /\/v26\/customers\/\d+\/(campaigns|campaignBudgets):mutate$/.exec(url);
  if (mutate) {
    if (google.mutateStatus !== 200) return json(google.mutateStatus, google.mutateError);
    if (body.validateOnly === true || google.forgetChanges) return json(200, {});
    // Keep the change, so reading the campaign back shows it.
    for (const operation of body.operations as Array<{
      update?: Record<string, string>;
      remove?: string;
    }>) {
      if (operation.remove) {
        for (const row of liveCampaigns()) {
          if (row.campaign.resourceName === operation.remove) row.campaign.status = 'REMOVED';
        }
        continue;
      }
      const { resourceName, status, amountMicros } = operation.update!;
      for (const row of liveCampaigns()) {
        if (mutate[1] === 'campaigns' && row.campaign.resourceName === resourceName) {
          row.campaign.status = status!;
        }
        if (mutate[1] === 'campaignBudgets' && budgetOf(row.campaign.id) === resourceName) {
          row.campaignBudget = { amountMicros: amountMicros! };
        }
      }
    }
    if (google.dropAnswer) {
      // The change is made, but the answer never arrives.
      google.dropAnswer = false;
      throw new TypeError('fetch failed');
    }
    return json(200, { results: [] });
  }
  throw new Error(`Unexpected request to ${url}`);
});

beforeEach(async () => {
  calls = [];
  google = {
    accessible: [MANAGER],
    clients: {
      [MANAGER]: [
        {
          customerClient: { id: MANAGER, descriptiveName: 'My manager', manager: true, level: '0' },
        },
        { customerClient: { id: CLIENT, descriptiveName: 'My shop', manager: false, level: '1' } },
      ],
    },
    campaigns: [
      campaignRow(11, 'Search', 'ENABLED', 50_000_000),
      campaignRow(12, 'Display', 'PAUSED', null),
    ],
    metrics: [metricRow(11, 4_000_000, 30, 1.6), metricRow(11, 6_000_000, 20, 1.6)],
    daily: [],
    dailyStatus: 200,
    products: [],
    productsStatus: 200,
    ads: [],
    adGroup: { id: '501', campaign: '11', status: 'ENABLED' },
    rsas: [],
    refresh: { status: 200, body: { access_token: 'access-2' } },
    queryStatus: 200,
    mutateStatus: 200,
    mutateError: { error: {} },
    budgetShared: false,
    forgetChanges: false,
    dropAnswer: false,
  };
  ctx = await createTestContext({
    googleAds: {
      client: createGoogleAdsClient({
        clientId: 'client-id',
        clientSecret: 'client-secret',
        fetch: googleFetch,
      }),
      box,
      redirectUri: REDIRECT_URI,
      now: () => Date.parse('2026-11-24T10:00:00.000Z'),
    },
  });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const post = async (userId: string, path: string, body: object = {}) =>
  request(ctx.app)
    .post(`/api/v1${path}`)
    .set(await as(userId))
    .send(body);
const connect = async (userId: string) => {
  const started = await post(userId, '/org/connections/google_ads/start');
  const state = new URL(started.body.url).searchParams.get('state')!;
  return followConnectCallback(
    ctx,
    userId,
    await request(ctx.app)
      .get('/api/v1/connections/google-ads/callback')
      .query({ code: 'code-1', state }),
  );
};
const sync = (userId: string) => post(userId, '/org/connections/google_ads/sync');
const googleCampaigns = () =>
  [...ctx.campaigns.values()]
    .filter((c) => c.source === 'google_ads')
    .sort((a, b) => a.name.localeCompare(b.name));

describe('finding the accounts behind a Google sign-in', () => {
  it('offers the client account inside a manager, and remembers the manager', async () => {
    await connect(CUSTOMER_A.id);
    expect(ctx.connections[0]).toMatchObject({
      external_account_id: CLIENT,
      account_name: 'My shop',
      login_account_id: MANAGER,
      pending_account_ids: [CLIENT],
      account_options: [{ id: CLIENT, name: 'My shop', login_id: MANAGER }],
    });
  });

  it('uses an account that is reached directly without a manager', async () => {
    google.accessible = [CLIENT];
    google.clients = {
      [CLIENT]: [
        { customerClient: { id: CLIENT, descriptiveName: 'My shop', manager: false, level: '0' } },
      ],
    };
    await connect(CUSTOMER_A.id);
    expect(ctx.connections[0]).toMatchObject({
      external_account_id: CLIENT,
      login_account_id: null,
    });
  });

  it('lets the owner choose when there are several, keeping each one’s route', async () => {
    google.clients[MANAGER]!.push({
      customerClient: {
        id: '1000000002',
        descriptiveName: 'Second shop',
        manager: false,
        level: '1',
      },
    });
    await connect(CUSTOMER_A.id);
    expect(ctx.connections[0]?.external_account_id).toBeNull();

    const res = await request(ctx.app)
      .put('/api/v1/org/connections/google_ads/account')
      .set(await as(CUSTOMER_A.id))
      .send({ customer_id: '1000000002' });
    expect(res.body).toMatchObject({
      external_account_id: '1000000002',
      account_name: 'Second shop',
      login_account_id: MANAGER,
    });
  });

  it('reports no accounts when the sign-in only reaches an empty manager', async () => {
    google.clients[MANAGER] = [google.clients[MANAGER]![0]];
    const res = await connect(CUSTOMER_A.id);
    expect(res.headers.location).toMatch(/google_ads=no_accounts$/);
    expect(ctx.connections).toHaveLength(0);
  });
});

describe('POST /org/connections/google_ads/sync', () => {
  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;
    calls = [];
  });

  it('copies campaigns with this month’s numbers, through the manager account', async () => {
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 2 });
    expect(googleCampaigns()).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        external_id: '12',
        name: 'Display',
        status: 'paused',
        currency: 'EUR',
        daily_budget_micros: null,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      }),
      expect.objectContaining({
        external_id: '11',
        name: 'Search',
        status: 'enabled',
        daily_budget_micros: 50_000_000,
        // Two days of numbers added up.
        spend_month_micros: 10_000_000,
        clicks_month: 50,
        conversions_month: 3,
      }),
    ]);
    // Every query goes to the client account, as the manager, with a fresh access token.
    expect(calls.every((call) => call.url.includes(`/customers/${CLIENT}/`))).toBe(true);
    expect(calls.every((call) => call.login === MANAGER)).toBe(true);
    expect(calls.every((call) => call.auth === 'Bearer access-2')).toBe(true);
    expect(ctx.connections[0]?.last_synced_at).toBe('2026-11-24T10:00:00.000Z');
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        actor_id: CUSTOMER_A.id,
        action: 'connection.synced',
        metadata: { provider: 'google_ads', campaigns: 2 },
      }),
    ]);
  });

  it('does not touch sample campaigns, and keeps ids stable across syncs', async () => {
    await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
    await sync(CUSTOMER_A.id);
    const firstId = googleCampaigns()[1]!.id;
    await sync(CUSTOMER_A.id);

    expect([...ctx.campaigns.values()].filter((c) => c.source === 'sample')).toHaveLength(4);
    expect(googleCampaigns()).toHaveLength(2);
    expect(googleCampaigns()[1]!.id).toBe(firstId);
  });

  it('removing the samples leaves the connection, its sign-in and the Google campaigns as they were', async () => {
    await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
    await sync(CUSTOMER_A.id);
    const connectionBefore = structuredClone(ctx.connections[0]);
    const credentialsBefore = await ctx.repos.connections.getCredentials(connectionBefore!.id);
    const googleBefore = googleCampaigns().map((c) => ({ id: c.id, name: c.name }));
    expect(googleBefore).toHaveLength(2);

    const removed = await request(ctx.app)
      .delete(`/api/v1/admin/organizations/${ORG_A.id}/sample-campaigns`)
      .set(await as(ADMIN.id));
    expect(removed.status).toBe(200);
    expect(removed.body.count).toBe(4);

    expect(ctx.connections).toHaveLength(1);
    expect(ctx.connections[0]).toEqual(connectionBefore);
    expect(ctx.connections[0]?.status).toBe('connected');
    expect(await ctx.repos.connections.getCredentials(connectionBefore!.id)).toBe(
      credentialsBefore,
    );
    expect([...ctx.campaigns.values()].filter((c) => c.source === 'sample')).toHaveLength(0);
    expect(googleCampaigns().map((c) => ({ id: c.id, name: c.name }))).toEqual(googleBefore);

    // The next sync works as before and keeps the same campaigns.
    const again = await sync(CUSTOMER_A.id);
    expect(again.status).toBe(200);
    expect(ctx.connections[0]?.status).toBe('connected');
    expect(googleCampaigns().map((c) => ({ id: c.id, name: c.name }))).toEqual(googleBefore);
  });

  it('asks for a reconnect when Google no longer accepts the stored sign-in', async () => {
    google.refresh = { status: 400, body: { error: 'invalid_grant' } };
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Connect it again/);
    expect(ctx.connections[0]?.status).toBe('error');
  });

  it('keeps the connection when Google refuses AdNest’s own client, not the sign-in', async () => {
    google.refresh = {
      status: 401,
      body: { error: 'invalid_client', error_description: 'Unauthorized' },
    };
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(ctx.connections[0]?.status).toBe('connected');

    // Once the settings are right, the same stored sign-in works again.
    google.refresh = { status: 200, body: { access_token: 'access-2' } };
    expect((await sync(CUSTOMER_A.id)).status).toBe(200);
  });

  it('changes nothing when Google fails', async () => {
    await sync(CUSTOMER_A.id);
    ctx.auditEntries.length = 0;
    google.queryStatus = 500;
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(500);
    expect(googleCampaigns()).toHaveLength(2);
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('is for owners of the connected organization only', async () => {
    expect((await sync(MEMBER_A.id)).status).toBe(403);
    expect((await sync(ADMIN.id)).status).toBe(403);
    expect((await sync(CUSTOMER_B.id)).status).toBe(409);
    expect(calls).toHaveLength(0);
  });

  it('disconnecting removes the copied campaigns', async () => {
    await sync(CUSTOMER_A.id);
    await request(ctx.app)
      .delete('/api/v1/org/connections/google_ads')
      .set(await as(CUSTOMER_A.id));
    expect(googleCampaigns()).toHaveLength(0);
  });
});

describe('approving a change to a Google Ads campaign', () => {
  let campaignId: string;
  const propose = async (body: object) =>
    (await post(MEMBER_A.id, '/org/approvals', { campaign_id: campaignId, ...body })).body
      .id as string;
  const decide = (id: string, decision: 'approve' | 'reject') =>
    post(CUSTOMER_A.id, `/org/approvals/${id}/decision`, { decision });
  /** Real changes sent to Google, and the dry runs before them. */
  const mutations = () =>
    calls.filter((call) => call.url.endsWith(':mutate') && call.body.validateOnly !== true);
  const dryRuns = () =>
    calls.filter((call) => call.url.endsWith(':mutate') && call.body.validateOnly === true);
  const live = (id: string) => liveCampaigns().find((row) => row.campaign.id === id)!;

  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    await sync(CUSTOMER_A.id);
    campaignId = googleCampaigns().find((c) => c.name === 'Search')!.id;
    calls = [];
  });

  it('pauses the real campaign in Google Ads, then updates AdNest', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    const res = await decide(id, 'approve');

    expect(res.status).toBe(200);
    expect(mutations()).toHaveLength(1);
    expect(mutations()[0]).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${CLIENT}/campaigns:mutate`,
      login: MANAGER,
      body: {
        operations: [
          {
            update: { resourceName: `customers/${CLIENT}/campaigns/11`, status: 'PAUSED' },
            updateMask: 'status',
          },
        ],
      },
    });
    expect(ctx.campaigns.get(campaignId)?.status).toBe('paused');
  });

  describe('sharing one Google sign-in between approvals', () => {
    const signIns = () =>
      googleFetch.mock.calls.filter(
        ([url]) => String(url) === 'https://oauth2.googleapis.com/token',
      ).length;
    const approveBudget = async (micros: number) =>
      decide(
        await propose({ kind: 'campaign.set_daily_budget', daily_budget_micros: micros }),
        'approve',
      );

    it('signs in once for approvals made close together, but afresh for each sync', async () => {
      const before = signIns();
      expect((await approveBudget(55_000_000)).status).toBe(200);
      expect((await approveBudget(60_000_000)).status).toBe(200);
      // The sync just before already signed in.
      expect(signIns()).toBe(before);
      await sync(CUSTOMER_A.id);
      expect(signIns()).toBe(before + 1);
    });

    it('signs in again after Google refuses the shared token', async () => {
      google.mutateStatus = 401;
      expect((await approveBudget(55_000_000)).status).toBe(409);
      google.mutateStatus = 200;
      google.refresh = { status: 400, body: { error: 'invalid_grant' } };
      const pending = [...ctx.approvals.values()].find((a) => a.status === 'pending')!;
      const res = await decide(pending.id, 'approve');
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/Connect it again/);
      expect(mutations()).toHaveLength(0);
    });

    it('signs in again when the stored sign-in was replaced', async () => {
      const before = signIns();
      await ctx.repos.connections.setCredentials(
        ctx.connections[0]!.id,
        box.encrypt(JSON.stringify({ refresh_token: 'refresh-2' })),
      );
      expect((await approveBudget(55_000_000)).status).toBe(200);
      expect(signIns()).toBe(before + 1);
    });
  });

  it('changes the campaign’s budget in Google Ads', async () => {
    const id = await propose({
      kind: 'campaign.set_daily_budget',
      daily_budget_micros: 60_000_000,
    });
    await decide(id, 'approve');

    expect(mutations()[0]).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${CLIENT}/campaignBudgets:mutate`,
      body: {
        operations: [
          {
            update: {
              resourceName: `customers/${CLIENT}/campaignBudgets/110`,
              amountMicros: '60000000',
            },
            updateMask: 'amount_micros',
          },
        ],
      },
    });
    expect(ctx.campaigns.get(campaignId)?.daily_budget_micros).toBe(60_000_000);
  });

  it('dry-runs each change with Google first, then sends it, then reads it back', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    await decide(id, 'approve');

    expect(dryRuns()).toHaveLength(1);
    expect(dryRuns()[0]!.body.operations).toEqual(mutations()[0]!.body.operations);
    expect(calls.indexOf(dryRuns()[0]!)).toBeLessThan(calls.indexOf(mutations()[0]!));
    // Read before the change and again after it.
    const reads = calls.filter((call) => String(call.body.query).includes('campaign.status'));
    expect(reads).toHaveLength(2);
    expect(calls.indexOf(reads[1]!)).toBeGreaterThan(calls.indexOf(mutations()[0]!));
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'approval.approved',
      metadata: { verified: true, already_applied: false },
    });
  });

  it('sends nothing when the budget was changed in Google Ads after the proposal', async () => {
    const id = await propose({
      kind: 'campaign.set_daily_budget',
      daily_budget_micros: 40_000_000,
    });
    // Someone raised it in Google Ads in the meantime.
    live('11').campaignBudget = { amountMicros: '80000000' };
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(
      /daily budget was changed in Google Ads after this was proposed \(it was 50\.00 EUR, it is now 80\.00 EUR\)\. Nothing was changed\./,
    );
    expect(dryRuns()).toHaveLength(0);
    expect(mutations()).toHaveLength(0);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect(live('11').campaignBudget).toEqual({ amountMicros: '80000000' });
  });

  it('sends nothing when the campaign was removed in Google Ads after the proposal', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    live('11').campaign.status = 'REMOVED';
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/no longer exists in Google Ads/);
    expect(mutations()).toHaveLength(0);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('deletes the campaign in Google Ads after a dry run, reads it back and marks it removed', async () => {
    const id = await propose({ kind: 'campaign.remove' });
    expect(ctx.approvals.get(id)).toMatchObject({
      kind: 'campaign.remove',
      proposed: { remove: true },
      source: 'person',
    });
    const res = await decide(id, 'approve');

    expect(res.status).toBe(200);
    const operations = [{ remove: `customers/${CLIENT}/campaigns/11` }];
    expect(dryRuns()).toHaveLength(1);
    expect(dryRuns()[0]!.body.operations).toEqual(operations);
    expect(mutations()).toHaveLength(1);
    expect(mutations()[0]).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${CLIENT}/campaigns:mutate`,
      body: { operations },
    });
    expect(live('11').campaign.status).toBe('REMOVED');
    expect(ctx.campaigns.get(campaignId)?.status).toBe('removed');
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'approval.approved',
      metadata: { kind: 'campaign.remove', verified: true, already_applied: false },
    });
  });

  it('records a deletion Google already has without sending anything', async () => {
    const id = await propose({ kind: 'campaign.remove' });
    live('11').campaign.status = 'REMOVED';
    const res = await decide(id, 'approve');

    expect(res.status).toBe(200);
    expect(dryRuns()).toHaveLength(0);
    expect(mutations()).toHaveLength(0);
    expect(ctx.campaigns.get(campaignId)?.status).toBe('removed');
  });

  it('keeps a deletion waiting when Google refuses it, and only owners decide it', async () => {
    const id = await propose({ kind: 'campaign.remove' });
    expect(
      (await post(MEMBER_A.id, `/org/approvals/${id}/decision`, { decision: 'approve' })).status,
    ).toBe(403);
    google.mutateStatus = 400;
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect(live('11').campaign.status).not.toBe('REMOVED');
    expect(ctx.campaigns.get(campaignId)?.status).not.toBe('removed');
  });

  it('records a change Google already has without sending it again', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    live('11').campaign.status = 'PAUSED';
    const res = await decide(id, 'approve');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('approved');
    expect(dryRuns()).toHaveLength(0);
    expect(mutations()).toHaveLength(0);
    expect(ctx.campaigns.get(campaignId)?.status).toBe('paused');
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      metadata: { verified: true, already_applied: true },
    });
  });

  it('never applies a change twice when Google’s answer was lost and the owner retries', async () => {
    const id = await propose({
      kind: 'campaign.set_daily_budget',
      daily_budget_micros: 60_000_000,
    });
    google.dropAnswer = true;
    const first = await decide(id, 'approve');

    expect(first.status).toBe(409);
    expect(first.body.error.message).toMatch(/cannot tell whether the change was made/);
    expect(first.body.error.message).not.toMatch(/nothing was changed/i);
    expect(ctx.approvals.get(id)?.status).toBe('pending');

    const second = await decide(id, 'approve');
    expect(second.status).toBe(200);
    expect(mutations()).toHaveLength(1);
    expect(live('11').campaignBudget).toEqual({ amountMicros: '60000000' });
    expect(ctx.campaigns.get(campaignId)?.daily_budget_micros).toBe(60_000_000);
  });

  it('refuses to change a budget shared with other campaigns', async () => {
    google.budgetShared = true;
    const id = await propose({
      kind: 'campaign.set_daily_budget',
      daily_budget_micros: 55_000_000,
    });
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/shares its budget with other campaigns/);
    expect(mutations()).toHaveLength(0);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('keeps the request waiting when Google accepts but the change does not show', async () => {
    google.forgetChanges = true;
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/reading it back does not show it/);
    expect(mutations()).toHaveLength(1);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect(ctx.campaigns.get(campaignId)?.status).toBe('enabled');
  });

  it('leaves everything unchanged, and the request pending, when Google refuses', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    ctx.auditEntries.length = 0;
    google.mutateStatus = 400;
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/did not accept/);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect(ctx.campaigns.get(campaignId)?.status).toBe('enabled');
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('tells the owner what Google said when it refuses to resume a campaign', async () => {
    ctx.campaigns.set(campaignId, { ...ctx.campaigns.get(campaignId)!, status: 'paused' });
    live('11').campaign.status = 'PAUSED';
    const id = await propose({ kind: 'campaign.set_status', status: 'enabled' });
    google.mutateStatus = 400;
    google.mutateError = {
      error: {
        code: 400,
        message: 'Request contains an invalid argument.',
        status: 'INVALID_ARGUMENT',
        details: [
          {
            '@type': 'type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure',
            errors: [
              {
                errorCode: { campaignError: 'CAMPAIGN_CANNOT_BE_ENABLED' },
                message: 'The campaign cannot be enabled because its end date has passed',
              },
            ],
          },
        ],
      },
    };
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      'Google Ads did not accept this change. Google says: The campaign cannot be enabled because its end date has passed. Nothing was changed.',
    );
    // The sign-in used for the call is never part of what is shown.
    expect(res.body.error.message).not.toContain('access-2');
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect(ctx.campaigns.get(campaignId)?.status).toBe('paused');
  });

  it('says so when Google cannot be reached at all', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    googleFetch.mockImplementationOnce(async () => {
      throw new TypeError('fetch failed');
    });
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      'Google Ads could not be reached, so nothing was changed. Try again in a moment.',
    );
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('does not call a mistake in the code a network problem', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    googleFetch.mockImplementationOnce(async () => {
      throw new TypeError('Cannot read properties of undefined');
    });
    const res = await decide(id, 'approve');

    expect(res.status).toBe(500);
    expect(res.body.error.message).not.toMatch(/could not be reached/);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('rejecting never calls Google', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    await decide(id, 'reject');
    expect(calls).toHaveLength(0);
    expect(ctx.campaigns.get(campaignId)?.status).toBe('enabled');
  });

  it('refuses when the campaign has disappeared from Google Ads', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    google.campaigns = [];
    const res = await decide(id, 'approve');
    expect(res.status).toBe(409);
    expect(mutations()).toHaveLength(0);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('records the attempt: what Google had, what was sent, and that it was verified', async () => {
    const id = await propose({
      kind: 'campaign.set_daily_budget',
      daily_budget_micros: 60_000_000,
    });
    await decide(id, 'approve');

    expect(ctx.changeActions).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        approval_request_id: id,
        campaign_id: campaignId,
        kind: 'campaign.set_daily_budget',
        provider: 'google_ads',
        executed_by: CUSTOMER_A.id,
        status: 'succeeded',
        already_applied: false,
        verified: true,
        previous_state: {
          status: 'enabled',
          daily_budget_micros: 50_000_000,
          budget_shared: false,
        },
        request: mutations()[0]!.body.operations,
        error: null,
      }),
    ]);
  });

  it('records a refused attempt with the reason the owner was given', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    google.mutateStatus = 400;
    const res = await decide(id, 'approve');

    expect(ctx.changeActions).toEqual([
      expect.objectContaining({
        status: 'failed',
        verified: false,
        request: null,
        error: res.body.error.message,
      }),
    ]);
  });

  it('sends a change once when Approve is pressed twice at the same moment', async () => {
    const id = await propose({
      kind: 'campaign.set_daily_budget',
      daily_budget_micros: 60_000_000,
    });
    const results = await Promise.all([decide(id, 'approve'), decide(id, 'approve')]);

    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(mutations()).toHaveLength(1);
    expect(ctx.approvals.get(id)?.status).toBe('approved');
  });

  it('will not reject a change while it is being applied', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    await ctx.repos.changeActions.begin(
      {
        organization_id: ORG_A.id,
        approval_request_id: id,
        campaign_id: campaignId,
        kind: 'campaign.set_status',
        provider: 'google_ads',
        executed_by: CUSTOMER_A.id,
        started_at: new Date().toISOString(),
      },
      new Date(Date.now() - 5 * 60_000).toISOString(),
    );
    const res = await decide(id, 'reject');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/being applied right now/);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('takes over from an attempt that was cut off, without applying anything twice', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    // A crash after Google made the change, before AdNest recorded anything.
    await ctx.repos.changeActions.begin(
      {
        organization_id: ORG_A.id,
        approval_request_id: id,
        campaign_id: campaignId,
        kind: 'campaign.set_status',
        provider: 'google_ads',
        executed_by: CUSTOMER_A.id,
        started_at: new Date(Date.now() - 10 * 60_000).toISOString(),
      },
      new Date(Date.now() - 20 * 60_000).toISOString(),
    );
    live('11').campaign.status = 'PAUSED';
    const res = await decide(id, 'approve');

    expect(res.status).toBe(200);
    expect(mutations()).toHaveLength(0);
    expect(ctx.changeActions.map((a) => [a.status, a.already_applied ?? null])).toEqual([
      ['abandoned', null],
      ['succeeded', true],
    ]);
  });

  it('sends nothing when the attempt cannot be recorded first', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    vi.spyOn(ctx.repos.changeActions, 'begin').mockRejectedValue(new Error('database down'));
    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/could not record this change before applying it/);
    expect(calls).toHaveLength(0);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('still rejects when the attempts cannot be read: rejecting sends nothing', async () => {
    const id = await propose({ kind: 'campaign.set_status', status: 'paused' });
    vi.spyOn(ctx.repos.changeActions, 'hasRunning').mockRejectedValue(new Error('no table'));
    const res = await decide(id, 'reject');

    expect(res.status).toBe(200);
    expect(ctx.approvals.get(id)?.status).toBe('rejected');
    expect(calls).toHaveLength(0);
  });

  it('refuses to approve a Google campaign on a server without Google configured', async () => {
    const plain = await createTestContext();
    const campaign = { ...ctx.campaigns.get(campaignId)! };
    plain.campaigns.set(campaign.id, campaign);
    const owner = { Authorization: await plain.bearer(CUSTOMER_A.id) };
    const proposed = await request(plain.app)
      .post('/api/v1/org/approvals')
      .set(owner)
      .send({ kind: 'campaign.set_status', campaign_id: campaign.id, status: 'paused' });
    const res = await request(plain.app)
      .post(`/api/v1/org/approvals/${proposed.body.id}/decision`)
      .set(owner)
      .send({ decision: 'approve' });

    expect(res.status).toBe(409);
    expect(plain.campaigns.get(campaign.id)?.status).toBe('enabled');
  });
});

describe('googleErrorDetail', () => {
  it('prefers the specific errors, then the general message', () => {
    expect(
      googleErrorDetail({
        error: {
          message: 'Request contains an invalid argument.',
          details: [{ errors: [{ message: 'Too low.' }, { message: 'Too low.' }] }],
        },
      }),
    ).toBe('Too low.');
    expect(googleErrorDetail({ error: { message: 'The caller does not have permission' } })).toBe(
      'The caller does not have permission',
    );
  });

  it('reads a failed query, which arrives as a list, and the token endpoint’s shape', () => {
    expect(googleErrorDetail([{ error: { message: 'Unrecognized field.' } }])).toBe(
      'Unrecognized field.',
    );
    expect(
      googleErrorDetail({ error: 'invalid_grant', error_description: 'Token has been revoked.' }),
    ).toBe('Token has been revoked.');
  });

  it('gives nothing when Google said nothing, and never more than 300 characters', () => {
    expect(googleErrorDetail(null)).toBeNull();
    expect(googleErrorDetail({ error: {} })).toBeNull();
    expect(googleErrorDetail({ error: { message: 'x'.repeat(900) } })).toHaveLength(300);
  });
});

describe('daily figures and the sync history', () => {
  const NOW = Date.parse('2026-11-24T10:00:00.000Z');
  const dailyRow = (id: number, date: string, costMicros: number, conversionsValue = 0) => ({
    campaign: { id: String(id) },
    segments: { date },
    metrics: {
      impressions: '1000',
      clicks: '30',
      costMicros: String(costMicros),
      conversions: 1.5,
      conversionsValue,
    },
  });
  const dailyQueries = () =>
    calls
      .map((call) => String(call.body.query ?? ''))
      .filter(
        (query) =>
          query.includes('segments.date BETWEEN') &&
          !query.includes('shopping_performance_view') &&
          !query.includes('keyword_view') &&
          !query.includes('search_term_view'),
      );
  const stored = () => [...ctx.metricsDaily.values()];
  const searchId = () => googleCampaigns().find((c) => c.name === 'Search')!.id;

  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    calls = [];
  });

  it('reads 90 days the first time, then only the last 14, replacing days instead of adding them', async () => {
    google.daily = [
      dailyRow(11, '2026-11-20', 4_000_000, 45.5),
      dailyRow(11, '2026-11-21', 1_000_000),
      // A campaign AdNest does not have is skipped.
      dailyRow(999, '2026-11-20', 7_000_000),
    ];
    expect((await sync(CUSTOMER_A.id)).status).toBe(200);

    expect(dailyQueries()[0]).toContain("BETWEEN '2026-08-27' AND '2026-11-24'");
    expect(stored()).toEqual([
      expect.objectContaining({
        campaign_id: searchId(),
        organization_id: ORG_A.id,
        date: '2026-11-20',
        impressions: 1000,
        clicks: 30,
        cost_micros: 4_000_000,
        conversions: 1.5,
        conversion_value_micros: 45_500_000,
      }),
      expect.objectContaining({ date: '2026-11-21', cost_micros: 1_000_000 }),
    ]);

    // Google has since added to one day and no longer reports the other.
    google.daily = [dailyRow(11, '2026-11-20', 5_000_000)];
    // The test clock stands still; the earlier sync happened before this one.
    for (const row of ctx.metricsDaily.values()) row.synced_at = '2026-11-24T04:00:00.000Z';
    await sync(CUSTOMER_A.id);

    expect(dailyQueries()[1]).toContain("BETWEEN '2026-11-11' AND '2026-11-24'");
    expect(stored()).toEqual([
      expect.objectContaining({ date: '2026-11-20', cost_micros: 5_000_000 }),
    ]);
  });

  it('records each sync in the history', async () => {
    google.daily = [dailyRow(11, '2026-11-20', 4_000_000)];
    await sync(CUSTOMER_A.id);

    expect(ctx.syncRuns).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        provider: 'google_ads',
        automatic: false,
        status: 'succeeded',
        // Two campaigns, one day of figures and the two campaigns' statuses.
        records: 5,
        error: null,
      }),
    ]);
  });

  it('keeps the campaigns when the daily figures fail, and says so in the history', async () => {
    google.dailyStatus = 400;
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(200);
    expect(googleCampaigns()).toHaveLength(2);
    expect(ctx.syncRuns[0]).toMatchObject({
      status: 'failed',
      records: 4,
      error:
        'The campaigns were updated, but the daily figures were not. Google Ads refused the request: Too many rows',
    });
  });

  it('records a failed sync with a sentence for the customer, never Google’s raw answer', async () => {
    google.refresh = { status: 400, body: { error: 'invalid_grant' } };
    expect((await sync(CUSTOMER_A.id)).status).toBe(409);

    expect(ctx.syncRuns[0]).toMatchObject({
      status: 'failed',
      error: 'Google Ads access has expired or was removed. Connect it again.',
    });
    expect(JSON.stringify(ctx.syncRuns)).not.toContain('invalid_grant');
  });

  describe('run by the worker', () => {
    const worker = () =>
      createWorker({
        repos: ctx.repos,
        logger: pino({ level: 'silent' }),
        now: () => NOW,
        workerId: 'test-worker',
        handlers: createJobHandlers({
          repos: ctx.repos,
          logger: pino({ level: 'silent' }),
          env: {
            GOOGLE_ADS_SYNC_INTERVAL_MINUTES: 360,
            SHOPIFY_SYNC_INTERVAL_MINUTES: 0,
            STRIPE_SYNC_INTERVAL_MINUTES: 0,
          },
          googleAds: {
            client: createGoogleAdsClient({
              clientId: 'client-id',
              clientSecret: 'client-secret',
              fetch: googleFetch,
            }),
            box,
            now: () => NOW,
          },
        }),
      });

    beforeEach(() => {
      ctx.clock.now = () => NOW;
      ctx.auditEntries.length = 0;
    });

    it('syncs campaigns and daily figures with no person behind it, and audits nothing', async () => {
      google.daily = [dailyRow(11, '2026-11-20', 4_000_000)];
      expect(await worker().tick()).toEqual({ ran: 1, failed: 0 });

      expect(googleCampaigns()).toHaveLength(2);
      expect(stored()).toHaveLength(1);
      expect(ctx.syncRuns[0]).toMatchObject({ automatic: true, status: 'succeeded' });
      expect(ctx.auditEntries).toEqual([]);
      // Through the manager account the owner chose, as the button does.
      expect(calls.every((call) => call.login === MANAGER)).toBe(true);
    });

    it('works only for the organization in the job', async () => {
      await worker().tick();
      expect(ctx.jobs.map((job) => job.organization_id)).toEqual([ORG_A.id]);
      expect([...ctx.campaigns.values()].every((c) => c.organization_id === ORG_A.id)).toBe(true);
      expect(ctx.syncRuns.every((run) => run.organization_id === ORG_A.id)).toBe(true);
    });

    it('retries when the daily figures fail, and skips a connection that needs reconnecting', async () => {
      google.dailyStatus = 400;
      expect(await worker().tick()).toEqual({ ran: 1, failed: 1 });
      expect(ctx.jobs[0]).toMatchObject({ attempts: 1 });
      expect(ctx.jobs[0]!.last_error).toMatch(/daily figures were not/);

      ctx.connections[0] = { ...ctx.connections[0]!, status: 'error' };
      ctx.jobs[0]!.run_at = new Date(NOW).toISOString();
      calls = [];
      expect(await worker().tick()).toEqual({ ran: 1, failed: 0 });
      expect(calls).toEqual([]);
    });
  });
});

describe('product evidence and product links', () => {
  const productRow = (campaignId: number, itemId: string, date: string, costMicros: number) => ({
    campaign: { id: String(campaignId) },
    segments: { productItemId: itemId, date },
    metrics: {
      impressions: '100',
      clicks: '5',
      costMicros: String(costMicros),
      conversions: 1,
      conversionsValue: 20,
    },
  });

  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    calls = [];
    await ctx.repos.products.upsertMany(
      ORG_A.id,
      [
        {
          source: 'shopify',
          external_id: 'gid://shopify/Product/111',
          title: 'AirFlex Hoodie',
          handle: 'airflex-hoodie',
          status: 'active',
          currency: 'EUR',
          price_micros: 50_000_000,
          total_inventory: 10,
          source_updated_at: null,
        },
        {
          source: 'shopify',
          external_id: 'gid://shopify/Product/333',
          title: 'Blue Mug',
          handle: 'blue-mug',
          status: 'active',
          currency: 'EUR',
          price_micros: 9_000_000,
          total_inventory: 4,
          source_updated_at: null,
        },
      ],
      '2026-11-24T09:00:00.000Z',
    );
    const hoodie = [...ctx.products.values()].find((p) => p.title === 'AirFlex Hoodie')!;
    await ctx.repos.productVariants.upsertMany(
      ORG_A.id,
      [
        {
          product_id: hoodie.id,
          external_id: 'gid://shopify/ProductVariant/222',
          title: 'M',
          sku: 'HOOD-M',
          currency: 'EUR',
          price_micros: 50_000_000,
          unit_cost_micros: 20_000_000,
          inventory_tracked: true,
          inventory_quantity: 10,
          source_updated_at: null,
        },
      ],
      '2026-11-24T09:00:00.000Z',
    );
  });

  it('copies product figures and ad pages, and links campaigns to products by evidence', async () => {
    google.products = [
      productRow(11, 'shopify_US_111_222', '2026-11-20', 3_000_000),
      productRow(11, 'SOMETHING-ELSE', '2026-11-20', 1_000_000),
    ];
    google.ads = [
      {
        campaign: { id: '12' },
        adGroupAd: {
          ad: { finalUrls: ['https://shop.example/products/blue-mug', 'javascript:x'] },
        },
      },
    ];
    expect((await sync(CUSTOMER_A.id)).status).toBe(200);

    expect([...ctx.productMetricsDaily.values()].map((row) => row.item_id).sort()).toEqual([
      'shopify_us_111_222',
      'something-else',
    ]);
    expect(ctx.landingPages.map((page) => page.url)).toEqual([
      'https://shop.example/products/blue-mug',
    ]);
    const name = (campaignId: string) => ctx.campaigns.get(campaignId)!.name;
    const title = (productId: string) => ctx.products.get(productId)!.title;
    expect(
      ctx.productMappings.map((link) => [
        name(link.campaign_id),
        title(link.product_id),
        link.confidence,
        link.item_ids,
      ]),
    ).toEqual([
      ['Search', 'AirFlex Hoodie', 'confirmed', ['shopify_us_111_222']],
      ['Display', 'Blue Mug', 'likely', []],
    ]);
    // Two campaigns, two product rows, one page and the two campaigns' statuses.
    expect(ctx.syncRuns[0]).toMatchObject({ status: 'succeeded', records: 7 });
    const productQuery = calls
      .map((call) => String(call.body.query))
      .find((query) => query.includes('shopping_performance_view'))!;
    expect(productQuery).toContain("BETWEEN '2026-08-27' AND '2026-11-24'");
  });

  it('keeps the campaigns when the product figures fail, and says so in the history', async () => {
    google.productsStatus = 400;
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(200);
    expect(googleCampaigns()).toHaveLength(2);
    expect(ctx.syncRuns[0]).toMatchObject({ status: 'failed' });
    expect(ctx.syncRuns[0]!.error).toMatch(
      /^The campaigns were updated, but the product figures and ad pages were not\. Google Ads refused the request: Not allowed/,
    );
  });
});

describe('putting an ad draft live', () => {
  const lines = {
    headlines: ['Blue Mug for Coffee', 'Made for Slow Mornings', 'Shop the Blue Mug'],
    descriptions: ['A sturdy mug that keeps coffee warm.', 'Order online today.'],
  };
  let searchId: string;

  const draft = async (overrides: Record<string, unknown> = {}) => {
    const [stored] = await ctx.repos.adDrafts.createMany([
      {
        organization_id: ORG_A.id,
        campaign_id: searchId,
        ad_group_id: '501',
        ad_group_name: 'Mugs',
        product_id: null,
        concept: 'benefit_first',
        ...lines,
        path1: 'mugs',
        path2: null,
        final_url: 'https://shop.example/products/blue-mug',
        model: 'test-model',
        created_by: CUSTOMER_A.id,
        ...overrides,
      },
    ]);
    return stored!;
  };
  const propose = (id: string, userId = CUSTOMER_A.id) =>
    post(userId, `/org/ad-drafts/${id}/propose`);
  const decide = (id: string, decision: 'approve' | 'reject') =>
    post(CUSTOMER_A.id, `/org/approvals/${id}/decision`, { decision });
  const draftNow = (id: string) => ctx.adDrafts.find((d) => d.id === id)!;
  const adMutations = () => calls.filter((call) => call.url.endsWith('/adGroupAds:mutate'));

  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    await sync(CUSTOMER_A.id);
    searchId = googleCampaigns().find((c) => c.name === 'Search')!.id;
    calls = [];
  });

  it('proposes the draft, then creates the ad paused after approval, checked and read back', async () => {
    const stored = await draft();
    const proposed = await propose(stored.id);
    expect(proposed.status).toBe(201);
    expect(proposed.body).toMatchObject({ status: 'proposed' });
    // Nothing reaches Google until an owner approves.
    expect(adMutations()).toEqual([]);
    const request = [...ctx.approvals.values()][0]!;
    expect(request).toMatchObject({
      kind: 'ad.create_rsa',
      source: 'person',
      proposed: { ad: { ad_draft_id: stored.id, ad_group_id: '501', ...lines } },
    });

    const res = await decide(request.id, 'approve');
    expect(res.status).toBe(200);
    // A dry run, then the real call, creating the ad paused in the right ad group.
    expect(adMutations().map((call) => call.body.validateOnly ?? false)).toEqual([true, false]);
    expect(adMutations()[1]!.body.operations).toEqual([
      {
        create: {
          adGroup: `customers/${CLIENT}/adGroups/501`,
          status: 'PAUSED',
          ad: {
            finalUrls: ['https://shop.example/products/blue-mug'],
            responsiveSearchAd: {
              headlines: lines.headlines.map((text) => ({ text })),
              descriptions: lines.descriptions.map((text) => ({ text })),
              path1: 'mugs',
            },
          },
        },
      },
    ]);
    expect(draftNow(stored.id)).toMatchObject({
      status: 'live',
      google_resource_name: `customers/${CLIENT}/adGroupAds/501~900`,
    });
    expect(ctx.changeActions.at(-1)).toMatchObject({
      kind: 'ad.create_rsa',
      status: 'succeeded',
      verified: true,
      already_applied: false,
    });
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'approval.approved',
      metadata: { created: `customers/${CLIENT}/adGroupAds/501~900`, verified: true },
    });
  });

  it('sends nothing when the same ad is already there', async () => {
    const stored = await draft();
    await propose(stored.id);
    google.rsas = [
      {
        adGroupAd: {
          resourceName: `customers/${CLIENT}/adGroupAds/501~77`,
          status: 'PAUSED',
          ad: {
            finalUrls: ['https://shop.example/products/blue-mug'],
            // Same lines, another order.
            responsiveSearchAd: {
              headlines: [...lines.headlines].reverse().map((text) => ({ text })),
              descriptions: lines.descriptions.map((text) => ({ text })),
            },
          },
        },
      },
    ];
    const request = [...ctx.approvals.values()][0]!;
    expect((await decide(request.id, 'approve')).status).toBe(200);
    expect(adMutations()).toEqual([]);
    expect(draftNow(stored.id).google_resource_name).toBe(`customers/${CLIENT}/adGroupAds/501~77`);
    expect(ctx.changeActions.at(-1)).toMatchObject({ already_applied: true });
  });

  it('refuses when the ad group is no longer in the campaign, and keeps it waiting', async () => {
    const stored = await draft();
    await propose(stored.id);
    google.adGroup = { id: '501', campaign: '12', status: 'ENABLED' };
    const request = [...ctx.approvals.values()][0]!;
    const res = await decide(request.id, 'approve');
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/no longer exists in this campaign/);
    expect(adMutations()).toEqual([]);
    expect(ctx.approvals.get(request.id)!.status).toBe('pending');
    expect(draftNow(stored.id).status).toBe('proposed');
  });

  it('keeps the request waiting when Google accepts but the ad does not show', async () => {
    const stored = await draft();
    await propose(stored.id);
    google.forgetChanges = true;
    const request = [...ctx.approvals.values()][0]!;
    const res = await decide(request.id, 'approve');
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/reading it back does not show it/);
    expect(ctx.approvals.get(request.id)!.status).toBe('pending');
  });

  it('turns a rejected proposal back into a draft', async () => {
    const stored = await draft();
    await propose(stored.id);
    const request = [...ctx.approvals.values()][0]!;
    expect((await decide(request.id, 'reject')).status).toBe(200);
    expect(draftNow(stored.id)).toMatchObject({ status: 'draft', approval_request_id: null });
    expect(adMutations()).toEqual([]);
  });

  it('proposes only owners’ own drafts, once, and only with an ad group', async () => {
    const stored = await draft();
    expect((await propose(stored.id, MEMBER_A.id)).status).toBe(403);
    expect((await propose(stored.id, CUSTOMER_B.id)).status).toBe(404);
    expect((await propose(stored.id)).status).toBe(201);
    expect((await propose(stored.id)).status).toBe(409);
    // Waiting for approval: it can no longer be discarded.
    expect((await post(CUSTOMER_A.id, `/org/ad-drafts/${stored.id}/discard`)).status).toBe(409);
    const withoutGroup = await draft({ ad_group_id: null, ad_group_name: null });
    expect((await propose(withoutGroup.id)).body.error.message).toMatch(/no ad group/);
  });
});

describe('campaign statuses, conversion actions and recommendations', () => {
  beforeEach(async () => {
    await connect(CUSTOMER_A.id);
    google.conversionActions = [
      {
        conversionAction: { id: '7', name: 'Purchase', status: 'ENABLED', category: 'PURCHASE' },
        metrics: { conversionLastConversionDate: '2026-11-20' },
      },
    ];
    google.recommendations = [
      {
        recommendation: {
          resourceName: `customers/${CLIENT}/recommendations/r1`,
          type: 'CAMPAIGN_BUDGET',
          campaigns: [`customers/${CLIENT}/campaigns/11`],
        },
      },
    ];
  });

  it('copies all three with every sync', async () => {
    await sync(CUSTOMER_A.id);
    expect(ctx.signalStore.conversionActions).toEqual([
      expect.objectContaining({ name: 'Purchase', last_conversion_date: '2026-11-20' }),
    ]);
    expect(ctx.signalStore.recommendations).toEqual([
      expect.objectContaining({
        type: 'CAMPAIGN_BUDGET',
        campaign_id: googleCampaigns().find((c) => c.external_id === '11')!.id,
        recommended_budget_micros: null,
      }),
    ]);
    expect(ctx.signalStore.campaignStates).toHaveLength(2);
    expect(ctx.syncRuns[0]).toMatchObject({ status: 'succeeded', error: null });
  });

  it('keeps the rest, and says what is missing, when Google refuses one of them', async () => {
    google.recommendationsStatus = 403;
    const res = await sync(CUSTOMER_A.id);
    expect(res.status).toBe(200);
    expect(ctx.signalStore.conversionActions).toHaveLength(1);
    expect(ctx.signalStore.recommendations).toEqual([]);
    expect(ctx.syncRuns[0]).toMatchObject({
      status: 'failed',
      error:
        "The campaigns were updated, but these could not be read from Google Ads: Google's recommendations (Google Ads refused the request: Not allowed).",
    });
  });
});
