import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { latestMarketResearchSchema } from '@adnest/shared';
import { AiError, type AiClient, type AiWebResearch } from '../lib/ai';
import { readResearchReply } from '../lib/ai/webResearch';
import { emptyProfile } from '../services/businessProfileService';
import {
  STALE_AFTER_MS,
  accountTerms,
  checkFindings,
  type ModelResearch,
} from '../services/marketResearchService';
import { CUSTOMER_A, MEMBER_A, ORG_A, createTestContext } from './helpers';

const CHECKED = '2026-12-15T12:00:00.000Z';
const finding = (
  overrides: Partial<ModelResearch['findings'][number]> = {},
): ModelResearch['findings'][number] => ({
  category: 'search_intent',
  observation: 'People search for emergency plumbers at night.',
  basis: 'fact',
  confidence: 'high',
  relevance: 'high',
  source_urls: ['https://example.org/plumbing-searches'],
  ...overrides,
});
const check = (findings: ModelResearch['findings'], seenUrls: string[]) =>
  checkFindings(
    { findings },
    {
      seenUrls,
      website: 'https://www.joesplumbing.com',
      competitors: ['Acme Pipes'],
      checkedAt: CHECKED,
    },
  );

describe('market research checks (pure)', () => {
  it('keeps only sources the search returned, and decides their type in code', () => {
    const { findings, dropped } = check(
      [
        finding({
          source_urls: [
            'https://example.org/plumbing-searches#top',
            'https://support.google.com/adspolicy/answer/6008942',
            'https://joesplumbing.com/services/',
            'https://invented.example/never-read',
          ],
        }),
      ],
      [
        'https://example.org/plumbing-searches',
        'https://support.google.com/adspolicy/answer/6008942',
        'https://joesplumbing.com/services',
      ],
    );
    expect(dropped).toBe(0);
    expect(findings[0]!.sources).toEqual([
      {
        url: 'https://example.org/plumbing-searches',
        source_type: 'public_web',
        checked_at: CHECKED,
      },
      {
        url: 'https://support.google.com/adspolicy/answer/6008942',
        source_type: 'official_google',
        checked_at: CHECKED,
      },
      {
        url: 'https://joesplumbing.com/services',
        source_type: 'customer_website',
        checked_at: CHECKED,
      },
    ]);
  });

  it('drops findings with no real source, private competitor figures and unsourced numbers', () => {
    const seen = ['https://example.org/plumbing-searches'];
    const { findings, dropped } = check(
      [
        finding({ source_urls: ['https://invented.example/page'] }),
        finding({ source_urls: [] }),
        finding({
          category: 'competitor_positioning',
          observation: 'Acme Pipes spends about 5000 a month on ads.',
        }),
        finding({
          category: 'cpc_pressure',
          observation: 'Acme Pipes probably gets 40 conversions a month.',
        }),
        finding({
          category: 'cpc_pressure',
          basis: 'inference',
          observation: 'The industry average cost per click is likely $7.',
        }),
        finding({
          category: 'competitor_offers',
          observation: 'Competitors advertise free estimates and 24/7 service.',
        }),
      ],
      seen,
    );
    expect(dropped).toBe(5);
    expect(findings.map((f) => f.observation)).toEqual([
      'Competitors advertise free estimates and 24/7 service.',
    ]);
  });

  it('sums the account’s search terms by term, most clicked first, with cost per click', () => {
    const terms = accountTerms({
      keywords: [],
      adGroups: [],
      negatives: [],
      searchTerms: [
        {
          campaign_external_id: '1',
          term: 'plumber',
          clicks: 3,
          cost_micros: 9_000_000,
          conversions: 1,
        },
        {
          campaign_external_id: '2',
          term: 'plumber',
          clicks: 1,
          cost_micros: 3_000_000,
          conversions: 0,
        },
        { campaign_external_id: '1', term: 'drain', clicks: 0, cost_micros: 0, conversions: 0 },
      ],
    });
    expect(terms).toEqual([
      {
        term: 'plumber',
        clicks: 4,
        cost_micros: 12_000_000,
        average_cpc_micros: 3_000_000,
        conversions: 1,
      },
      { term: 'drain', clicks: 0, cost_micros: 0, average_cpc_micros: null, conversions: 0 },
    ]);
    expect(accountTerms(null)).toEqual([]);
  });

  it('reads the answer and every page the tools saw from a Responses API reply', () => {
    const reply = readResearchReply({
      model: 'm',
      output: [
        {
          type: 'web_search_call',
          action: {
            sources: [{ url: 'https://a.example/x#frag' }, { url: 'javascript:alert(1)' }],
          },
        },
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: '{"findings": []}',
              annotations: [{ type: 'url_citation', url: 'https://b.example/y/' }],
            },
          ],
        },
      ],
      usage: { input_tokens: 10, output_tokens: 5, cost: 0.02 },
    });
    expect(reply.text).toBe('{"findings": []}');
    expect(reply.seenUrls.sort()).toEqual(['https://a.example/x', 'https://b.example/y']);
    expect(() => readResearchReply({ nope: true })).toThrow(AiError);
  });
});

