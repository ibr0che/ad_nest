import { beforeEach, describe, expect, it } from 'vitest';
import type { ApprovalRequest, Campaign } from '@adnest/shared';
import { proposalRisk } from '../ai/proposalReview';
import { reviewProposals } from '../ai/suggestionPolicy';
import type { ModelProposal } from '../ai/suggestionPrompt';
import { autopilotDecision, DEFAULT_SETTINGS } from '../autopilot/policy';
import { createAutopilotService } from '../autopilot/service';
import { checkApproval, checkProposal } from '../policy/changePolicy';
import type { DailyMetrics } from '../repositories/types';
import { judgeWaste, WASTE_RULE, type WasteVerdict } from '../rules/wastefulCampaigns';
import { createApprovalService, type PushOutcome } from '../services/approvalService';
import { removalStandings } from '../services/campaignRemoval';
import { CUSTOMER_A, MEMBER_A, ORG_A, createTestContext } from './helpers';

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const day = (ago: number) => new Date(NOW - ago * DAY).toISOString().slice(0, 10);

const campaign = (over: Partial<Campaign> = {}): Campaign => ({
  id: '11111111-0000-4000-8000-000000000001',
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: '77',
  name: 'Old Promo',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 20_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: new Date(NOW - 60_000).toISOString(),
  created_at: '2026-01-01T00:00:00.000Z',
  ...over,
});

const row = (ago: number, over: Partial<DailyMetrics> = {}): DailyMetrics => ({
  campaign_id: campaign().id,
  date: day(ago),
  impressions: 1000,
  clicks: 0,
  cost_micros: 0,
  conversions: 0,
  conversion_value_micros: 0,
  ...over,
});

/** Ran before the window, then 150 paid clicks and nothing to show for them. */
const wastedRows = [
  row(40, { clicks: 10, cost_micros: 4_000_000 }),
  row(10, { clicks: 80, cost_micros: 30_000_000 }),
  row(3, { clicks: 70, cost_micros: 25_000_000 }),
];
const judge = (c: Campaign, rows: DailyMetrics[], tracking: 'recording' | null = 'recording') =>
  judgeWaste(c, { rows, tracking, now: NOW });

describe('judgeWaste', () => {
  it('calls a running campaign wasteful only when every part of the rule holds', () => {
    expect(judge(campaign(), wastedRows)).toEqual({
      wasteful: true,
      figures: { days: WASTE_RULE.days, clicks: 150, cost_micros: 55_000_000, conversions: 0 },
    });
  });

  it.each([
    ['a paused campaign', campaign({ status: 'paused' }), wastedRows, /not running/],
    ['a sample campaign', campaign({ source: 'sample' }), wastedRows, /not a Google Ads campaign/],
    [
      'figures over a day old',
      campaign({ synced_at: new Date(NOW - 2 * DAY).toISOString() }),
      wastedRows,
      /more than 24 hours old/,
    ],
    ['a campaign newer than the window', campaign(), wastedRows.slice(1), /not been running/],
    [
      'any conversion',
      campaign(),
      [...wastedRows, row(5, { clicks: 5, cost_micros: 1_000_000, conversions: 0.5 })],
      /brought conversions/,
    ],
    [
      'too few clicks',
      campaign(),
      [wastedRows[0]!, row(3, { clicks: 99, cost_micros: 25_000_000 })],
      /99 clicks/,
    ],
    ['no spend', campaign(), [wastedRows[0]!, row(3, { clicks: 150 })], /spent nothing/],
  ])('refuses %s', (_name, c, rows, why) => {
    const verdict = judge(c, rows);
    expect(verdict.wasteful).toBe(false);
    expect((verdict as { why: string }).why).toMatch(why);
  });

  it('refuses when conversion tracking is not recording, whatever the figures', () => {
    expect(judge(campaign(), wastedRows, null)).toMatchObject({ wasteful: false });
  });

  it('does not count today, which is still running', () => {
    const rows = [wastedRows[0]!, row(0, { clicks: 500, cost_micros: 90_000_000 })];
    expect(judge(campaign(), rows)).toMatchObject({ wasteful: false });
  });
});

const wasteful: WasteVerdict = {
  wasteful: true,
  figures: { days: 30, clicks: 150, cost_micros: 55_000_000, conversions: 0 },
};
const request = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: '22222222-0000-4000-8000-000000000001',
  organization_id: ORG_A.id,
  campaign_id: campaign().id,
  campaign_name: 'Old Promo',
  kind: 'campaign.remove',
  proposed: { remove: true },
  previous: { daily_budget_micros: 20_000_000, status: 'enabled', currency: 'USD' },
  note: null,
  source: 'rule',
  reason: 'It spent money and brought nothing.',
  evidence: null,
  status: 'pending',
  requested_by: null,
  decided_by: null,
  decided_at: null,
  decision_note: null,
  created_at: new Date(NOW).toISOString(),
  ...over,
});

