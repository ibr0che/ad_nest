import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Campaign, MarketResearch } from '@adnest/shared';
import type { AuditInput } from '../metrics/accountAudit';
import { buildCompetitiveMap } from '../metrics/competitiveMap';
import type {
  KeywordDay,
  SearchTermDay,
  StoredCampaignState,
  StoredConversionAction,
  StoredKeyword,
} from '../repositories/types';
import { ADMIN, CUSTOMER_A, ORG_A, createTestContext } from './helpers';

const TODAY = '2026-11-28';
const NOW = Date.parse('2026-11-28T10:00:00Z');
const dateAgo = (i: number) => new Date(NOW - (i + 1) * 86_400_000).toISOString().slice(0, 10);

const campaign: Campaign = {
  id: 'a',
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: 'a',
  name: 'Shoes search',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: '2026-11-28T08:00:00.000Z',
  created_at: '2026-11-01T00:00:00.000Z',
};
const keyword = (criterion_id: string, text: string): StoredKeyword => ({
  campaign_id: 'a',
  ad_group_external_id: '1',
  criterion_id,
  text,
  match_type: 'phrase',
  negative: false,
  status: 'enabled',
  cpc_bid_micros: null,
  manual_bidding: false,
});
const kwDay = (criterion_id: string, clicks: number, conversions: number, i = 2): KeywordDay => ({
  campaign_id: 'a',
  ad_group_external_id: '1',
  criterion_id,
  date: dateAgo(i),
  impressions: clicks * 10,
  clicks,
  cost_micros: clicks * 2_000_000,
  conversions,
  conversion_value_micros: 0,
});
const term = (search_term: string, clicks: number, conversions: number): SearchTermDay => ({
  campaign_id: 'a',
  ad_group_external_id: '1',
  search_term,
  status: 'none',
  date: dateAgo(2),
  impressions: clicks * 10,
  clicks,
  cost_micros: clicks * 2_000_000,
  conversions,
  conversion_value_micros: 0,
});
const searchState: StoredCampaignState = {
  campaign_id: 'a',
  channel_type: 'SEARCH',
  bidding_strategy_type: null,
  primary_status: 'ELIGIBLE',
  primary_status_reasons: [],
  optimization_score: null,
  search_impression_share: 0.4,
  search_budget_lost_impression_share: 0.05,
  search_rank_lost_impression_share: 0.55,
  ad_strengths: [],
};
const action: StoredConversionAction = {
  external_id: '7',
  name: 'Purchase',
  status: 'ENABLED',
  type: 'WEBPAGE',
  category: 'PURCHASE',
  primary_for_goal: true,
  include_in_conversions: true,
  last_conversion_date: '2026-11-25',
  last_tag_seen_date: '2026-11-27',
};
const audit = (overrides: Partial<AuditInput> = {}): AuditInput => ({
  today: TODAY,
  campaigns: [campaign],
  daily: [],
  keywords: [keyword('11', 'running shoes'), keyword('12', 'trail shoes')],
  keywordDays: [kwDay('11', 40, 4), kwDay('12', 25, 0), kwDay('11', 99, 9, 45)],
  searchTermDays: [term('cheap running shoes', 5, 0), term('shoe glue', 0, 0)],
  campaignStates: [searchState],
  conversionActions: [action],
  conversionActionsSyncedAt: '2026-11-28T08:00:00.000Z',
  recommendations: [],
  business: null,
  profile: null,
  now: NOW,
  ...overrides,
});
const research: MarketResearch = {
  id: '00000000-0000-4000-8000-000000000001',
  status: 'done',
  started_at: '2026-11-27T08:00:00.000Z',
  finished_at: '2026-11-27T08:05:00.000Z',
  error: null,
  findings: [
    {
      category: 'competitor_offers',
      observation: 'Rivals advertise free returns on running shoes.',
      basis: 'fact',
      confidence: 'medium',
      relevance: 'high',
      sources: [
        {
          url: 'https://example.com/a',
          source_type: 'public_web',
          checked_at: '2026-11-27T08:05:00.000Z',
        },
      ],
    },
    {
      category: 'seasonality',
      observation: 'Sales peak in spring.',
      basis: 'inference',
      confidence: 'low',
      relevance: 'medium',
      sources: [
        {
          url: 'https://example.com/b',
          source_type: 'public_web',
          checked_at: '2026-11-27T08:05:00.000Z',
        },
      ],
    },
  ],
  account_terms: [],
  account_currency: 'USD',
  dropped: 0,
  model: null,
};

