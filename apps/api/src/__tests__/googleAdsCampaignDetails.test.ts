import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Campaign } from '@adnest/shared';
import { createGoogleAdsClient } from '../lib/googleAds';
import { createSecretBox } from '../lib/secretBox';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  createTestContext,
  followConnectCallback,
} from './helpers';

const CLIENT = '1000000001';
const box = createSecretBox(randomBytes(32).toString('base64'));

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
/** Every Google Ads query that was sent, in order. */
let queries: string[];
/** What the pretend Google answers; tests change these. */
let google: {
  settings: unknown[];
  days: unknown[];
  adGroups: unknown[];
  adGroupMetrics: unknown[];
  /** Queries containing one of these fail with a 400, as a wrong field name would. */
  refuse: string[];
  refreshStatus: number;
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const googleFetch = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  const raw = String(init?.body ?? '');
  if (url === 'https://oauth2.googleapis.com/token') {
    return new URLSearchParams(raw).get('grant_type') === 'refresh_token'
      ? google.refreshStatus === 200
        ? json(200, { access_token: 'access-2' })
        : json(google.refreshStatus, { error: 'invalid_grant' })
      : json(200, { access_token: 'access-1', refresh_token: 'refresh-1' });
  }
  if (url.endsWith('/customers:listAccessibleCustomers')) {
    return json(200, { resourceNames: [`customers/${CLIENT}`] });
  }
  if (!url.endsWith(`/v26/customers/${CLIENT}/googleAds:searchStream`)) {
    throw new Error(`Unexpected request to ${url}`);
  }
  const query = String((JSON.parse(raw) as { query: string }).query);
  if (query.includes('FROM customer_client')) {
    return json(200, [
      {
        results: [
          { customerClient: { id: CLIENT, descriptiveName: 'Shop', manager: false, level: '0' } },
        ],
      },
    ]);
  }
  queries.push(query);
  if (google.refuse.some((text) => query.includes(text))) {
    return json(400, { error: { message: 'Unrecognized field in the query' } });
  }
  const rows = query.includes('campaign.advertising_channel_type')
    ? google.settings
    : query.includes('FROM ad_group')
      ? query.includes('segments.date')
        ? google.adGroupMetrics
        : google.adGroups
      : query.includes('ORDER BY segments.date')
        ? google.days
        : query.includes('campaign_budget.amount_micros')
          ? [
              {
                campaign: { id: '11', name: 'Shoes – Search', status: 'ENABLED' },
                campaignBudget: { amountMicros: '50000000' },
                customer: { currencyCode: 'USD' },
              },
            ]
          : [];
  return json(200, [{ results: rows }]);
});

const dayRow = (
  date: string,
  metrics: {
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
    value: number;
  },
) => ({
  segments: { date },
  metrics: {
    impressions: String(metrics.impressions),
    clicks: String(metrics.clicks),
    costMicros: String(metrics.cost),
    conversions: metrics.conversions,
    conversionsValue: metrics.value,
  },
});

let synced: Campaign;
const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const post = async (userId: string, path: string) =>
  request(ctx.app)
    .post(`/api/v1${path}`)
    .set(await as(userId))
    .send({});
const details = async (userId: string, campaignId: string) =>
  request(ctx.app)
    .get(`/api/v1/org/campaigns/${campaignId}/details`)
    .set(await as(userId));

async function connectAndSync() {
  const started = await post(CUSTOMER_A.id, '/org/connections/google_ads/start');
  const state = new URL(started.body.url).searchParams.get('state')!;
  await followConnectCallback(
    ctx,
    CUSTOMER_A.id,
    await request(ctx.app)
      .get('/api/v1/connections/google-ads/callback')
      .query({ code: 'code-1', state }),
  );
  await post(CUSTOMER_A.id, '/org/connections/google_ads/sync');
  synced = [...ctx.campaigns.values()].find((c) => c.source === 'google_ads')!;
  queries = [];
}