describe('market research through the API', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const research = vi.fn<AiWebResearch['research']>();
  const ai = {
    provider: 'test',
    local: false,
    model: 'test-model',
    generate: vi.fn(),
    webResearch: { research } as AiWebResearch,
  } as AiClient;

  const call = async (method: 'get' | 'post', userId: string, path: string) =>
    request(ctx.app)
      [method](`/api/v1${path}`)
      .set({ Authorization: await ctx.bearer(userId) });
  /** The background run finishes on the next turns of the event loop with a fake model. */
  const settled = async () => {
    for (let i = 0; i < 20; i += 1) {
      const latest = latestMarketResearchSchema.parse(
        (await call('get', CUSTOMER_A.id, '/org/market-research')).body,
      );
      if (latest.research?.status !== 'running') return latest.research;
    }
    throw new Error('research did not finish');
  };

  beforeEach(async () => {
    research.mockReset();
    ctx = await createTestContext({ ai: { ai } });
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    await ctx.repos.businessProfiles.upsert(
      ORG_A.id,
      {
        ...emptyProfile(ORG_A.id),
        industry: 'Plumbing',
        website: 'https://joesplumbing.com',
        competitors: ['Acme Pipes'],
      },
      CUSTOMER_A.id,
    );
  });

  it('starts research for an owner, stores the checked findings and records the run', async () => {
    research.mockResolvedValue({
      output: {
        findings: [
          finding(),
          finding({
            observation: 'Acme Pipes spent 12,000 on ads last month.',
            category: 'competitor_positioning',
          }),
        ],
      },
      seenUrls: ['https://example.org/plumbing-searches'],
      model: 'research-model',
      usage: { input_tokens: 100, output_tokens: 50 },
    });
    const empty = await call('get', CUSTOMER_A.id, '/org/market-research');
    expect(empty.body).toEqual({ research: null });

    const started = await call('post', CUSTOMER_A.id, '/org/market-research/refresh');
    expect(started.status).toBe(202);
    expect(started.body.status).toBe('running');

    const done = await settled();
    expect(done).toMatchObject({ status: 'done', dropped: 1, model: 'research-model' });
    expect(done!.findings).toHaveLength(1);
    // The business facts were sent as data; no account figures beyond search terms.
    const sent = research.mock.calls[0]![0];
    expect(sent.input).toContain('Plumbing');
    expect(sent.input).toContain('Acme Pipes');
    expect(ctx.aiRuns.at(-1)).toMatchObject({ purpose: 'market_research', status: 'succeeded' });
    expect(ctx.auditEntries.at(-1)).toMatchObject({ action: 'market_research.refreshed' });

    // Members read it; only owners refresh.
    expect((await call('get', MEMBER_A.id, '/org/market-research')).body.research.id).toBe(
      done!.id,
    );
    expect((await call('post', MEMBER_A.id, '/org/market-research/refresh')).status).toBe(403);
  });

  it('stores a failure the owner can read, and refuses a second run while one is going', async () => {
    let finish: (value: never) => void = () => undefined;
    research.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => (finish = () => reject(new AiError('unavailable', 'x')))),
    );
    expect((await call('post', CUSTOMER_A.id, '/org/market-research/refresh')).status).toBe(202);
    expect((await call('post', CUSTOMER_A.id, '/org/market-research/refresh')).status).toBe(409);
    finish(undefined as never);
    const failed = await settled();
    expect(failed).toMatchObject({ status: 'failed', findings: [] });
    expect(failed!.error).toMatch(/could not finish/);
    expect(ctx.aiRuns.at(-1)).toMatchObject({ status: 'failed', error: 'unavailable' });
  });

  it('shows a run cut short as failed, so it can be started again', async () => {
    await ctx.repos.marketResearch.start({
      organization_id: ORG_A.id,
      requested_by: CUSTOMER_A.id,
      started_at: new Date(Date.now() - STALE_AFTER_MS - 1000).toISOString(),
    });
    const latest = await call('get', CUSTOMER_A.id, '/org/market-research');
    expect(latest.body.research).toMatchObject({ status: 'failed' });
  });

  it('asks for the business profile first when it knows nothing about the business', async () => {
    await ctx.repos.businessProfiles.upsert(ORG_A.id, emptyProfile(ORG_A.id), CUSTOMER_A.id);
    const refused = await call('post', CUSTOMER_A.id, '/org/market-research/refresh');
    expect(refused.status).toBe(400);
    expect(research).not.toHaveBeenCalled();
  });
});