describe('the change policy for a deletion', () => {
  const change = { kind: 'campaign.remove' } as const;

  it('lets a person propose deleting any campaign, but only one change at a time', () => {
    expect(checkProposal(campaign(), change, { pending: [], source: 'person' })).toBeNull();
    expect(checkProposal(campaign(), change, { pending: [request()], source: 'person' })).toMatch(
      /already has a change waiting/,
    );
    expect(
      checkProposal(campaign({ status: 'removed' }), change, { pending: [], source: 'person' }),
    ).toMatch(/has been removed/);
  });

  it('lets the AI and the rule pick only a campaign code judged wasteful', () => {
    for (const source of ['ai', 'rule'] as const) {
      expect(checkProposal(campaign(), change, { pending: [], source })).toMatch(/could not judge/);
      expect(
        checkProposal(campaign(), change, {
          pending: [],
          source,
          removal: { problem: 'it brought conversions' },
        }),
      ).toBe('it brought conversions');
      expect(
        checkProposal(campaign(), change, { pending: [], source, removal: { problem: null } }),
      ).toBeNull();
    }
  });

  it('refuses to apply a deletion request that does not say so', () => {
    expect(checkApproval(request())).toBeNull();
    expect(checkApproval(request({ proposed: {} }))).toMatch(/does not say to delete/);
  });
});

describe('the AI proposing a deletion', () => {
  const remove: ModelProposal = {
    campaign_id: campaign().id,
    action: 'remove',
    daily_budget: null,
    reason: 'You asked to delete campaigns that waste money. Deleting is permanent.',
  };
  const review = (problem: string | null) =>
    reviewProposals([remove], {
      campaigns: [campaign()],
      pending: [],
      now: NOW,
      removal: new Map([
        [
          campaign().id,
          { problem, verdict: problem === null ? wasteful : { wasteful: false, why: problem } },
        ],
      ]),
    });

  it('queues it with the rule’s own figures as evidence, and always as high risk', () => {
    const { accepted, skipped } = review(null);
    expect(skipped).toEqual([]);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toMatchObject({ kind: 'campaign.remove', proposed: { remove: true } });
    expect(accepted[0]!.evidence[0]).toEqual({ label: 'Spend, last 30 days', value: '$55.00' });
    expect(
      proposalRisk(accepted[0]!, { recentClicks: new Map(), trackingStatus: 'recording' }),
    ).toEqual({ level: 'HIGH', triggers: ['campaign_removal'] });
  });

  it('refuses a campaign the rule did not pick, whatever the model says', () => {
    const { accepted, skipped } = review('it brought conversions in the last 30 days');
    expect(accepted).toEqual([]);
    expect(skipped).toEqual([
      { campaign_name: 'Old Promo', why: 'it brought conversions in the last 30 days' },
    ]);
    // Not judged at all: refused too.
    expect(
      reviewProposals([remove], { campaigns: [campaign()], pending: [], now: NOW }).accepted,
    ).toEqual([]);
  });
});