beforeEach(async () => {
  queries = [];
  google = {
    settings: [
      {
        campaign: {
          advertisingChannelType: 'PERFORMANCE_MAX',
          biddingStrategyType: 'MAXIMIZE_CONVERSIONS',
          servingStatus: 'SERVING',
          primaryStatus: 'ELIGIBLE',
          startDateTime: '2026-03-01 00:00:00',
          endDateTime: '2037-12-30 23:59:59',
        },
      },
    ],
    days: [
      dayRow('2026-11-21', {
        impressions: 1500,
        clicks: 80,
        cost: 40_000_000,
        conversions: 2.5,
        value: 200,
      }),
      dayRow('2026-11-22', {
        impressions: 2500,
        clicks: 120,
        cost: 60_000_000,
        conversions: 5.25,
        value: 440.5,
      }),
    ],
    adGroups: [
      { adGroup: { id: '501', name: 'Running shoes', status: 'ENABLED', type: 'SEARCH_STANDARD' } },
      { adGroup: { id: '502', name: 'Boots', status: 'PAUSED', type: 'UNSPECIFIED' } },
    ],
    adGroupMetrics: [
      {
        adGroup: { id: '501' },
        metrics: { impressions: '1500', clicks: '80', costMicros: '40000000', conversions: 2.5 },
      },
      {
        adGroup: { id: '501' },
        metrics: { impressions: '2500', clicks: '120', costMicros: '60000000', conversions: 5.25 },
      },
    ],
    refuse: [],
    refreshStatus: 200,
  };
  ctx = await createTestContext({
    googleAds: {
      client: createGoogleAdsClient({
        clientId: 'client-id',
        clientSecret: 'client-secret',
        fetch: googleFetch,
      }),
      box,
      redirectUri: 'http://localhost:4000/api/v1/connections/google-ads/callback',
      now: () => Date.parse('2026-11-24T10:00:00.000Z'),
    },
  });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  await connectAndSync();
});

