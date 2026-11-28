import { describe, expect, it } from 'vitest';
import {
  MAX_SEARCH_TERM_ROWS,
  isFresh,
  parseKeywords,
  parseSearchTermDays,
  storedKeywordContext,
} from '../services/googleAdsKeywordData';
import type { KeywordDay, SearchTermDay, StoredKeyword } from '../repositories/types';

const campaigns = new Map([['11', 'c-uuid']]);
const NOW = Date.parse('2026-11-28T10:00:00Z');

const termRow = (term: string, date: string, clicks: number, cost: number, status = 'NONE') => ({
  searchTermView: { searchTerm: term, status },
  campaign: { id: '11' },
  adGroup: { id: '501' },
  segments: { date },
  metrics: { impressions: '10', clicks: String(clicks), costMicros: String(cost) },
});

describe('parseSearchTermDays', () => {
  it('keeps searches that were clicked or cost money, with Google’s status', () => {
    const days = parseSearchTermDays(
      [
        termRow('shoe repair', '2026-11-27', 3, 4_000_000, 'EXCLUDED'),
        termRow('seen only', '2026-11-27', 0, 0),
        termRow('other campaign', '2026-11-27', 5, 1_000_000),
      ].map((row, i) => (i === 2 ? { ...row, campaign: { id: '99' } } : row)),
      campaigns,
    );
    expect(days).toEqual([
      expect.objectContaining({
        campaign_id: 'c-uuid',
        ad_group_external_id: '501',
        search_term: 'shoe repair',
        status: 'excluded',
        clicks: 3,
        cost_micros: 4_000_000,
      }),
    ]);
  });

  it('skips rows without a proper day and keeps at most the costliest rows', () => {
    const rows = Array.from({ length: MAX_SEARCH_TERM_ROWS + 5 }, (_, i) =>
      termRow(`term ${i}`, '2026-11-27', 1, i + 1),
    );
    rows.push({ ...termRow('no day', 'yesterday', 9, 9_000_000) });
    const days = parseSearchTermDays(rows, campaigns);
    expect(days).toHaveLength(MAX_SEARCH_TERM_ROWS);
    expect(days[0]!.cost_micros).toBe(MAX_SEARCH_TERM_ROWS + 5);
    expect(days.some((day) => day.search_term === 'no day')).toBe(false);
  });
});

describe('parseKeywords', () => {
  it('stores ad-group keywords, their negatives and the campaign’s own negatives', () => {
    const keywords = parseKeywords(
      [
        {
          adGroupCriterion: {
            criterionId: '1',
            keyword: { text: 'running shoes', matchType: 'PHRASE' },
            status: 'ENABLED',
            negative: false,
            effectiveCpcBidMicros: '1000000',
          },
          adGroup: { id: '501' },
          campaign: { id: '11', biddingStrategyType: 'MANUAL_CPC' },
        },
        {
          adGroupCriterion: {
            criterionId: '2',
            keyword: { text: 'cheap', matchType: 'BROAD' },
            status: 'ENABLED',
            negative: true,
          },
          adGroup: { id: '501' },
          campaign: { id: '11', biddingStrategyType: 'MAXIMIZE_CLICKS' },
        },
      ],
      [
        {
          campaign: { id: '11' },
          campaignCriterion: { criterionId: '7', keyword: { text: 'free', matchType: 'PHRASE' } },
        },
      ],
      campaigns,
    );
    expect(keywords).toEqual([
      expect.objectContaining({
        criterion_id: '1',
        negative: false,
        manual_bidding: true,
        cpc_bid_micros: 1_000_000,
      }),
      expect.objectContaining({ criterion_id: '2', negative: true, ad_group_external_id: '501' }),
      expect.objectContaining({ criterion_id: '7', negative: true, ad_group_external_id: '' }),
    ]);
  });
});

describe('storedKeywordContext', () => {
  const keyword = (criterion: string, overrides: Partial<StoredKeyword> = {}): StoredKeyword => ({
    campaign_id: 'c-uuid',
    ad_group_external_id: '501',
    criterion_id: criterion,
    text: `keyword ${criterion}`,
    match_type: 'phrase',
    negative: false,
    status: 'enabled',
    cpc_bid_micros: null,
    manual_bidding: false,
    ...overrides,
  });
  const keywordDay = (date: string, clicks: number): KeywordDay => ({
    campaign_id: 'c-uuid',
    ad_group_external_id: '501',
    criterion_id: '1',
    date,
    impressions: clicks * 10,
    clicks,
    cost_micros: clicks * 1_000_000,
    conversions: 0,
    conversion_value_micros: 0,
  });
  const termDay = (term: string, date: string, cost: number): SearchTermDay => ({
    campaign_id: 'c-uuid',
    ad_group_external_id: '501',
    search_term: term,
    date,
    status: 'none',
    impressions: 5,
    clicks: 1,
    cost_micros: cost,
    conversions: 0,
    conversion_value_micros: 0,
  });

  const context = storedKeywordContext({
    adGroups: [{ campaign_id: 'c-uuid', external_id: '501', name: 'Shoes' }],
    keywords: [
      keyword('1'),
      keyword('2', { negative: true }),
      keyword('3', { negative: true, ad_group_external_id: '' }),
    ],
    keywordDays: [
      keywordDay('2026-10-31', 50),
      keywordDay('2026-11-02', 3),
      keywordDay('2026-11-27', 4),
    ],
    searchTermDays: [
      termDay('cheap shoes', '2026-10-29', 9_000_000),
      termDay('shoe repair', '2026-10-30', 2_000_000),
      termDay('shoe repair', '2026-11-27', 3_000_000),
      termDay('boots', '2026-11-27', 4_000_000),
    ],
    externalIds: new Map([['c-uuid', '11']]),
    now: NOW,
  });

  it('gives keywords this month’s figures only', () => {
    expect(context.keywords).toEqual([
      expect.objectContaining({
        id: '501~1',
        ad_group_name: 'Shoes',
        clicks: 7,
        cost_micros: 7_000_000,
      }),
    ]);
  });

  it('lists only the campaign’s own negatives, as the live read does', () => {
    expect(context.negatives).toEqual([
      { campaign_external_id: '11', text: 'keyword 3', match_type: 'phrase' },
    ]);
  });

  it('sums search terms over the last 30 days, costliest first', () => {
    expect(context.searchTerms.map((t) => [t.term, t.cost_micros])).toEqual([
      ['shoe repair', 5_000_000],
      ['boots', 4_000_000],
    ]);
  });

  it('is used only while the copy is within the policy’s 24 hours', () => {
    expect(isFresh('2026-11-28T09:00:00Z', NOW)).toBe(true);
    expect(isFresh('2026-11-27T09:00:00Z', NOW)).toBe(false);
    expect(isFresh(null, NOW)).toBe(false);
  });
});
