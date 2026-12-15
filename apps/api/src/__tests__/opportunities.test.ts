import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { ApprovalRequest, AttentionItem, Campaign } from '@adnest/shared';
import type { AuditInput } from '../metrics/accountAudit';
import { findOpportunities } from '../metrics/opportunities';
import type {
  DailyMetrics,
  SearchTermDay,
  StoredCampaignState,
  StoredConversionAction,
} from '../repositories/types';
import { emptyProfile } from '../services/businessProfileService';
import { ADMIN, CUSTOMER_A, ORG_A, createTestContext } from './helpers';

const TODAY = '2026-11-28';
const NOW = Date.parse('2026-11-28T10:00:00Z');
const dateAgo = (i: number) => new Date(NOW - (i + 1) * 86_400_000).toISOString().slice(0, 10);

const campaign = (id: string): Campaign => ({
  id,
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: id,
  name: `Campaign ${id}`,
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: '2026-11-28T08:00:00.000Z',
  created_at: '2026-11-01T00:00:00.000Z',
});
/** 30 days of 10 clicks, $10 and one conversion a day. */
const daily = (id: string): DailyMetrics[] =>
  Array.from({ length: 30 }, (_, i) => ({
    campaign_id: id,
    date: dateAgo(i),
    impressions: 200,
    clicks: 10,
    cost_micros: 10_000_000,
    conversions: 1,
    conversion_value_micros: 0,
  }));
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
const limited: StoredCampaignState = {
  campaign_id: 'a',
  channel_type: 'SEARCH',
  bidding_strategy_type: null,
  primary_status: 'LIMITED',
  primary_status_reasons: ['BUDGET_CONSTRAINED'],
  optimization_score: null,
  search_impression_share: null,
  search_budget_lost_impression_share: null,
  search_rank_lost_impression_share: null,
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
  campaigns: [campaign('a')],
  daily: daily('a'),
  keywords: [],
  keywordDays: [],
  searchTermDays: [],
  campaignStates: [],
  conversionActions: [action],
  conversionActionsSyncedAt: '2026-11-28T08:00:00.000Z',
  recommendations: [],
  business: null,
  profile: null,
  now: NOW,
  ...overrides,
});
const find = (
  overrides: Partial<AuditInput> = {},
  attention: AttentionItem[] = [],
  pending: ApprovalRequest[] = [],
) => findOpportunities({ audit: audit(overrides), attention, pending });

describe('the Opportunity Engine', () => {
  it('finds nothing without Google Ads', () => {
    const result = find({ campaigns: [], daily: [] });
    expect(result).toMatchObject({ has_google_ads: false, opportunities: [] });
  });

  it('puts broken tracking first and says it needs no approval', () => {
    const result = find({ conversionActions: [] });
    const first = result.opportunities[0]!;
    expect(first).toMatchObject({
      type: 'tracking_problem',
      urgency: 'now',
      impact_level: 'high',
      requires_approval: false,
      source: 'audit',
    });
    expect(first.business_impact).toContain('$300.00');
  });

  it('merges Google’s budget advice into a scaling opportunity and attaches the waiting change', () => {
    const waiting = {
      id: 'p1',
      campaign_id: 'a',
      kind: 'campaign.set_daily_budget',
    } as ApprovalRequest;
    const other = { id: 'p2', campaign_id: 'a', kind: 'keyword.add' } as ApprovalRequest;
    const result = find(
      {
        campaignStates: [limited],
        recommendations: [
          {
            resource_name: 'r1',
            type: 'CAMPAIGN_BUDGET',
            campaign_id: 'a',
            current_budget_micros: null,
            recommended_budget_micros: null,
          },
        ],
        searchTermDays: [term('free shoes', 4, 0)],
      },
      [],
      [waiting, other],
    );
    const types = result.opportunities.map((o) => o.type);
    expect(types).toContain('search_term_waste');
    expect(types).not.toContain('budget_constraint');
    const scaling = result.opportunities.find((o) => o.type === 'scaling_opportunity')!;
    expect(scaling.requires_approval).toBe(true);
    expect(scaling.evidence).toContainEqual({
      label: 'Google also recommends',
      value: 'a larger budget',
    });
    expect(scaling.proposals.map((p) => p.id)).toEqual(['p1']);
  });

  it('maps Attention items it knows, skips the rest, and finds converting competitor searches', () => {
    const result = find(
      {
        profile: { ...emptyProfile(ORG_A.id), competitors: ['Acme'] },
        searchTermDays: [term('acme shoes', 5, 2), term('ACME boots', 3, 1)],
      },
      [
        {
          kind: 'fresh_creative',
          severity: 'warning',
          title: 'Campaign a: people click its ads less often',
          detail: 'Clicks fell.',
          review: 'ideas',
          campaign_id: 'a',
        },
        {
          kind: 'approvals_waiting',
          severity: 'warning',
          title: '2 changes',
          detail: null,
          review: 'approvals',
        },
      ],
    );
    expect(result.opportunities.map((o) => o.source).sort()).toEqual(['attention', 'search_terms']);
    const competitor = result.opportunities.find((o) => o.type === 'competitor_opportunity')!;
    expect(competitor).toMatchObject({ confidence: 'low', amount_micros: 16_000_000 });
    expect(competitor.title).toBe('Searches for "Acme" brought 3 sales or leads');
  });

  it('trusts every judgement but tracking less when the figures are old', () => {
    const result = find({ campaignStates: [limited], now: NOW + 3 * 86_400_000 });
    expect(result.data_note).toContain('more than a day old');
    expect(result.opportunities.find((o) => o.type === 'scaling_opportunity')!.confidence).toBe(
      'medium',
    );
  });
});

describe('GET /org/opportunities', () => {
  it('answers for the caller’s organization and refuses admins', async () => {
    const ctx = await createTestContext();
    const as = async (id: string) => ({ Authorization: await ctx.bearer(id) });
    const none = await request(ctx.app)
      .get('/api/v1/org/opportunities')
      .set(await as(CUSTOMER_A.id));
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ has_google_ads: false, opportunities: [] });

    const refused = await request(ctx.app)
      .get('/api/v1/org/opportunities')
      .set(await as(ADMIN.id));
    expect(refused.status).toBe(403);
  });
});
