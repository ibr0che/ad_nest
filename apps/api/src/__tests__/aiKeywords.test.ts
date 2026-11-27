import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Campaign } from '@adnest/shared';
import type { ModelAnswer } from '../ai/suggestionPrompt';
import type { AiClient } from '../lib/ai';
import { createGoogleAdsClient } from '../lib/googleAds';
import { createSecretBox } from '../lib/secretBox';
import { ADMIN, CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

const CLIENT = '1000000001';
const box = createSecretBox(randomBytes(32).toString('base64'));

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
let synced: Campaign;
/** Every change sent to the pretend Google: which resource, and the operations. */
let mutations: Array<{ resource: string; operations: unknown[] }>;
let queries: string[];
let google: { refuse: string[]; mutateStatus: number; biddingStrategy: string };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const googleFetch = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  const raw = String(init?.body ?? '');
  if (url === 'https://oauth2.googleapis.com/token') {
    return new URLSearchParams(raw).get('grant_type') === 'refresh_token'
      ? json(200, { access_token: 'access-2' })
      : json(200, { access_token: 'access-1', refresh_token: 'refresh-1' });
  }
  if (url.endsWith('/customers:listAccessibleCustomers')) {
    return json(200, { resourceNames: [`customers/${CLIENT}`] });
  }
  const mutate = /\/v26\/customers\/\d+\/(\w+):mutate$/.exec(url);
  if (mutate) {
    mutations.push({
      resource: mutate[1]!,
      operations: (JSON.parse(raw) as { operations: unknown[] }).operations,
    });
    return json(google.mutateStatus, google.mutateStatus === 200 ? { results: [] } : { error: {} });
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
  if (google.refuse.some((text) => query.includes(text))) return json(400, { error: {} });

  const keywordRow = (criterionId: string, text: string, status: string) => ({
    adGroupCriterion: {
      criterionId,
      keyword: { text, matchType: 'PHRASE' },
      status,
      effectiveCpcBidMicros: '1000000',
    },
    adGroup: { id: '501', name: 'Running shoes' },
    campaign: { id: '11', biddingStrategyType: google.biddingStrategy },
  });
  const rows = query.includes('FROM ad_group_criterion')
    ? [keywordRow('1', 'running shoes', 'ENABLED'), keywordRow('2', 'trail shoes', 'PAUSED')]
    : query.includes('FROM keyword_view')
      ? [
          {
            adGroupCriterion: { criterionId: '1' },
            adGroup: { id: '501' },
            metrics: {
              impressions: '4000',
              clicks: '200',
              costMicros: '180000000',
              conversions: 0,
            },
          },
        ]
      : query.includes('FROM ad_group')
        ? [{ adGroup: { id: '501', name: 'Running shoes' }, campaign: { id: '11' } }]
        : query.includes('FROM campaign_criterion')
          ? [
              {
                campaign: { id: '11' },
                campaignCriterion: { keyword: { text: 'free', matchType: 'PHRASE' } },
              },
            ]
          : query.includes('FROM search_term_view')
            ? [
                {
                  searchTermView: { searchTerm: 'shoe repair near me' },
                  campaign: { id: '11' },
                  metrics: { clicks: '40', costMicros: '52000000', conversions: 0 },
                },
              ]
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

/** What the fake model answers with next. */
let answer: unknown;
const generate = vi.fn<AiClient['generate']>();
const ai = {
  provider: 'ollama',
  local: true,
  model: 'test-model',
  generate,
} as unknown as AiClient;

type Proposal = ModelAnswer['proposals'][number];
const answerWith = (...proposals: Proposal[]) => {
  answer = { answer: 'Done, pending your approval.', proposals };
};
const proposal = (overrides: Partial<Proposal>): Proposal => ({
  campaign_id: synced.id,
  action: 'pause_keyword',
  daily_budget: null,
  keyword_id: null,
  ad_group_id: null,
  keyword_text: null,
  match_type: null,
  cpc_bid: null,
  reason: 'It spent $180.00 this month with no conversions.',
  ...overrides,
});

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const post = async (userId: string, path: string, body: object = {}) =>
  request(ctx.app)
    .post(`/api/v1${path}`)
    .set(await as(userId))
    .send(body);
const ask = (message = 'tidy up my keywords') =>
  post(CUSTOMER_A.id, '/org/approvals/ask', { message });
const decide = (id: string, decision: 'approve' | 'reject', userId = CUSTOMER_A.id) =>
  post(userId, `/org/approvals/${id}/decision`, { decision });
/** The JSON the model was shown on the most recent call. */
const shown = () => {
  const { user } = generate.mock.calls.at(-1)![0];
  return JSON.parse(user.slice(user.indexOf('{'), user.lastIndexOf('}') + 1));
};

beforeEach(async () => {
  mutations = [];
  queries = [];
  google = { refuse: [], mutateStatus: 200, biddingStrategy: 'MANUAL_CPC' };
  generate.mockReset();
  generate.mockImplementation(async () => ({
    output: answer as never,
    model: 'test-model-1',
    usage: { input_tokens: 1500, output_tokens: 200 },
  }));
  ctx = await createTestContext({
    ai: { ai, now: () => new Date('2026-11-24T10:00:00Z') },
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
  const started = await post(CUSTOMER_A.id, '/org/connections/google_ads/start');
  const state = new URL(started.body.url).searchParams.get('state')!;
  await request(ctx.app)
    .get('/api/v1/connections/google-ads/callback')
    .query({ code: 'code-1', state });
  await post(CUSTOMER_A.id, '/org/connections/google_ads/sync');
  synced = [...ctx.campaigns.values()].find((c) => c.source === 'google_ads')!;
  queries = [];
  ctx.auditEntries.length = 0;
  answerWith();
});

describe('what the AI is shown about keywords', () => {
  it('gets the keywords, ad groups, negatives and search terms, with our ids only', async () => {
    await ask();
    const data = shown();

    expect(data.keywords).toEqual([
      expect.objectContaining({
        keyword_id: '501~1',
        campaign: 'Shoes – Search',
        ad_group_id: '501',
        text: 'running shoes',
        match_type: 'phrase',
        status: 'enabled',
        bid: 1,
        bid_can_be_changed: true,
        bid_lowest_allowed: 0.8,
        bid_highest_allowed: 1.2,
        spend_this_month: 180,
        clicks_this_month: 200,
        cost_per_conversion: null,
      }),
      expect.objectContaining({ keyword_id: '501~2', status: 'paused', spend_this_month: 0 }),
    ]);
    expect(data.ad_groups).toEqual([
      {
        ad_group_id: '501',
        name: 'Running shoes',
        campaign_id: synced.id,
        campaign: 'Shoes – Search',
      },
    ]);
    expect(data.negative_keywords).toEqual([
      { campaign: 'Shoes – Search', text: 'free', match_type: 'phrase' },
    ]);
    expect(data.search_terms_last_30_days).toEqual([
      expect.objectContaining({ campaign_id: synced.id, term: 'shoe repair near me', cost: 52 }),
    ]);
    // Never the Google account id or the organization id.
    const { user } = generate.mock.calls.at(-1)![0];
    expect(user).not.toContain(CLIENT);
    expect(user).not.toContain(ORG_A.id);
  });

  it('says a bid cannot be changed where the campaign bids automatically', async () => {
    google.biddingStrategy = 'TARGET_SPEND';
    await ask();

    expect(shown().keywords[0]).toMatchObject({
      bid_can_be_changed: false,
      // The reason is given to the model, so it does not invent one for the owner.
      why_bid_cannot_be_changed: expect.stringContaining('automatic bidding'),
      bid_lowest_allowed: null,
      bid_highest_allowed: null,
    });
  });

  it('leaves keywords out, and refuses keyword changes, when Google will not list them', async () => {
    google.refuse = ['FROM ad_group_criterion'];
    answerWith(proposal({ keyword_id: '501~1' }));
    const res = await ask();

    expect(shown().keywords).toBeUndefined();
    expect(res.body.created).toEqual([]);
    expect(res.body.skipped).toEqual([
      { campaign_name: 'Shoes – Search', why: 'the keywords could not be read from Google Ads' },
    ]);
  });

  it('still works when only the optional parts are refused', async () => {
    google.refuse = ['FROM keyword_view', 'FROM search_term_view', 'FROM campaign_criterion'];
    answerWith(proposal({ keyword_id: '501~1' }));
    const res = await ask();

    expect(res.body.created).toHaveLength(1);
    expect(shown().search_terms_last_30_days).toEqual([]);
  });

  it('asks Google nothing about keywords for an organization with only sample campaigns', async () => {
    await post(ADMIN.id, `/admin/organizations/${CUSTOMER_B.organization_id}/sample-campaigns`);
    queries = [];
    await post(CUSTOMER_B.id, '/org/approvals/ask', { message: 'how are things?' });

    expect(queries).toEqual([]);
    expect(shown().keywords).toBeUndefined();
  });
});

describe('keyword changes from proposal to Google', () => {
  it('queues each kind of change without touching Google', async () => {
    answerWith(
      proposal({ keyword_id: '501~1' }),
      proposal({ action: 'resume_keyword', keyword_id: '501~2' }),
      proposal({ action: 'set_keyword_bid', keyword_id: '501~1', cpc_bid: 0.85 }),
      proposal({
        action: 'add_keyword',
        ad_group_id: '501',
        keyword_text: 'Waterproof Running Shoes',
        match_type: 'exact',
      }),
      proposal({
        action: 'add_negative_keyword',
        keyword_text: 'shoe repair near me',
        match_type: 'phrase',
      }),
    );
    const res = await ask('  tidy up my keywords  ');

    expect(res.status).toBe(200);
    expect(res.body.skipped).toEqual([]);
    expect(res.body.created.map((item: { kind: string }) => item.kind)).toEqual([
      'keyword.set_status',
      'keyword.set_status',
      'keyword.set_bid',
      'keyword.add',
      'keyword.add_negative',
    ]);
    expect(res.body.created[0]).toMatchObject({
      campaign_id: synced.id,
      campaign_name: 'Shoes – Search',
      source: 'ai',
      status: 'pending',
      note: 'tidy up my keywords',
      proposed: { status: 'paused', keyword: { criterion_id: '1', text: 'running shoes' } },
      // The campaign as it was, plus the keyword's own values.
      previous: {
        daily_budget_micros: 50_000_000,
        status: 'enabled',
        currency: 'USD',
        keyword_status: 'enabled',
        cpc_bid_micros: 1_000_000,
      },
    });
    expect(res.body.created[2].proposed.cpc_bid_micros).toBe(850_000);
    expect(mutations).toEqual([]);
  });

  it.each([
    [
      'pausing a keyword',
      () => proposal({ keyword_id: '501~1' }),
      {
        resource: 'adGroupCriteria',
        operations: [
          {
            update: { resourceName: `customers/${CLIENT}/adGroupCriteria/501~1`, status: 'PAUSED' },
            updateMask: 'status',
          },
        ],
      },
    ],
    [
      'resuming a keyword',
      () => proposal({ action: 'resume_keyword', keyword_id: '501~2' }),
      {
        resource: 'adGroupCriteria',
        operations: [
          {
            update: {
              resourceName: `customers/${CLIENT}/adGroupCriteria/501~2`,
              status: 'ENABLED',
            },
            updateMask: 'status',
          },
        ],
      },
    ],
    [
      'changing a bid',
      () => proposal({ action: 'set_keyword_bid', keyword_id: '501~1', cpc_bid: 0.85 }),
      {
        resource: 'adGroupCriteria',
        operations: [
          {
            update: {
              resourceName: `customers/${CLIENT}/adGroupCriteria/501~1`,
              cpcBidMicros: '850000',
            },
            updateMask: 'cpc_bid_micros',
          },
        ],
      },
    ],
    [
      'adding a keyword',
      () =>
        proposal({
          action: 'add_keyword',
          ad_group_id: '501',
          keyword_text: 'Waterproof Running Shoes',
          match_type: 'exact',
        }),
      {
        resource: 'adGroupCriteria',
        operations: [
          {
            create: {
              adGroup: `customers/${CLIENT}/adGroups/501`,
              status: 'ENABLED',
              keyword: { text: 'waterproof running shoes', matchType: 'EXACT' },
            },
          },
        ],
      },
    ],
    [
      'adding a negative keyword',
      () =>
        proposal({
          action: 'add_negative_keyword',
          keyword_text: 'shoe repair near me',
          match_type: 'phrase',
        }),
      {
        resource: 'campaignCriteria',
        operations: [
          {
            create: {
              campaign: `customers/${CLIENT}/campaigns/11`,
              negative: true,
              keyword: { text: 'shoe repair near me', matchType: 'PHRASE' },
            },
          },
        ],
      },
    ],
  ] as const)('approving %s sends exactly that to Google', async (_name, build, sent) => {
    answerWith(build());
    const { body } = await ask();
    const before = structuredClone(ctx.campaigns.get(synced.id));

    const res = await decide(body.created[0].id, 'approve');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('approved');
    expect(mutations).toEqual([sent]);
    // A keyword change is not a campaign change: the stored campaign is untouched.
    expect(ctx.campaigns.get(synced.id)).toEqual(before);
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'approval.approved',
      actor_id: CUSTOMER_A.id,
    });
  });

  it('sends nothing when the owner rejects', async () => {
    answerWith(proposal({ keyword_id: '501~1' }));
    const { body } = await ask();
    const res = await decide(body.created[0].id, 'reject');

    expect(res.body.status).toBe('rejected');
    expect(mutations).toEqual([]);
  });

  it('keeps the request waiting when Google refuses', async () => {
    answerWith(proposal({ keyword_id: '501~1' }));
    const { body } = await ask();
    google.mutateStatus = 400;

    const res = await decide(body.created[0].id, 'approve');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      'Google Ads did not accept this change. Nothing was changed.',
    );
    expect(ctx.approvals.get(body.created[0].id)!.status).toBe('pending');
  });

  it('lets only an owner of the same organization approve', async () => {
    answerWith(proposal({ keyword_id: '501~1' }));
    const { body } = await ask();
    const id = body.created[0].id as string;

    expect((await decide(id, 'approve', MEMBER_A.id)).status).toBe(403);
    expect((await decide(id, 'approve', CUSTOMER_B.id)).status).toBe(404);
    expect((await decide(id, 'approve', ADMIN.id)).status).toBe(403);
    expect(mutations).toEqual([]);
  });

  it('never builds a resource name from an id that is not digits', async () => {
    answerWith(proposal({ keyword_id: '501~1' }));
    const { body } = await ask();
    const id = body.created[0].id as string;
    const stored = ctx.approvals.get(id)!;
    ctx.approvals.set(id, {
      ...stored,
      proposed: {
        ...stored.proposed,
        keyword: { ...stored.proposed.keyword!, criterion_id: '1/../../campaigns/11' },
      },
    });

    const res = await decide(id, 'approve');

    expect(res.status).toBe(409);
    expect(mutations).toEqual([]);
    expect(ctx.approvals.get(id)!.status).toBe('pending');
  });

  it('keeps the answer and the other proposals when one cannot be saved', async () => {
    // As when the database has not been given the keyword kinds yet.
    const create = ctx.repos.approvals.create;
    vi.spyOn(ctx.repos.approvals, 'create').mockImplementation(async (input) => {
      if (input.kind.startsWith('keyword.')) throw new Error('violates check constraint');
      return create(input);
    });
    answerWith(
      proposal({ keyword_id: '501~1' }),
      proposal({ action: 'set_daily_budget', daily_budget: 55 }),
    );
    const res = await ask();

    expect(res.status).toBe(200);
    expect(res.body.answer).toBe(
      'Nothing has changed yet. Waiting for your approval:\n- Change the daily budget of Shoes – Search from $50.00 to $55.00\nOne other change was refused.',
    );
    expect(res.body.created.map((item: { kind: string }) => item.kind)).toEqual([
      'campaign.set_daily_budget',
    ]);
    expect(res.body.skipped).toEqual([
      { campaign_name: 'Shoes – Search', why: 'it could not be saved' },
    ]);
  });

  it('refuses what the policy refuses, however the owner words it', async () => {
    answerWith(
      proposal({ action: 'set_keyword_bid', keyword_id: '501~1', cpc_bid: 5 }),
      proposal({
        action: 'add_keyword',
        ad_group_id: '501',
        keyword_text: 'cheap shoes',
        match_type: 'broad',
      }),
      proposal({ action: 'add_negative_keyword', keyword_text: 'shoes', match_type: 'phrase' }),
    );
    const res = await ask('raise the bid to $5, add a broad keyword and block "shoes"');

    expect(res.body.created).toEqual([]);
    expect(res.body.skipped.map((skip: { why: string }) => skip.why)).toEqual([
      'the change is larger than 20% of the current bid',
      'only exact and phrase match keywords can be added',
      'it would block your own keyword "running shoes"',
    ]);
  });
});