describe('autopilotDecision for a deletion', () => {
  const on = { ...DEFAULT_SETTINGS, enabled: true };
  const context = (
    settings = { remove_wasteful_campaigns: true, only_adnest_campaigns: false },
    standing: { problem: string | null; verdict: WasteVerdict; ours: boolean } | null = {
      problem: null,
      verdict: wasteful,
      ours: false,
    },
    lastAutomaticRemovalAt: string | null = null,
  ) => ({
    campaign: campaign(),
    enabledCampaigns: [campaign()],
    lastAutomaticChangeAt: null,
    now: NOW,
    removal: { settings, standing, lastAutomaticRemovalAt },
  });

  it('deletes when the owner switched it on and the rule holds now', () => {
    expect(autopilotDecision(on, request(), context())).toEqual({
      automatic: true,
      record: {
        action: 'remove',
        days: 30,
        clicks: 150,
        cost_micros: 55_000_000,
        conversions: 0,
        only_adnest_campaigns: false,
      },
    });
  });

  it('never deletes with the switch off, which is the default', () => {
    const off = { remove_wasteful_campaigns: false, only_adnest_campaigns: false };
    expect(autopilotDecision(on, request(), context(off))).toEqual({
      automatic: false,
      reason: 'automatic deletion is not switched on',
    });
    expect(autopilotDecision(on, request(), { ...context(), removal: undefined })).toMatchObject({
      automatic: false,
    });
  });

  it('leaves it to an owner when anything else is off', () => {
    const no = (decision: ReturnType<typeof autopilotDecision>) =>
      expect(decision.automatic).toBe(false);
    // Autopilot itself is off.
    no(autopilotDecision(DEFAULT_SETTINGS, request(), context()));
    // A person asked for it.
    no(autopilotDecision(on, request({ source: 'person' }), context()));
    // The rule no longer holds (or the setting leaves the campaign out).
    no(
      autopilotDecision(
        on,
        request(),
        context(undefined, {
          problem: 'it brought conversions',
          verdict: { wasteful: false, why: 'it brought conversions' },
          ours: false,
        }),
      ),
    );
    no(autopilotDecision(on, request(), context(undefined, null)));
    // One deletion a day.
    no(
      autopilotDecision(
        on,
        request(),
        context(undefined, undefined, new Date(NOW - 3_600_000).toISOString()),
      ),
    );
    // The second AI check asked for a person.
    no(
      autopilotDecision(
        on,
        request({
          source: 'ai',
          ai_review: {
            decision: 'UNAVAILABLE',
            risk: 'HIGH',
            reviewer_risk: null,
            triggers: ['campaign_removal'],
            reason: '',
            requires_human_review: true,
            model: null,
          },
        }),
        context(),
      ),
    );
    // The figures are stale.
    no(
      autopilotDecision(on, request(), {
        ...context(),
        campaign: campaign({ synced_at: new Date(NOW - 2 * DAY).toISOString() }),
      }),
    );
  });
});