describe('GET /org/campaigns/:id/details', () => {
  it('returns the stored campaign with what Google Ads reports, in plain words', async () => {
    const res = await details(MEMBER_A.id, synced.id);

    expect(res.status).toBe(200);
    expect(res.body.unavailable).toBeNull();
    expect(res.body.campaign).toMatchObject({ id: synced.id, name: 'Shoes – Search' });
    expect(res.body.google).toEqual({
      settings: {
        channel_type: 'Performance max',
        bidding_strategy: 'Maximize conversions',
        serving_status: 'Serving',
        primary_status: 'Eligible',
        start_date: '2026-03-01',
        // Google's far-future date means "no end date".
        end_date: null,
      },
      last_30_days: {
        totals: {
          impressions: 4000,
          clicks: 200,
          cost_micros: 100_000_000,
          conversions: 7.75,
          conversions_value_micros: 640_500_000,
        },
        days: [
          {
            date: '2026-11-21',
            impressions: 1500,
            clicks: 80,
            cost_micros: 40_000_000,
            conversions: 2.5,
          },
          {
            date: '2026-11-22',
            impressions: 2500,
            clicks: 120,
            cost_micros: 60_000_000,
            conversions: 5.25,
          },
        ],
      },
      ad_groups: [
        {
          id: '501',
          name: 'Running shoes',
          status: 'enabled',
          type: 'Search standard',
          impressions: 4000,
          clicks: 200,
          cost_micros: 100_000_000,
          conversions: 7.75,
        },
        // No activity, and still listed.
        {
          id: '502',
          name: 'Boots',
          status: 'paused',
          type: null,
          impressions: 0,
          clicks: 0,
          cost_micros: 0,
          conversions: 0,
        },
      ],
      fetched_at: '2026-11-24T10:00:00.000Z',
    });
  });

  it('asks Google only about this campaign, and changes nothing', async () => {
    const before = structuredClone(ctx.campaigns.get(synced.id));
    await details(CUSTOMER_A.id, synced.id);

    expect(queries).toHaveLength(4);
    for (const query of queries) expect(query).toContain('campaign.id = 11');
    expect(googleFetch.mock.calls.some(([url]) => String(url).includes(':mutate'))).toBe(false);
    expect(ctx.campaigns.get(synced.id)).toEqual(before);
    // Reading is not a change: nothing is added to the audit log.
    expect(ctx.auditEntries.filter((entry) => entry.action !== 'connection.synced')).toEqual(
      ctx.auditEntries.filter((entry) => entry.action === 'connection.connected'),
    );
  });

  it('still shows the rest when Google refuses one part', async () => {
    google.refuse = ['campaign.advertising_channel_type'];
    const res = await details(CUSTOMER_A.id, synced.id);

    expect(res.status).toBe(200);
    expect(res.body.google.settings).toBeNull();
    expect(res.body.google.last_30_days.totals.clicks).toBe(200);
    expect(res.body.google.ad_groups).toHaveLength(2);
  });

  it('lists ad groups without figures when only their metrics are refused', async () => {
    google.refuse = ['FROM ad_group\n  WHERE campaign.id = 11 AND segments.date'];
    const res = await details(CUSTOMER_A.id, synced.id);

    expect(res.body.google.ad_groups).toEqual([
      expect.objectContaining({ name: 'Boots', clicks: 0 }),
      expect.objectContaining({ name: 'Running shoes', clicks: 0 }),
    ]);
  });

  it('reports empty activity for an account that has none, as test accounts do', async () => {
    google.days = [];
    google.adGroupMetrics = [];
    const res = await details(CUSTOMER_A.id, synced.id);

    expect(res.body.google.last_30_days).toEqual({
      totals: {
        impressions: 0,
        clicks: 0,
        cost_micros: 0,
        conversions: 0,
        conversions_value_micros: 0,
      },
      days: [],
    });
  });

  it('says so, without failing, when Google answers nothing', async () => {
    google.refuse = ['FROM'];
    const res = await details(CUSTOMER_A.id, synced.id);

    expect(res.status).toBe(200);
    expect(res.body.google).toBeNull();
    expect(res.body.unavailable).toBe('Google Ads did not answer. Try again in a moment.');
    expect(res.body.campaign.id).toBe(synced.id);
  });

  it('says so when access to Google Ads has expired', async () => {
    google.refreshStatus = 400;
    const res = await details(CUSTOMER_A.id, synced.id);

    expect(res.status).toBe(200);
    expect(res.body.google).toBeNull();
    expect(res.body.unavailable).toBe(
      'Google Ads access has expired or was removed. Connect it again.',
    );
  });

  it('never asks Google about a sample campaign', async () => {
    await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
    const sample = [...ctx.campaigns.values()].find((c) => c.source === 'sample')!;
    queries = [];
    const res = await details(CUSTOMER_A.id, sample.id);

    expect(res.status).toBe(200);
    expect(res.body.google).toBeNull();
    expect(res.body.unavailable).toMatch(/only available for campaigns synced from Google Ads/);
    expect(queries).toEqual([]);
  });

  it('never puts an id that is not digits into a query', async () => {
    ctx.campaigns.set(synced.id, { ...synced, external_id: '11 OR campaign.id != 0' });
    const res = await details(CUSTOMER_A.id, synced.id);

    expect(res.body.google).toBeNull();
    expect(queries).toEqual([]);
  });

  it('reports another organization’s campaign as not found, and asks Google nothing', async () => {
    const res = await details(CUSTOMER_B.id, synced.id);

    expect(res.status).toBe(404);
    expect(queries).toEqual([]);
  });

  it('refuses admins and unknown ids', async () => {
    expect((await details(ADMIN.id, synced.id)).status).toBe(403);
    expect((await details(CUSTOMER_A.id, 'not-a-uuid')).status).toBe(400);
    expect((await details(CUSTOMER_A.id, '99999999-9999-4999-8999-999999999999')).status).toBe(404);
  });

  it('answers for a stored campaign when the server has no Google Ads set up', async () => {
    const bare = await createTestContext();
    await request(bare.app)
      .post(`/api/v1/admin/organizations/${ORG_A.id}/sample-campaigns`)
      .set({ Authorization: await bare.bearer(ADMIN.id) })
      .send({});
    const sample = [...bare.campaigns.values()][0]!;
    const res = await request(bare.app)
      .get(`/api/v1/org/campaigns/${sample.id}/details`)
      .set({ Authorization: await bare.bearer(CUSTOMER_A.id) });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ google: null, campaign: { id: sample.id } });
  });
});
