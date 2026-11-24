import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleAdsClient } from '../lib/googleAds';
import { createSecretBox } from '../lib/secretBox';
import { ADMIN, CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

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
  refresh: { status: number; body: unknown };
  queryStatus: number;
  mutateStatus: number;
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
      const id = /campaign\.id = (\d+)/.exec(query)![1];
      const found = (google.campaigns as Array<{ campaign: { id: string } }>).find(
        (row) => row.campaign.id === id,
      );
      return json(
        200,
        found
          ? [
              {
                results: [
                  {
                    campaign: {
                      resourceName: `customers/${CLIENT}/campaigns/${id}`,
                      campaignBudget: `customers/${CLIENT}/campaignBudgets/77`,
                    },
                  },
                ],
              },
            ]
          : [],
      );
    }
    if (query.includes('metrics.cost_micros')) return json(200, [{ results: google.metrics }]);
    // Two batches, as a real stream can arrive.
    return json(200, [
      { results: google.campaigns.slice(0, 1) },
      { results: google.campaigns.slice(1) },
    ]);
  }
  if (/\/v26\/customers\/\d+\/(campaigns|campaignBudgets):mutate$/.test(url)) {
    return json(google.mutateStatus, google.mutateStatus === 200 ? { results: [] } : { error: {} });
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
    refresh: { status: 200, body: { access_token: 'access-2' } },
    queryStatus: 200,
    mutateStatus: 200,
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
  return request(ctx.app)
    .get('/api/v1/connections/google-ads/callback')
    .query({ code: 'code-1', state });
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

  it('asks for a reconnect when Google no longer accepts the stored sign-in', async () => {
    google.refresh = { status: 400, body: { error: 'invalid_grant' } };
    const res = await sync(CUSTOMER_A.id);

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Connect it again/);
    expect(ctx.connections[0]?.status).toBe('error');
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
  const mutations = () => calls.filter((call) => call.url.endsWith(':mutate'));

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

  it('changes the campaign’s budget in Google Ads', async () => {
    const id = await propose({
      kind: 'campaign.set_daily_budget',
      daily_budget_micros: 80_000_000,
    });
    await decide(id, 'approve');

    expect(mutations()[0]).toMatchObject({
      url: `https://googleads.googleapis.com/v26/customers/${CLIENT}/campaignBudgets:mutate`,
      body: {
        operations: [
          {
            update: {
              resourceName: `customers/${CLIENT}/campaignBudgets/77`,
              amountMicros: '80000000',
            },
            updateMask: 'amount_micros',
          },
        ],
      },
    });
    expect(ctx.campaigns.get(campaignId)?.daily_budget_micros).toBe(80_000_000);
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