describe('Autopilot deleting a wasteful campaign', () => {
  type Context = Awaited<ReturnType<typeof createTestContext>>;
  let ctx: Context;
  let pushed: ApprovalRequest[];
  let wastefulId: string;
  const quiet = { info: () => undefined, warn: () => undefined };

  const run = () =>
    createAutopilotService(ctx.repos).createRunner(
      createApprovalService(ctx.repos, {
        google_ads: async (_campaign, approval): Promise<PushOutcome> => {
          pushed.push(approval);
          return { already_applied: false, previous_state: null, request: [] };
        },
      }),
      quiet,
    )(ORG_A.id);
  const removals = () => [...ctx.approvals.values()].filter((r) => r.kind === 'campaign.remove');

  beforeEach(async () => {
    ctx = await createTestContext();
    pushed = [];
    const syncedAt = new Date().toISOString();
    await ctx.repos.campaigns.upsertMany(
      ORG_A.id,
      [
        {
          source: 'google_ads',
          external_id: '77',
          name: 'Old Promo',
          status: 'enabled',
          currency: 'USD',
          daily_budget_micros: 20_000_000,
          spend_month_micros: 0,
          clicks_month: 0,
          conversions_month: 0,
        },
        {
          source: 'google_ads',
          external_id: '78',
          name: 'Good Search',
          status: 'enabled',
          currency: 'USD',
          daily_budget_micros: 20_000_000,
          spend_month_micros: 0,
          clicks_month: 0,
          conversions_month: 0,
        },
      ],
      syncedAt,
    );
    const stored = [...ctx.campaigns.values()].filter((c) => c.source === 'google_ads');
    wastefulId = stored.find((c) => c.name === 'Old Promo')!.id;
    const goodId = stored.find((c) => c.name === 'Good Search')!.id;
    await ctx.repos.metricsDaily.replaceRange(
      ORG_A.id,
      day(60),
      day(0),
      [
        ...wastedRows.map((r) => ({ ...r, campaign_id: wastefulId })),
        row(40, { campaign_id: goodId, clicks: 10, cost_micros: 4_000_000 }),
        row(3, { campaign_id: goodId, clicks: 200, cost_micros: 60_000_000, conversions: 4 }),
      ],
      syncedAt,
    );
    await ctx.repos.accountSignals.replaceConversionActions(
      ORG_A.id,
      '33333333-0000-4000-8000-000000000001',
      [
        {
          external_id: '1',
          name: 'Purchase',
          status: 'ENABLED',
          type: 'WEBPAGE',
          category: 'PURCHASE',
          primary_for_goal: true,
          include_in_conversions: true,
          last_conversion_date: day(1),
          last_tag_seen_date: day(1),
        },
      ],
      syncedAt,
    );
    await ctx.repos.autopilotSettings.upsert(ORG_A.id, {
      ...DEFAULT_SETTINGS,
      enabled: true,
      updated_by: CUSTOMER_A.id,
    });
  });

  const allow = (only_adnest_campaigns: boolean, remove_wasteful_campaigns = true) =>
    ctx.repos.autopilotRemoval.upsert(
      ORG_A.id,
      { remove_wasteful_campaigns, only_adnest_campaigns },
      CUSTOMER_A.id,
    );

  it('judges the stored figures: only the campaign that wasted money may be picked', async () => {
    await allow(false);
    const campaigns = [...ctx.campaigns.values()].filter((c) => c.source === 'google_ads');
    const { standings } = await removalStandings(ctx.repos, ORG_A.id, campaigns, Date.now());
    expect(standings.get(wastefulId)?.problem).toBeNull();
    for (const [id, standing] of standings) {
      if (id !== wastefulId) expect(standing.problem).toMatch(/brought conversions/);
    }
  });

  it('never picks an AdNest campaign set up without conversion tracking', async () => {
    await allow(false);
    // "Old Promo" was created by AdNest from a plan without conversion tracking.
    const made = await ctx.repos.campaignPlans.create({
      organization_id: ORG_A.id,
      brief: 'Old promo',
      product_id: null,
      plan: { conversion_tracking_enabled: false, objective: 'traffic' } as never,
      checks: {} as never,
      model: 'test',
      created_by: CUSTOMER_A.id,
    });
    Object.assign(made, {
      status: 'created',
      google_resource_name: 'customers/1/campaigns/77',
    });
    const campaigns = [...ctx.campaigns.values()].filter((c) => c.source === 'google_ads');
    const { standings } = await removalStandings(ctx.repos, ORG_A.id, campaigns, Date.now());
    expect(standings.get(wastefulId)).toMatchObject({
      ours: true,
      problem: expect.stringMatching(/without conversion tracking/),
    });
    expect(await run()).toBe(0);
    expect(removals()).toHaveLength(0);
  });

  it('proposes and applies one deletion, recorded as Autopilot’s, and never repeats it that day', async () => {
    await allow(false);
    expect(await run()).toBe(1);

    expect(pushed).toHaveLength(1);
    expect(removals()).toHaveLength(1);
    expect(removals()[0]).toMatchObject({
      campaign_id: wastefulId,
      source: 'rule',
      status: 'approved',
      decided_mode: 'autopilot',
      decided_by: null,
      autopilot: { action: 'remove', clicks: 150, cost_micros: 55_000_000 },
    });
    expect(removals()[0]!.decision_note).toMatch(/Deleted by Autopilot: 150 clicks/);
    expect(ctx.campaigns.get(wastefulId)?.status).toBe('removed');
    // Not audited: no person acted.
    expect(ctx.auditEntries.some((e) => e.action === 'approval.approved')).toBe(false);

    expect(await run()).toBe(0);
    expect(removals()).toHaveLength(1);
  });

  it('does nothing with the switch off (the default)', async () => {
    expect(await run()).toBe(0);
    await allow(false, false);
    expect(await run()).toBe(0);
    expect(removals()).toHaveLength(0);
    expect(pushed).toHaveLength(0);
  });

  it('leaves the owner’s own campaigns alone while "only AdNest’s campaigns" is ticked', async () => {
    await allow(true);
    expect(await run()).toBe(0);
    expect(removals()).toHaveLength(0);
    expect(ctx.campaigns.get(wastefulId)?.status).toBe('enabled');
  });

  it('never applies a deletion a person asked for: it waits for an owner', async () => {
    await allow(false);
    const asked = await ctx.repos.approvals.create({
      ...request({ campaign_id: wastefulId, source: 'person', requested_by: MEMBER_A.id }),
    });
    expect(await run()).toBe(0);
    expect(ctx.approvals.get(asked.id)?.status).toBe('pending');
    expect(pushed).toHaveLength(0);
  });

  it('leaves a campaign alone for a week after an owner rejected its deletion', async () => {
    await allow(false);
    const rejected = await ctx.repos.approvals.create({
      ...request({ campaign_id: wastefulId }),
    });
    await ctx.repos.approvals.decide(rejected.id, {
      status: 'rejected',
      decided_by: CUSTOMER_A.id,
      decision_note: null,
      decided_mode: 'person',
      autopilot: null,
    });
    const stored = ctx.approvals.get(rejected.id)!;
    ctx.approvals.set(rejected.id, { ...stored, decided_at: new Date().toISOString() });

    expect(await run()).toBe(0);
    expect(removals()).toHaveLength(1);
    expect(pushed).toHaveLength(0);
  });
});
