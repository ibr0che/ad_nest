import { describe, expect, it } from 'vitest';
import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
  inboundEventSchema,
  outboundEventListSchema,
  type AccountAudit,
  type ApprovalRequest,
  type InboundEventInput,
} from '@adnest/shared';
import type { ExternalEventFacts } from '../repositories/types';
import {
  MAX_FUTURE_MS,
  amountToMicros,
  hashCustomerRef,
  normalizeEvent,
  type NormalizeContext,
} from '../zapier/normalize';
import {
  OUTBOUND_LIMIT,
  alertEvents,
  appliedEvents,
  recommendationEvents,
  type RequestAttempt,
} from '../zapier/outbound';
import { summarizeEvents } from '../zapier/summary';
import {
  generateAccessToken,
  generateAuthorizationCode,
  generateRefreshToken,
  hashSecret,
  looksLikeAccessToken,
  looksLikeAuthorizationCode,
  looksLikeRefreshToken,
  pkceChallenge,
  sameSecret,
} from '../zapier/tokens';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const KEY_ID = '33333333-3333-4333-8333-333333333333';
const CAMPAIGN = '44444444-4444-4444-8444-444444444444';
const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const WEB = 'http://localhost:5173';

const context = (over: Partial<NormalizeContext> = {}): NormalizeContext => ({
  organizationId: ORG,
  oauthGrantId: KEY_ID,
  googleCampaigns: [{ id: CAMPAIGN, external_id: '9001' }],
  now: NOW,
  ...over,
});
const event = (over: Partial<InboundEventInput> = {}): InboundEventInput => ({
  type: 'sale',
  external_id: 'ch_1',
  source_app: 'Stripe',
  ...over,
});
const failure = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error as { status?: number; message: string };
  }
  throw new Error('expected a refusal');
};

