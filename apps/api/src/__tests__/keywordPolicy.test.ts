import { describe, expect, it } from 'vitest';
import type { ApprovalRequest, Campaign } from '@adnest/shared';
import {
  keywordTextProblem,
  negativeBlocks,
  type AdKeyword,
  type KeywordContext,
} from '../ai/keywords';
import { SUGGESTION_LIMITS, reviewProposals } from '../ai/suggestionPolicy';
import type { ModelProposal } from '../ai/suggestionPrompt';

const ORG = '11111111-1111-4111-8111-111111111111';

const campaign = (index: number, overrides: Partial<Campaign> = {}): Campaign => ({
  id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`,
  organization_id: ORG,
  source: 'google_ads',
  external_id: `90${index}`,
  name: `Campaign ${index}`,
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: '2026-06-01T00:00:00.000Z',
  created_at: '2026-06-01T00:00:00.000Z',
  ...overrides,
});

const shoes = campaign(1);
const sample = campaign(2, { source: 'sample', external_id: 'sample-1' });

const keyword = (criterion: string, overrides: Partial<AdKeyword> = {}): AdKeyword => ({
  id: `501~${criterion}`,
  campaign_external_id: shoes.external_id,
  ad_group_id: '501',
  ad_group_name: 'Running shoes',
  criterion_id: criterion,
  text: 'running shoes',
  match_type: 'phrase',
  status: 'enabled',
  cpc_bid_micros: 1_000_000,
  manual_bidding: true,
  impressions: 4000,
  clicks: 200,
  cost_micros: 180_000_000,
  conversions: 0,
  ...overrides,
});

const data = (overrides: Partial<KeywordContext> = {}): KeywordContext => ({
  keywords: [
    keyword('1'),
    keyword('2', { text: 'trail shoes', status: 'paused' }),
    keyword('3', { text: 'red sneakers', manual_bidding: false }),
  ],
  adGroups: [
    { id: '501', name: 'Running shoes', campaign_external_id: shoes.external_id },
    { id: '777', name: 'Someone else’s', campaign_external_id: '999999' },
  ],
  negatives: [{ campaign_external_id: shoes.external_id, text: 'free', match_type: 'phrase' }],
  searchTerms: [
    {
      campaign_external_id: shoes.external_id,
      term: 'shoe repair near me',
      clicks: 40,
      cost_micros: 52_000_000,
      conversions: 0,
    },
  ],
  ...overrides,
});

const proposal = (overrides: Partial<ModelProposal>): ModelProposal => ({
  campaign_id: shoes.id,
  action: 'pause_keyword',
  daily_budget: null,
  reason: 'It spent $180.00 this month with no conversions.',
  ...overrides,
});

const review = (
  proposals: ModelProposal[],
  context: { keywords?: KeywordContext | null; pending?: ApprovalRequest[] } = {},
) =>
  reviewProposals(proposals, {
    campaigns: [shoes, sample],
    budget: null,
    pending: context.pending ?? [],
    keywords: context.keywords === undefined ? data() : context.keywords,
  });

const why = (result: ReturnType<typeof review>) => result.skipped.map((skip) => skip.why);

describe('keyword changes: pause and resume', () => {
  it('accepts pausing a running keyword, with the keyword and figures from Google', () => {
    const { accepted, skipped } = review([proposal({ keyword_id: '501~1' })]);

    expect(skipped).toEqual([]);
    expect(accepted).toEqual([
      expect.objectContaining({
        campaign: shoes,
        kind: 'keyword.set_status',
        proposed: {
          status: 'paused',
          keyword: {
            ad_group_id: '501',
            ad_group_name: 'Running shoes',
            criterion_id: '1',
            text: 'running shoes',
            match_type: 'phrase',
          },
        },
        previousKeyword: { keyword_status: 'enabled', cpc_bid_micros: 1_000_000 },
        evidence: [
          { label: 'Keyword', value: 'running shoes (phrase match)' },
          { label: 'Ad group', value: 'Running shoes' },
          { label: 'Spend this month', value: '$180.00' },
          { label: 'Clicks', value: '200' },
          { label: 'Conversions', value: '0' },
        ],
      }),
    ]);
  });

  it('takes the campaign from the keyword, whatever campaign the model names', () => {
    const { accepted } = review([proposal({ campaign_id: sample.id, keyword_id: '501~1' })]);
    expect(accepted[0]?.campaign).toBe(shoes);
  });

  it.each([
    ['pause_keyword', '501~2', 'the keyword is not running, so it cannot be paused'],
    ['resume_keyword', '501~1', 'the keyword is not paused, so it cannot be resumed'],
    ['pause_keyword', '501~999', 'it names a keyword this organization does not have'],
    ['pause_keyword', null, 'it names a keyword this organization does not have'],
  ] as const)('refuses %s on %s', (action, keywordId, reason) => {
    const result = review([proposal({ action, keyword_id: keywordId })]);
    expect(result.accepted).toEqual([]);
    expect(why(result)).toEqual([reason]);
  });

  it('refuses every keyword change when the keywords could not be read', () => {
    const result = review([proposal({ keyword_id: '501~1' })], { keywords: null });
    expect(result.accepted).toEqual([]);
    expect(why(result)).toEqual(['the keywords could not be read from Google Ads']);
  });

  it('refuses a keyword in an account this organization has no campaign for', () => {
    const stranger = keyword('9', {
      id: '777~9',
      ad_group_id: '777',
      campaign_external_id: '999999',
    });
    const result = review([proposal({ keyword_id: '777~9' })], {
      keywords: data({ keywords: [stranger] }),
    });
    expect(why(result)).toEqual(['it names a keyword this organization does not have']);
  });
});

describe('keyword changes: bids', () => {
  const bid = (cpc: number | null, keywordId = '501~1') =>
    review([proposal({ action: 'set_keyword_bid', keyword_id: keywordId, cpc_bid: cpc })]);

  it('accepts a bid within 20% on a campaign that bids by hand', () => {
    const { accepted } = bid(0.85);

    expect(accepted[0]).toMatchObject({
      kind: 'keyword.set_bid',
      proposed: { cpc_bid_micros: 850_000, keyword: { criterion_id: '1' } },
      previousKeyword: { keyword_status: 'enabled', cpc_bid_micros: 1_000_000 },
    });
    expect(accepted[0]?.evidence).toContainEqual({
      label: 'Bid',
      value: '$1.00 → $0.85 (-15%)',
    });
  });

  it.each([
    [1.2, null],
    [0.8, null],
    [1.21, 'the change is larger than 20% of the current bid'],
    [0.79, 'the change is larger than 20% of the current bid'],
    [1, 'the keyword already has that bid'],
    [0, 'the new bid was not a valid amount'],
    [null, 'the new bid was not a valid amount'],
    [Number.NaN, 'the new bid was not a valid amount'],
  ])('a new bid of %s is %s', (cpc, reason) => {
    expect(why(bid(cpc))).toEqual(reason ? [reason] : []);
  });

  it('refuses a bid where the campaign bids automatically', () => {
    expect(why(bid(0.9, '501~3'))).toEqual([
      'the campaign uses automatic bidding, so a keyword bid would have no effect',
    ]);
  });

  it('refuses a bid on a keyword that has none', () => {
    const result = review(
      [proposal({ action: 'set_keyword_bid', keyword_id: '501~1', cpc_bid: 0.9 })],
      { keywords: data({ keywords: [keyword('1', { cpc_bid_micros: null })] }) },
    );
    expect(why(result)).toEqual(['the keyword has no bid to adjust']);
  });
});

describe('keyword changes: adding a keyword', () => {
  const add = (overrides: Partial<ModelProposal>, keywords?: KeywordContext) =>
    review(
      [
        proposal({
          action: 'add_keyword',
          ad_group_id: '501',
          keyword_text: 'Waterproof  Running Shoes',
          match_type: 'phrase',
          ...overrides,
        }),
      ],
      { keywords },
    );

  it('accepts a phrase keyword for one of the organization’s ad groups, tidied up', () => {
    const { accepted, skipped } = add({});

    expect(skipped).toEqual([]);
    expect(accepted[0]).toMatchObject({
      campaign: shoes,
      kind: 'keyword.add',
      proposed: {
        keyword: {
          ad_group_id: '501',
          ad_group_name: 'Running shoes',
          criterion_id: null,
          text: 'waterproof running shoes',
          match_type: 'phrase',
        },
      },
    });
    expect(accepted[0]?.previousKeyword).toBeUndefined();
  });

  it.each([
    [{ match_type: 'broad' }, 'only exact and phrase match keywords can be added'],
    [{ match_type: null }, 'only exact and phrase match keywords can be added'],
    [{ match_type: 'PHRASE' }, 'only exact and phrase match keywords can be added'],
    [{ ad_group_id: '777' }, 'it names an ad group this organization does not have'],
    [{ ad_group_id: '123456' }, 'it names an ad group this organization does not have'],
    [{ ad_group_id: null }, 'it names an ad group this organization does not have'],
    [{ keyword_text: 'running shoes' }, 'the ad group already has that keyword'],
    [{ keyword_text: '  ' }, 'the keyword was empty'],
    [{ keyword_text: null }, 'the keyword was empty'],
    [{ keyword_text: 'shoes!!! buy now' }, 'the keyword contains characters that are not allowed'],
    [{ keyword_text: 'a'.repeat(81) }, 'the keyword is longer than 80 characters'],
    [
      { keyword_text: 'one two three four five six seven eight nine ten eleven' },
      'the keyword has more than 10 words',
    ],
    [
      { keyword_text: 'free running shoes' },
      'the campaign’s negative keyword "free" would block it',
    ],
  ] as const)('refuses %j', (overrides, reason) => {
    const result = add(overrides as Partial<ModelProposal>);
    expect(result.accepted).toEqual([]);
    expect(why(result)).toEqual([reason.replace('’', "'")]);
  });

  it('takes the same words again when the match type differs', () => {
    expect(add({ keyword_text: 'running shoes', match_type: 'exact' }).accepted).toHaveLength(1);
  });

  it(`takes at most ${SUGGESTION_LIMITS.maxNewKeywords} new keywords at a time`, () => {
    const many = Array.from({ length: SUGGESTION_LIMITS.maxNewKeywords + 2 }, (_, index) =>
      proposal({
        action: 'add_keyword',
        ad_group_id: '501',
        keyword_text: `new keyword ${index}`,
        match_type: 'exact',
      }),
    );
    const result = review(many);

    expect(result.accepted).toHaveLength(SUGGESTION_LIMITS.maxNewKeywords);
    expect(new Set(why(result))).toEqual(new Set(['only 5 new keywords are taken at a time']));
  });
});

describe('keyword changes: negative keywords', () => {
  const negative = (overrides: Partial<ModelProposal>) =>
    review([
      proposal({
        action: 'add_negative_keyword',
        keyword_text: 'shoe repair near me',
        match_type: 'phrase',
        ...overrides,
      }),
    ]);

  it('accepts one for the named campaign, with what that search cost', () => {
    const { accepted, skipped } = negative({});

    expect(skipped).toEqual([]);
    expect(accepted[0]).toMatchObject({
      campaign: shoes,
      kind: 'keyword.add_negative',
      proposed: {
        keyword: {
          ad_group_id: null,
          ad_group_name: null,
          criterion_id: null,
          text: 'shoe repair near me',
          match_type: 'phrase',
        },
      },
    });
    expect(accepted[0]?.evidence).toEqual([
      { label: 'Keyword', value: 'shoe repair near me (phrase match)' },
      { label: 'Searches cost (30 days)', value: '$52.00' },
      { label: 'Clicks (30 days)', value: '40' },
      { label: 'Conversions (30 days)', value: '0' },
    ]);
  });

  it.each([
    [{ keyword_text: 'shoes' }, 'it would block your own keyword "running shoes"'],
    [
      { keyword_text: 'Running Shoes', match_type: 'exact' },
      'it would block your own keyword "running shoes"',
    ],
    [{ keyword_text: 'free' }, 'the campaign already has that negative keyword'],
    [{ match_type: 'broad' }, 'only exact and phrase match keywords can be added'],
    [{ campaign_id: sample.id }, 'it names a campaign that is not synced from Google Ads'],
    [{ campaign_id: 'not-a-campaign' }, 'it names a campaign that is not synced from Google Ads'],
  ] as const)('refuses %j', (overrides, reason) => {
    const result = negative(overrides as Partial<ModelProposal>);
    expect(result.accepted).toEqual([]);
    expect(why(result)).toEqual([reason]);
  });

  it('does not treat part of a word as the word', () => {
    // "shoe" is not in "running shoes" as a whole word, so it blocks nothing of ours.
    expect(negative({ keyword_text: 'shoe' }).accepted).toHaveLength(1);
  });
});

describe('keyword changes beside everything else', () => {
  const pendingPause: ApprovalRequest = {
    id: '55555555-5555-4555-8555-555555555555',
    organization_id: ORG,
    campaign_id: shoes.id,
    campaign_name: shoes.name,
    kind: 'keyword.set_status',
    proposed: {
      status: 'paused',
      keyword: {
        ad_group_id: '501',
        ad_group_name: 'Running shoes',
        criterion_id: '1',
        text: 'running shoes',
        match_type: 'phrase',
      },
    },
    previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
    note: null,
    source: 'ai',
    reason: 'x',
    evidence: [],
    status: 'pending',
    requested_by: null,
    decided_by: null,
    decided_at: null,
    decision_note: null,
    created_at: '2026-06-03T00:00:00.000Z',
  };

  it('does not queue the same keyword change twice, in one answer or across answers', () => {
    const twice = review([proposal({ keyword_id: '501~1' }), proposal({ keyword_id: '501~1' })]);
    expect(twice.accepted).toHaveLength(1);
    expect(why(twice)).toEqual(['this keyword change is already waiting for a decision']);

    const again = review([proposal({ keyword_id: '501~1' })], { pending: [pendingPause] });
    expect(again.accepted).toEqual([]);
  });

  it('lets a bid change and a campaign change wait beside a keyword’s pause', () => {
    const result = review(
      [
        proposal({ action: 'set_keyword_bid', keyword_id: '501~1', cpc_bid: 0.9 }),
        proposal({ action: 'set_daily_budget', daily_budget: 55, keyword_id: null }),
      ],
      { pending: [pendingPause] },
    );

    expect(result.skipped).toEqual([]);
    expect(result.accepted.map((item) => item.kind)).toEqual([
      'keyword.set_bid',
      'campaign.set_daily_budget',
    ]);
  });

  it('does not read a waiting keyword pause as the campaign being paused', () => {
    // A resumed campaign counts against the daily cap; a paused keyword must not.
    const result = reviewProposals([proposal({ action: 'set_daily_budget', daily_budget: 55 })], {
      campaigns: [shoes],
      budget: {
        organization_id: ORG,
        currency: 'USD',
        monthly_budget_micros: null,
        daily_cap_micros: 55_000_000,
        alert_thresholds: [],
        updated_by: null,
        updated_at: '2026-06-01T00:00:00.000Z',
      },
      pending: [pendingPause],
      keywords: data(),
    });
    expect(result.accepted).toHaveLength(1);
  });

  it('counts keyword changes towards the overall limit', () => {
    const keywords = data({
      keywords: Array.from({ length: 12 }, (_, index) => keyword(String(index + 1))),
    });
    const result = review(
      keywords.keywords.map((item) => proposal({ keyword_id: item.id })),
      { keywords },
    );
    expect(result.accepted).toHaveLength(SUGGESTION_LIMITS.maxProposals);
  });
});

describe('keyword text helpers', () => {
  it('accepts ordinary keywords and common marks', () => {
    for (const text of ['running shoes', "men's size 10", 'c++ books', 'at&t', '24/7 gym']) {
      expect(keywordTextProblem(text)).toBeNull();
    }
  });

  it('knows what a negative keyword would block', () => {
    expect(negativeBlocks({ text: 'shoes', match_type: 'phrase' }, 'Running Shoes')).toBe(true);
    expect(negativeBlocks({ text: 'running shoes', match_type: 'exact' }, 'running shoes')).toBe(
      true,
    );
    expect(negativeBlocks({ text: 'shoes', match_type: 'exact' }, 'running shoes')).toBe(false);
    expect(negativeBlocks({ text: 'shoe', match_type: 'phrase' }, 'running shoes')).toBe(false);
  });
});
