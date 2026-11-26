import { describe, expect, it } from 'vitest';
import type { ApprovalRequest } from '@adnest/shared';
import { describeRequest, outcomeText } from '../ai/outcome';

const request = (overrides: Partial<ApprovalRequest>): ApprovalRequest => ({
  id: '55555555-5555-4555-8555-555555555555',
  organization_id: '11111111-1111-4111-8111-111111111111',
  campaign_id: '22222222-2222-4222-8222-222222222222',
  campaign_name: 'Shoes – Search',
  kind: 'campaign.set_daily_budget',
  proposed: { daily_budget_micros: 55_000_000 },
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
  ...overrides,
});

const keyword = {
  ad_group_id: '501',
  ad_group_name: 'Running shoes',
  criterion_id: '1',
  text: 'running shoes',
  match_type: 'phrase' as const,
};

describe('describeRequest', () => {
  it.each([
    [request({}), 'Change the daily budget of Shoes – Search from $50.00 to $55.00'],
    [
      request({
        previous: { daily_budget_micros: null, status: 'enabled', currency: 'USD' },
      }),
      'Set a daily budget of $55.00 for Shoes – Search',
    ],
    [
      request({ kind: 'campaign.set_status', proposed: { status: 'paused' } }),
      'Pause the campaign Shoes – Search',
    ],
    [
      request({ kind: 'campaign.set_status', proposed: { status: 'enabled' } }),
      'Resume the campaign Shoes – Search',
    ],
    [
      request({ kind: 'keyword.set_status', proposed: { status: 'paused', keyword } }),
      'Pause keyword “running shoes”',
    ],
    [
      request({ kind: 'keyword.set_status', proposed: { status: 'enabled', keyword } }),
      'Resume keyword “running shoes”',
    ],
    [
      request({
        kind: 'keyword.set_bid',
        proposed: { cpc_bid_micros: 850_000, keyword },
        previous: {
          daily_budget_micros: 50_000_000,
          status: 'enabled',
          currency: 'USD',
          cpc_bid_micros: 1_000_000,
        },
      }),
      'Change the bid on keyword “running shoes” from $1.00 to $0.85',
    ],
    [
      request({ kind: 'keyword.add', proposed: { keyword: { ...keyword, criterion_id: null } } }),
      'Add keyword “running shoes” (phrase match) to ad group Running shoes',
    ],
    [
      request({
        kind: 'keyword.add_negative',
        proposed: {
          keyword: { ...keyword, ad_group_id: null, ad_group_name: null, criterion_id: null },
        },
      }),
      'Add negative keyword “running shoes” (phrase match) to Shoes – Search',
    ],
  ])('says what a queued request will do: %#', (queued, words) => {
    expect(describeRequest(queued)).toBe(words);
  });
});

describe('outcomeText', () => {
  it('never says a change has been made', () => {
    const text = outcomeText(
      [
        request({}),
        request({ kind: 'keyword.set_status', proposed: { status: 'paused', keyword } }),
      ],
      0,
    );

    expect(text).toBe(
      'Nothing has changed yet. Waiting for your approval:\n' +
        '- Change the daily budget of Shoes – Search from $50.00 to $55.00\n' +
        '- Pause keyword “running shoes”',
    );
  });

  it('mentions refusals without repeating them', () => {
    expect(outcomeText([request({})], 1)).toMatch(/\nOne other change was refused\.$/);
    expect(outcomeText([request({})], 3)).toMatch(/\n3 other changes were refused\.$/);
  });

  it('says plainly when everything asked for was refused', () => {
    expect(outcomeText([], 1)).toBe(
      'Nothing was changed, and nothing was added for your approval: the change you asked for was refused.',
    );
    expect(outcomeText([], 2)).toMatch(/the changes you asked for were refused\.$/);
  });
});