describe('OAuth codes and tokens', () => {
  it('makes tokens that start as the contract says, are found by a SHA-256 hash and never repeat', () => {
    const access = generateAccessToken();
    const refresh = generateRefreshToken();
    const code = generateAuthorizationCode();
    expect(access.value.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)).toBe(true);
    expect(access.value).toHaveLength(OAUTH_ACCESS_TOKEN_PREFIX.length + 43);
    expect(refresh.value.startsWith(OAUTH_REFRESH_TOKEN_PREFIX)).toBe(true);
    expect(refresh.value).toHaveLength(OAUTH_REFRESH_TOKEN_PREFIX.length + 43);
    expect(code.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (const made of [access, refresh, code]) {
      expect(made.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(made.hash).toBe(hashSecret(made.value));
      expect(made.hash).not.toContain(made.value);
    }
    expect(generateAccessToken().value).not.toBe(access.value);
    expect(generateRefreshToken().value).not.toBe(refresh.value);
    expect(generateAuthorizationCode().value).not.toBe(code.value);
  });

  it('tells each kind apart by its shape, so nothing else is ever looked up', () => {
    const access = generateAccessToken().value;
    const refresh = generateRefreshToken().value;
    const code = generateAuthorizationCode().value;
    expect(looksLikeAccessToken(access)).toBe(true);
    expect(looksLikeRefreshToken(refresh)).toBe(true);
    expect(looksLikeAuthorizationCode(code)).toBe(true);
    expect(looksLikeAccessToken(refresh)).toBe(false);
    expect(looksLikeRefreshToken(access)).toBe(false);
    expect(looksLikeAuthorizationCode(access)).toBe(false);
    for (const value of [
      '',
      'adn_at_',
      'adn_at_short',
      `${access}x`,
      access.slice(0, -1),
      ` ${access}`,
      access.replace('adn_at_', 'ADN_AT_'),
      `${access.slice(0, -1)}!`,
      'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.signature',
    ]) {
      expect(looksLikeAccessToken(value), JSON.stringify(value)).toBe(false);
      expect(looksLikeRefreshToken(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('compares secrets of any length, and works out the PKCE challenge of RFC 7636', () => {
    expect(sameSecret('abc', 'abc')).toBe(true);
    expect(sameSecret('abc', 'abd')).toBe(false);
    expect(sameSecret('abc', 'abcd')).toBe(false);
    expect(sameSecret('', 'abc')).toBe(false);
    // The example of RFC 7636, appendix B.
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('amountToMicros', () => {
  it('turns decimal text into micros exactly', () => {
    const cases: Array<[string | number, number]> = [
      ['49.90', 49_900_000],
      ['49.9', 49_900_000],
      ['0', 0],
      ['0.000001', 1],
      ['0.10', 100_000],
      ['0.3', 300_000],
      ['1', 1_000_000],
      ['19.99', 19_990_000],
      ['1.005', 1_005_000],
      ['123456789.123456', 123_456_789_123_456],
      ['0001.50', 1_500_000],
      [' 7.25 ', 7_250_000],
      // Numbers are read from how JavaScript prints them, never multiplied.
      [49.9, 49_900_000],
      [19.99, 19_990_000],
      [1.005, 1_005_000],
      [0.07, 70_000],
      [0.1, 100_000],
      [0.3, 300_000],
      [0, 0],
      [8.2, 8_200_000],
      [1234567.89, 1_234_567_890_000],
    ];
    for (const [amount, micros] of cases) {
      expect(amountToMicros(amount), String(amount)).toBe(micros);
    }
    // What multiplying would have given for two of these.
    expect(1.005 * 1_000_000).not.toBe(1_005_000);
    expect(8.2 * 1_000_000).not.toBe(8_200_000);
  });

  it('refuses what is not a plain decimal with at most 6 places, as a 400', () => {
    for (const amount of [
      '-1',
      '+1',
      '1e3',
      '49,90',
      '49.',
      '.5',
      '',
      'abc',
      '1.0000001',
      '0x10',
      '1 000',
      '9999999999999',
      // 9,007,199,255 units is past what a JavaScript integer holds in micros.
      '9007199255',
      0.1 + 0.2,
      1e21,
      1e-7,
      -5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      const refused = failure(() => amountToMicros(amount));
      expect(refused.status, String(amount)).toBe(400);
      expect(refused.message).toMatch(/^amount: /);
    }
    // The largest amount that still fits.
    expect(amountToMicros('9007199254.740991')).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('normalizeEvent', () => {
  it('stores what was sent and nothing else', () => {
    const row = normalizeEvent(
      event({
        occurred_at: '2026-12-01T10:00:00+02:00',
        amount: '49.90',
        currency: 'USD',
        quantity: 2,
        sku: 'SKU-1',
        title: 'Annual plan',
        customer_ref: 'cus_123',
        attribution: { gclid: 'Cj0abc', utm_source: 'google', google_campaign_id: '9001' },
      }),
      context(),
    );
    expect(row).toEqual({
      organization_id: ORG,
      oauth_grant_id: KEY_ID,
      type: 'sale',
      source_app: 'Stripe',
      external_id: 'ch_1',
      occurred_at: '2026-12-01T08:00:00.000Z',
      amount_micros: 49_900_000,
      currency: 'USD',
      quantity: 2,
      sku: 'SKU-1',
      title: 'Annual plan',
      customer_hash: hashCustomerRef(ORG, 'cus_123'),
      attribution: 'campaign',
      campaign_id: CAMPAIGN,
      google_campaign_id: '9001',
      gclid: 'Cj0abc',
      utm_source: 'google',
      utm_medium: null,
      utm_campaign: null,
    });
    expect(JSON.stringify(row)).not.toContain('cus_123');
  });

  it('dates an event without a time at the moment it arrived', () => {
    const row = normalizeEvent(event(), context());
    expect(row.occurred_at).toBe('2026-12-03T12:00:00.000Z');
    expect(row).toMatchObject({
      amount_micros: null,
      currency: null,
      quantity: null,
      customer_hash: null,
      attribution: 'none',
      campaign_id: null,
      gclid: null,
    });
  });

  it('ties an event to a campaign only by one of the organization’s Google campaign ids', () => {
    const attributed = (attribution: InboundEventInput['attribution'], over = {}) => {
      const row = normalizeEvent(event({ attribution }), context(over));
      return [row.attribution, row.campaign_id];
    };
    expect(attributed({ google_campaign_id: '9001' })).toEqual(['campaign', CAMPAIGN]);
    // An id AdNest does not know falls back to whatever else was sent.
    expect(attributed({ google_campaign_id: '9002' })).toEqual(['none', null]);
    expect(attributed({ google_campaign_id: '9002', gclid: 'x' })).toEqual(['click_id', null]);
    expect(attributed({ google_campaign_id: '9002', utm_medium: 'cpc' })).toEqual(['utm', null]);
    // Part of an id is not the id.
    expect(attributed({ google_campaign_id: '900' })).toEqual(['none', null]);
    expect(attributed({ google_campaign_id: '90010' })).toEqual(['none', null]);
    // A click id says an ad was clicked, never which campaign; utm text is never matched.
    expect(attributed({ gclid: '9001' })).toEqual(['click_id', null]);
    expect(attributed({ utm_campaign: '9001' })).toEqual(['utm', null]);
    expect(attributed({ utm_campaign: 'Brand search', utm_source: 'google' })).toEqual([
      'utm',
      null,
    ]);
    expect(attributed({ gclid: 'x', utm_source: 'google' })).toEqual(['click_id', null]);
    expect(attributed({})).toEqual(['none', null]);
    expect(attributed(undefined)).toEqual(['none', null]);
    // No campaigns known (another organization's key): never a campaign.
    expect(attributed({ google_campaign_id: '9001' }, { googleCampaigns: [] })).toEqual([
      'none',
      null,
    ]);
  });

  it('hashes the customer reference differently for every organization', () => {
    const mine = hashCustomerRef(ORG, 'cus_123');
    expect(mine).toMatch(/^[0-9a-f]{64}$/);
    expect(mine).toBe(hashCustomerRef(ORG, 'cus_123'));
    expect(mine).not.toBe(hashCustomerRef(OTHER_ORG, 'cus_123'));
    expect(mine).not.toBe(hashCustomerRef(ORG, 'cus_124'));
  });

  it('refuses an amount without a currency and a date more than a day ahead', () => {
    expect(failure(() => normalizeEvent(event({ amount: '5' }), context()))).toMatchObject({
      status: 400,
      message: 'currency: required with amount',
    });
    const ahead = (ms: number) => new Date(NOW + ms).toISOString();
    expect(
      failure(() => normalizeEvent(event({ occurred_at: ahead(MAX_FUTURE_MS + 1000) }), context())),
    ).toMatchObject({ status: 400 });
    expect(
      normalizeEvent(event({ occurred_at: ahead(MAX_FUTURE_MS) }), context()).occurred_at,
    ).toBe(ahead(MAX_FUTURE_MS));
    // A currency alone is kept; it is no amount.
    expect(normalizeEvent(event({ currency: 'EUR' }), context())).toMatchObject({
      amount_micros: null,
      currency: 'EUR',
    });
  });
});

describe('the inbound event contract', () => {
  const valid = { type: 'lead', external_id: '1', source_app: 'HubSpot' };
  const accepts = (over: object) => inboundEventSchema.safeParse({ ...valid, ...over }).success;

  it('accepts the smallest event and drops fields it does not know', () => {
    const parsed = inboundEventSchema.parse({
      ...valid,
      organization_id: OTHER_ORG,
      campaign_id: CAMPAIGN,
      email: 'someone@example.com',
      attribution: { gclid: 'abc', campaign_id: CAMPAIGN },
    });
    expect(parsed).toEqual({ ...valid, attribution: { gclid: 'abc' } });
  });

  it('refuses what it cannot store', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ quantity: 0 })).toBe(true);
    expect(accepts({ amount: '0', currency: 'USD' })).toBe(true);
    for (const bad of [
      { type: 'refund' },
      { type: undefined },
      { external_id: undefined },
      { external_id: '' },
      { external_id: '   ' },
      { external_id: 'x'.repeat(201) },
      { source_app: undefined },
      { source_app: 'x'.repeat(81) },
      { amount: '-1' },
      { amount: -1 },
      { amount: '1.0000001' },
      { amount: '1e3' },
      { amount: Number.POSITIVE_INFINITY },
      { currency: 'usd' },
      { currency: 'US' },
      { quantity: -1 },
      { quantity: 1.5 },
      { occurred_at: '2026-12-01' },
      { occurred_at: '2026-12-01T10:00:00' },
      { occurred_at: 'yesterday' },
      { customer_ref: 'x'.repeat(201) },
      { attribution: { google_campaign_id: 'abc' } },
      { attribution: { google_campaign_id: '1 OR 1=1' } },
      { attribution: { gclid: 'x'.repeat(201) } },
      { attribution: 'google' },
    ]) {
      expect(accepts(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('summarizeEvents', () => {
  const fact = (over: Partial<ExternalEventFacts>): ExternalEventFacts => ({
    type: 'sale',
    currency: 'USD',
    amount_micros: 10_000_000,
    attribution: 'none',
    ...over,
  });

  it('counts by type and currency and never adds currencies together', () => {
    const summary = summarizeEvents(
      [
        fact({ attribution: 'campaign' }),
        fact({ amount_micros: 5_500_000, attribution: 'utm' }),
        fact({ currency: 'EUR', amount_micros: 7_000_000 }),
        // A sale with no amount is its own row, whatever currency came with it.
        fact({ currency: 'EUR', amount_micros: null, attribution: 'click_id' }),
        fact({ type: 'lead', currency: null, amount_micros: null }),
        fact({ type: 'lead', currency: null, amount_micros: null, attribution: 'campaign' }),
        fact({ type: 'inventory', currency: null, amount_micros: null }),
      ],
      30,
    );
    expect(summary).toEqual({
      days: 30,
      total: 7,
      rows: [
        {
          type: 'lead',
          currency: null,
          count: 2,
          amount_micros: null,
          attributed_to_campaign: 1,
          unattributed: 1,
        },
        {
          type: 'sale',
          currency: null,
          count: 1,
          amount_micros: null,
          attributed_to_campaign: 0,
          unattributed: 0,
        },
        {
          type: 'sale',
          currency: 'EUR',
          count: 1,
          amount_micros: 7_000_000,
          attributed_to_campaign: 0,
          unattributed: 1,
        },
        {
          type: 'sale',
          currency: 'USD',
          count: 2,
          amount_micros: 15_500_000,
          attributed_to_campaign: 1,
          unattributed: 0,
        },
        {
          type: 'inventory',
          currency: null,
          count: 1,
          amount_micros: null,
          attributed_to_campaign: 0,
          unattributed: 1,
        },
      ],
    });
    expect(summarizeEvents([], 30)).toEqual({ days: 30, total: 0, rows: [] });
  });

  it('keeps a zero amount as an amount', () => {
    const [row] = summarizeEvents([fact({ amount_micros: 0 })], 30).rows;
    expect(row).toMatchObject({ currency: 'USD', amount_micros: 0 });
  });
});

describe('what AdNest tells other tools', () => {
  const request = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
    id: '55555555-0000-4000-8000-000000000001',
    organization_id: ORG,
    campaign_id: CAMPAIGN,
    campaign_name: 'Running Shoes',
    kind: 'campaign.set_daily_budget',
    proposed: { daily_budget_micros: 55_000_000 },
    previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
    note: null,
    source: 'ai',
    reason: 'Because.',
    evidence: [],
    status: 'approved',
    requested_by: null,
    decided_by: null,
    decided_at: '2026-12-01T10:00:00.000Z',
    decision_note: null,
    created_at: '2026-12-01T09:00:00.000Z',
    ...over,
  });
  const attempt = (over: Partial<RequestAttempt> = {}): RequestAttempt => ({
    approval_request_id: request().id,
    status: 'succeeded',
    already_applied: false,
    verified: true,
    error: null,
    executed_by: null,
    started_at: '2026-12-01T10:00:01.000Z',
    finished_at: '2026-12-01T10:00:05.000Z',
    ...over,
  });

  it('reports an approved change only once an attempt to apply it succeeded', () => {
    const applied = (requests: ApprovalRequest[], attempts: RequestAttempt[]) =>
      appliedEvents('campaign_budget_changed', requests, attempts, WEB);

    expect(applied([request()], [])).toEqual([]);
    expect(applied([request()], [attempt({ status: 'executing', finished_at: null })])).toEqual([]);
    expect(applied([request()], [attempt({ status: 'failed', error: 'Google refused' })])).toEqual(
      [],
    );
    expect(applied([request()], [attempt({ status: 'abandoned' })])).toEqual([]);
    // Someone else's successful attempt says nothing about this request.
    expect(applied([request()], [attempt({ approval_request_id: 'another' })])).toEqual([]);
    for (const status of ['pending', 'rejected'] as const) {
      expect(applied([request({ status })], [attempt()])).toEqual([]);
    }
    // Another kind of change is another trigger.
    expect(
      applied(
        [request({ kind: 'campaign.set_status', proposed: { status: 'paused' } })],
        [attempt()],
      ),
    ).toEqual([]);

    const events = applied([request()], [attempt({ status: 'failed' }), attempt()]);
    expect(outboundEventListSchema.parse(events)).toEqual([
      {
        id: request().id,
        type: 'campaign_budget_changed',
        occurred_at: '2026-12-01T10:00:05.000Z',
        summary: expect.stringMatching(/^Applied in Google Ads: .*Running Shoes.*\.$/),
        campaign_id: CAMPAIGN,
        campaign_name: 'Running Shoes',
        previous_daily_budget_micros: 50_000_000,
        daily_budget_micros: 55_000_000,
        currency: 'USD',
        status: null,
        source: null,
        url: `${WEB}/app/approvals`,
      },
    ]);
  });

  it('reports a status change with the new status and no budget', () => {
    const [changed] = appliedEvents(
      'campaign_status_changed',
      [request({ kind: 'campaign.set_status', proposed: { status: 'paused' } })],
      [attempt()],
      WEB,
    );
    expect(changed).toMatchObject({
      type: 'campaign_status_changed',
      status: 'paused',
      previous_daily_budget_micros: null,
      daily_budget_micros: null,
      currency: null,
    });
  });

  it('lists only what the AI or the rules proposed and still waits, newest first, at most 50', () => {
    const waiting = (over: Partial<ApprovalRequest>) =>
      request({ status: 'pending', decided_at: null, ...over });
    const events = recommendationEvents(
      [
        waiting({ id: 'a', source: 'ai', created_at: '2026-12-01T09:00:00.000Z' }),
        waiting({ id: 'b', source: 'rule', created_at: '2026-12-02T09:00:00.000Z' }),
        waiting({ id: 'c', source: 'person', created_at: '2026-12-03T09:00:00.000Z' }),
        request({ id: 'd', source: 'ai', status: 'approved' }),
        request({ id: 'e', source: 'ai', status: 'rejected' }),
      ],
      WEB,
    );
    expect(events.map((e) => [e.id, e.source])).toEqual([
      ['b', 'rule'],
      ['a', 'ai'],
    ]);
    expect(events[0]).toMatchObject({
      type: 'recommendation_created',
      occurred_at: '2026-12-02T09:00:00.000Z',
      previous_daily_budget_micros: 50_000_000,
      daily_budget_micros: 55_000_000,
      currency: 'USD',
    });

    const many = Array.from({ length: 70 }, (_, index) =>
      waiting({ id: `r${String(index).padStart(2, '0')}`, created_at: '2026-12-01T09:00:00.000Z' }),
    );
    const capped = recommendationEvents(many, WEB);
    expect(capped).toHaveLength(OUTBOUND_LIMIT);
    // The same moment: ordered by id, so two calls always agree.
    expect(capped.map((e) => e.id)).toEqual(
      recommendationEvents([...many].reverse(), WEB).map((e) => e.id),
    );
  });

  it('turns high and medium audit findings into alerts that fire once a day', () => {
    const finding = (over: object) =>
      ({
        kind: 'spend_without_conversions',
        severity: 'high',
        title: 'Running Shoes spent $40 without a conversion',
        campaign_id: CAMPAIGN,
        ...over,
      }) as AccountAudit['findings'][number];
    const audit = {
      findings: [
        finding({}),
        // The same finding listed twice is one alert.
        finding({}),
        finding({ kind: 'tracking_not_set_up', severity: 'medium', campaign_id: null }),
        finding({ kind: 'nothing_running', severity: 'low', campaign_id: null }),
      ],
    } as AccountAudit;
    const names = new Map([[CAMPAIGN, 'Running Shoes']]);

    const today = alertEvents(audit, names, NOW, WEB);
    expect(outboundEventListSchema.parse(today)).toEqual(today);
    expect(today.map((e) => [e.id, e.source, e.campaign_name])).toEqual([
      [`spend_without_conversions:${CAMPAIGN}:2026-12-03`, 'high', 'Running Shoes'],
      ['tracking_not_set_up:account:2026-12-03', 'medium', null],
    ]);
    // Later the same day: the same ids. The next day: new ones.
    expect(alertEvents(audit, names, NOW + 60 * 60 * 1000, WEB)).toEqual(today);
    const tomorrow = alertEvents(audit, names, NOW + 24 * 60 * 60 * 1000, WEB);
    expect(tomorrow.map((e) => e.id)).not.toEqual(today.map((e) => e.id));
    // A campaign whose name is not known (not this organization's) gets no name.
    expect(alertEvents(audit, new Map(), NOW, WEB)[0]!.campaign_name).toBeNull();
  });
});