describe('buildCompetitiveMap', () => {
  it('places keywords by rank loss and paid CPC, from the last 30 days only', () => {
    const map = buildCompetitiveMap({ audit: audit(), research: null });
    const running = map.opportunities.find((o) => o.id === 'keyword:running shoes')!;
    // The day 45 days ago is outside the period.
    expect(running.customer_performance).toMatchObject({ clicks: 40, conversions: 4 });
    expect(running.competition).toMatchObject({ value: 0.55, kind: 'reported' });
    expect(running.bid_pressure).toMatchObject({ value: 2_000_000, kind: 'derived' });
    expect(running.search_demand).toMatchObject({ value: 400, kind: 'reported' });
    expect(running.business_relevance.level).toBe('high');
    expect(running.confidence).toBe('medium');
    // Converts but outranked on 55% of searches.
    expect(running.recommendation.action).toMatch(/outranked .* 55%/);
    expect(running.recommendation.requires_approval).toBe(true);
  });

  it('flags waste only when tracking records, and never fills unknown figures', () => {
    const map = buildCompetitiveMap({ audit: audit(), research: null });
    const trail = map.opportunities.find((o) => o.id === 'keyword:trail shoes')!;
    expect(trail.recommendation.action).toMatch(/Consider pausing/);
    expect(trail.business_relevance.level).toBeNull();

    const blind = buildCompetitiveMap({
      audit: audit({ conversionActions: [], campaignStates: [] }),
      research: null,
    });
    const trailBlind = blind.opportunities.find((o) => o.id === 'keyword:trail shoes')!;
    expect(trailBlind.recommendation).toMatchObject({ requires_approval: false });
    expect(trailBlind.recommendation.action).toMatch(/tracking is not recording/);
    expect(trailBlind.competition).toMatchObject({ value: null, kind: null });
  });

  it('adds searches that are not keywords, skipping those without clicks', () => {
    const map = buildCompetitiveMap({ audit: audit(), research: null });
    const ids = map.opportunities.map((o) => o.id);
    expect(ids).toContain('search_term:cheap running shoes');
    expect(ids).not.toContain('search_term:shoe glue');
    const cheap = map.opportunities.find((o) => o.id === 'search_term:cheap running shoes')!;
    expect(cheap.recommendation.action).toMatch(/negative keyword/);
  });

  it('attaches Niche Intelligence and product links as labelled evidence', () => {
    const map = buildCompetitiveMap({
      audit: audit({
        business: {
          product_links: [
            {
              campaign_id: 'a',
              campaign_name: 'Shoes search',
              product_id: 'p1',
              product_title: 'Road Runner',
              confidence: 'confirmed',
              evidence: [],
            },
          ],
        } as unknown as AuditInput['business'],
      }),
      research,
    });
    expect(map.competitor_evidence.map((f) => f.category)).toEqual(['competitor_offers']);
    expect(map.niche_checked_at).toBe('2026-11-27T08:05:00.000Z');
    const running = map.opportunities.find((o) => o.id === 'keyword:running shoes')!;
    expect(running.products).toEqual(['Road Runner']);
    expect(running.evidence).toContainEqual(
      expect.objectContaining({
        source: 'niche_intelligence',
        kind: 'reported',
        url: 'https://example.com/a',
      }),
    );
  });

  it('is empty without Google Ads and still lists what is unavailable', () => {
    const map = buildCompetitiveMap({ audit: audit({ campaigns: [] }), research: null });
    expect(map).toMatchObject({ has_google_ads: false, opportunities: [] });
    expect(map.unavailable.map((u) => u.name).join(' ')).toMatch(/Auction Insights/);
  });
});

describe('GET /org/competitive-map', () => {
  it('answers for the caller’s organization and refuses admins', async () => {
    const ctx = await createTestContext();
    const as = async (id: string) => ({ Authorization: await ctx.bearer(id) });
    const ok = await request(ctx.app)
      .get('/api/v1/org/competitive-map')
      .set(await as(CUSTOMER_A.id));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ has_google_ads: false, opportunities: [] });

    const refused = await request(ctx.app)
      .get('/api/v1/org/competitive-map')
      .set(await as(ADMIN.id));
    expect(refused.status).toBe(403);
  });
});
