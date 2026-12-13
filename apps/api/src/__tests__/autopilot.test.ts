import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AiAnswerResponse,
  ApprovalRequest,
  AutopilotSettings,
  Campaign,
  PlanId,
} from '@adnest/shared';
import type { ModelAnswer } from '../ai/suggestionPrompt';
import { autopilotDecision, DEFAULT_SETTINGS } from '../autopilot/policy';
import { createAutopilotService } from '../autopilot/service';
import type { AiClient } from '../lib/ai';
import { createApprovalService } from '../services/approvalService';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createTestContext,
} from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------- the pure policy
const campaign = (over: Partial<Campaign> = {}): Campaign => ({
  id: '11111111-0000-4000-8000-000000000001',
  organization_id: ORG_A.id,
  source: 'google_ads',
  external_id: '1',
  name: 'Running Shoes',
  status: 'enabled',
  currency: 'USD',
  daily_budget_micros: 50_000_000,
  spend_month_micros: 0,
  clicks_month: 0,
  conversions_month: 0,
  synced_at: new Date(NOW - 60_000).toISOString(),
  created_at: '2026-01-01T00:00:00.000Z',
  ...over,
});

const proposal = (newBudget: number, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: '22222222-0000-4000-8000-000000000001',
  organization_id: ORG_A.id,
  campaign_id: campaign().id,
  campaign_name: 'Running Shoes',
  kind: 'campaign.set_daily_budget',
  proposed: { daily_budget_micros: newBudget },
  previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
  note: null,
  source: 'rule',
  reason: 'Most of the spend is on products that are sold out.',
  evidence: null,
  status: 'pending',
  requested_by: null,
  decided_by: null,
  decided_at: null,
  decision_note: null,
  created_at: new Date(NOW).toISOString(),
  ...over,
});

const on: AutopilotSettings = {
  ...DEFAULT_SETTINGS,
  enabled: true,
  allow_budget_increase: true,
  max_daily_spend_micros: 200_000_000,
};
const context = (over: Partial<Parameters<typeof autopilotDecision>[2]> = {}) => ({
  campaign: campaign(),
  enabledCampaigns: [campaign(), campaign({ id: 'other', daily_budget_micros: 100_000_000 })],
  lastAutomaticChangeAt: null,
  now: NOW,
  ...over,
});

describe('autopilotDecision', () => {
  it('applies a budget cut within the limit, with what it checked', () => {
    expect(autopilotDecision(on, proposal(45_000_000), context())).toEqual({
      automatic: true,
      record: {
        direction: 'decrease',
        change_pct: -10,
        limit_pct: 15,
        max_daily_spend_micros: 200_000_000,
        daily_spend_after_micros: null,
      },
    });
  });

  it('leaves a suggestion whose second AI check asked for a person to an owner', () => {
    const review = {
      decision: 'DISAGREE' as const,
      risk: 'HIGH' as const,
      reviewer_risk: 'HIGH' as const,
      triggers: ['large_budget_change'],
      reason: 'Too little data.',
      requires_human_review: true,
      model: 'reviewer',
    };
    expect(
      autopilotDecision(on, proposal(45_000_000, { source: 'ai', ai_review: review }), context()),
    ).toEqual({ automatic: false, reason: 'its second AI check asked for a person to decide' });
    // The check could not run: the same.
    const unavailable = { ...review, decision: 'UNAVAILABLE' as const, model: null };
    expect(
      autopilotDecision(
        on,
        proposal(45_000_000, { source: 'ai', ai_review: unavailable }),
        context(),
      ).automatic,
    ).toBe(false);
    // An agreeing check only removes that one reason; every other limit still applies.
    const agreed = { ...review, decision: 'AGREE' as const, requires_human_review: false };
    expect(
      autopilotDecision(on, proposal(45_000_000, { source: 'ai', ai_review: agreed }), context())
        .automatic,
    ).toBe(true);
  });

  it('applies a raise only within the limit and the daily spend ceiling', () => {
    expect(autopilotDecision(on, proposal(55_000_000), context()).automatic).toBe(true);
    // $100 + $55 = $155 a day is within $200; a $40 ceiling is not.
    const low = { ...on, max_daily_spend_micros: 140_000_000 };
    expect(autopilotDecision(low, proposal(55_000_000), context())).toMatchObject({
      automatic: false,
      reason: expect.stringMatching(/daily spend ceiling/),
    });
    expect(
      autopilotDecision({ ...on, allow_budget_increase: false }, proposal(55_000_000), context()),
    ).toMatchObject({ automatic: false });
    expect(autopilotDecision(on, proposal(57_500_000), context())).toMatchObject({
      automatic: false,
      reason: expect.stringMatching(/over the 10% limit/),
    });
  });

  it.each<
    [
      string,
      Partial<ApprovalRequest>,
      Partial<Parameters<typeof autopilotDecision>[2]>,
      AutopilotSettings?,
    ]
  >([
    ['Autopilot is off', {}, {}, { ...on, enabled: false }],
    ['a person proposed it', { source: 'person' }, {}],
    [
      'only budget changes are automatic',
      { kind: 'campaign.set_status', proposed: { status: 'paused' } },
      {},
    ],
    [
      'figures are more than a day old',
      {},
      { campaign: campaign({ synced_at: new Date(NOW - 2 * DAY).toISOString() }) },
    ],
    [
      'already changed this campaign today',
      {},
      { lastAutomaticChangeAt: new Date(NOW - 3_600_000).toISOString() },
    ],
    ['the budget changed since', {}, { campaign: campaign({ daily_budget_micros: 60_000_000 }) }],
    ['the campaign is gone', {}, { campaign: null }],
  ])('leaves it for an owner when %s', (reason, requestOver, contextOver, settings = on) => {
    const decision = autopilotDecision(
      settings,
      proposal(45_000_000, requestOver),
      context(contextOver),
    );
    expect(decision.automatic).toBe(false);
    if (!decision.automatic)
      expect(decision.reason).toContain(reason.split(' ').slice(-3).join(' '));
  });

  it('never goes past the 20% change policy, whatever the settings say', () => {
    const loose = { ...on, max_decrease_pct: 50 } as AutopilotSettings;
    expect(autopilotDecision(loose, proposal(35_000_000), context())).toMatchObject({
      automatic: false,
      reason: expect.stringMatching(/over the 20% limit/),
    });
  });
});

// ---------------------------------------------------------------- the API
const generate = vi.fn<AiClient['generate']>();
const ai = { provider: 'ollama', local: true, model: 'm', generate } as unknown as AiClient;
let answer: ModelAnswer;
let reply: AiAnswerResponse;

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const getAutopilot = async (userId = CUSTOMER_A.id) =>
  request(ctx.app)
    .get('/api/v1/org/autopilot')
    .set(await as(userId));
const putAutopilot = async (body: object, userId = CUSTOMER_A.id) =>
  request(ctx.app)
    .put('/api/v1/org/autopilot')
    .set(await as(userId))
    .send(body);
const settings = (over: Partial<AutopilotSettings> = {}) => ({
  enabled: true,
  allow_budget_decrease: true,
  allow_budget_increase: false,
  max_increase_pct: 10,
  max_decrease_pct: 15,
  max_daily_spend_micros: null,
  ...over,
});

function setPlan(organizationId: string, plan: PlanId) {
  ctx.subscriptions.set(organizationId, {
    organization_id: organizationId,
    plan_id: plan,
    status: 'active',
    current_period_start: '2026-01-01T00:00:00.000Z',
    current_period_end: null,
    scheduled_plan_id: null,
    scheduled_change_at: null,
    updated_by: null,
    updated_at: '2026-01-01T00:00:00.000Z',
  });
}

const byName = (organizationId: string, name: string) =>
  [...ctx.campaigns.values()].find((c) => c.organization_id === organizationId && c.name === name)!;

/** The AI proposes a budget for Summer sale ($120 a day). */
async function aiProposes(dailyBudget: number) {
  const summer = byName(ORG_A.id, 'Summer sale');
  answer = {
    answer: 'Proposed.',
    proposals: [
      {
        campaign_id: summer.id,
        action: 'set_daily_budget',
        daily_budget: dailyBudget,
        reason: 'CPA rose.',
      },
    ],
  } as ModelAnswer;
  const res = await request(ctx.app)
    .post('/api/v1/org/approvals/ask')
    .set(await as(CUSTOMER_A.id))
    .send({ message: 'Should I change the Summer sale budget?' });
  expect(res.status).toBe(200);
  reply = res.body;
  return summer;
}

const requests = () => [...ctx.approvals.values()];

beforeEach(async () => {
  generate.mockReset();
  generate.mockImplementation(async () => ({
    output: answer as never,
    model: 'm',
    usage: { input_tokens: 1, output_tokens: 1 },
  }));
  ctx = await createTestContext({ ai: { ai } });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  await request(ctx.app)
    .post(`/api/v1/admin/organizations/${ORG_A.id}/sample-campaigns`)
    .set(await as(ADMIN.id));
  // Figures synced just now: Autopilot never acts on figures over a day old.
  for (const [id, c] of ctx.campaigns)
    ctx.campaigns.set(id, { ...c, synced_at: new Date().toISOString() });
});

describe('GET/PUT /org/autopilot', () => {
  it('shows Advisor and Copilot plans what Autopilot is, without letting them turn it on', async () => {
    setPlan(ORG_A.id, 'growth');
    const status = await getAutopilot(MEMBER_A.id);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ available: false, active: false });
    expect(status.body.settings.enabled).toBe(false);
    expect(status.body.always_need_approval).toContain('Creating or launching campaigns');

    const on = await putAutopilot(settings());
    expect(on.status).toBe(403);
    expect(on.body.error.code).toBe('not_entitled');
    // Saving limits with Autopilot off is fine; so is the kill switch.
    expect((await putAutopilot(settings({ enabled: false }))).status).toBe(200);
  });

  it('lets a Pro owner turn it on, audited, and refuses members and unsafe values', async () => {
    setPlan(ORG_A.id, 'pro');
    const res = await putAutopilot(settings());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ available: true, active: true });
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'autopilot.updated',
      actor_id: CUSTOMER_A.id,
    });

    expect((await putAutopilot(settings(), MEMBER_A.id)).status).toBe(403);
    expect((await putAutopilot(settings({ max_decrease_pct: 50 }))).status).toBe(400);
    expect((await putAutopilot(settings({ allow_budget_increase: true }))).status).toBe(400);
    // A plan claim in the body is not even accepted.
    expect((await putAutopilot({ ...settings(), plan: 'agency' })).status).toBe(400);
  });

  it('keeps each organization’s settings apart', async () => {
    setPlan(ORG_A.id, 'pro');
    await putAutopilot(settings());
    expect((await getAutopilot(CUSTOMER_B.id)).body.settings.enabled).toBe(false);
  });

  it('saves what Autopilot may write, on until an owner says otherwise, and says it never approves it', async () => {
    setPlan(ORG_A.id, 'pro');
    const before = await getAutopilot(CUSTOMER_A.id);
    expect(before.body.writing).toEqual({
      write_ad_ideas: true,
      write_campaign_plans: true,
      write_followup_ads: true,
      max_idea_batches_per_week: 7,
      max_plans_per_week: 7,
    });
    expect(before.body.automatic_actions.join(' ')).toMatch(/never approves them itself/);
    expect(before.body.always_need_approval).toEqual(
      expect.arrayContaining(['Creating or launching campaigns', 'New ads']),
    );

    const writing = {
      write_ad_ideas: false,
      write_campaign_plans: true,
      write_followup_ads: false,
      max_idea_batches_per_week: 3,
      max_plans_per_week: 2,
    };
    const saved = await putAutopilot({ ...settings(), writing });
    expect(saved.status).toBe(200);
    expect(saved.body.writing).toEqual(writing);
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'autopilot.updated',
      metadata: {
        changed: expect.arrayContaining(['write_ad_ideas', 'max_plans_per_week']),
      },
    });
    // Saving the limits alone leaves the writing choices as they were.
    await putAutopilot(settings({ max_decrease_pct: 12 }));
    expect((await getAutopilot(CUSTOMER_A.id)).body.writing).toEqual(writing);
    // Out-of-range numbers and unknown keys are refused; members cannot change it.
    expect(
      (await putAutopilot({ ...settings(), writing: { ...writing, max_plans_per_week: 9 } }))
        .status,
    ).toBe(400);
    expect(
      (await putAutopilot({ ...settings(), writing: { ...writing, approve: true } })).status,
    ).toBe(400);
    expect((await putAutopilot({ ...settings(), writing }, MEMBER_A.id)).status).toBe(403);
    // Another organization's choices are its own.
    expect((await getAutopilot(CUSTOMER_B.id)).body.writing.write_ad_ideas).toBe(true);
  });
});

describe('Autopilot applying changes', () => {
  it('applies an AI budget cut within the limits, through the approval path', async () => {
    setPlan(ORG_A.id, 'pro');
    await putAutopilot(settings());
    const summer = await aiProposes(108); // −10%
    // The reply already knows: it never says the change waits when Autopilot applied it.
    const said =
      'Applied by Autopilot, within your limits:\n- Change the daily budget of Summer sale from $120.00 to $108.00';
    expect(reply.answer).toBe(said);
    expect(reply.created).toMatchObject([{ status: 'approved', decided_mode: 'autopilot' }]);
    expect(ctx.aiRuns.at(-1)).toMatchObject({ summary: said });
    const decided = requests()[0]!;
    expect(decided).toMatchObject({
      decided_mode: 'autopilot',
      decided_by: null,
      autopilot: { direction: 'decrease', change_pct: -10, limit_pct: 15 },
    });
    expect(decided.decision_note).toMatch(/Applied by Autopilot/);
    expect(ctx.campaigns.get(summer.id)!.daily_budget_micros).toBe(108_000_000);
    // Not in the activity log as a person's approval.
    expect(ctx.auditEntries.some((e) => e.action === 'approval.approved')).toBe(false);
  });

  it('leaves a change over the owner’s limit waiting for an owner', async () => {
    setPlan(ORG_A.id, 'pro');
    await putAutopilot(settings({ max_decrease_pct: 5 }));
    await aiProposes(108);
    expect(requests()[0]?.status).toBe('pending');
    expect(reply.answer).toMatch(/^Nothing has changed yet\. Waiting for your approval:/);
  });

  it('does nothing on Growth, even with settings saved before a downgrade', async () => {
    setPlan(ORG_A.id, 'pro');
    await putAutopilot(settings());
    setPlan(ORG_A.id, 'growth');
    await aiProposes(108);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(requests()[0]?.status).toBe('pending');
    expect((await getAutopilot()).body).toMatchObject({ available: false, active: false });
  });

  it('stops at once when an admin revokes Autopilot', async () => {
    await putAutopilot(settings()); // Agency
    ctx.entitlementOverrides.push({
      id: '99999999-9999-4999-8999-000000000777',
      organization_id: ORG_A.id,
      kind: 'revoke_capability',
      capability: 'AUTOPILOT',
      limit_key: null,
      limit_value: null,
      starts_at: '2026-01-01T00:00:00.000Z',
      ends_at: null,
      reason: 'kill switch',
      created_by: ADMIN.id,
      created_at: new Date().toISOString(),
    });
    await aiProposes(108);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(requests()[0]?.status).toBe('pending');
  });

  it('never applies another organization’s request', async () => {
    setPlan(ORG_A.id, 'pro');
    await putAutopilot(settings());
    await aiProposes(130); // a raise: not allowed, stays pending
    const pending = requests()[0]!;
    const approvals = createApprovalService(ctx.repos);
    await expect(
      approvals.approveAutomatically(
        ORG_B.id,
        pending.id,
        {
          direction: 'increase',
          change_pct: 8.3,
          limit_pct: 10,
          max_daily_spend_micros: null,
          daily_spend_after_micros: null,
        },
        async () => undefined,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(requests()[0]!.status).toBe('pending');
  });

  it('runs once per campaign per day', async () => {
    setPlan(ORG_A.id, 'pro');
    await putAutopilot(settings());
    const summer = await aiProposes(108);
    await vi.waitFor(() => expect(requests()[0]?.status).toBe('approved'));
    // The fake records decisions at a fixed time; make this one today's.
    const first = requests()[0]!;
    ctx.approvals.set(first.id, { ...first, decided_at: new Date().toISOString() });
    const runner = createAutopilotService(ctx.repos).createRunner(
      createApprovalService(ctx.repos),
      {
        info: () => undefined,
        warn: () => undefined,
      },
    );
    const second = await ctx.repos.approvals.create({
      ...first,
      proposed: { daily_budget_micros: 100_000_000 },
      previous: { ...first.previous, daily_budget_micros: 108_000_000 },
      source: 'rule',
      requested_by: null,
    });
    expect(await runner(ORG_A.id)).toBe(0);
    expect((await ctx.repos.approvals.findById(second.id))!.status).toBe('pending');
    expect(ctx.campaigns.get(summer.id)!.daily_budget_micros).toBe(108_000_000);
  });
});

describe('Advisor and Copilot through the API', () => {
  it('Starter sees recommendations but cannot apply them, whatever the page sends', async () => {
    setPlan(ORG_A.id, 'starter');
    await aiProposes(108);
    const list = await request(ctx.app)
      .get('/api/v1/org/approvals?state=pending')
      .set(await as(CUSTOMER_A.id));
    expect(list.body.data[0].required_capabilities).toEqual(['GOOGLE_ADS_WRITE']);
    const approve = await request(ctx.app)
      .post(`/api/v1/org/approvals/${list.body.data[0].id}/decision`)
      .set(await as(CUSTOMER_A.id))
      .send({ decision: 'approve', plan: 'growth' });
    expect([400, 403]).toContain(approve.status);
    const plainApprove = await request(ctx.app)
      .post(`/api/v1/org/approvals/${list.body.data[0].id}/decision`)
      .set(await as(CUSTOMER_A.id))
      .send({ decision: 'approve' });
    expect(plainApprove.status).toBe(403);
    expect(plainApprove.body.error.code).toBe('not_entitled');
    expect(requests()[0]!.status).toBe('pending');
  });

  it('Growth approves the change as a person (Copilot)', async () => {
    setPlan(ORG_A.id, 'growth');
    await aiProposes(108);
    const id = requests()[0]!.id;
    const res = await request(ctx.app)
      .post(`/api/v1/org/approvals/${id}/decision`)
      .set(await as(CUSTOMER_A.id))
      .send({ decision: 'approve' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'approved',
      decided_mode: 'person',
      decided_by: CUSTOMER_A.id,
    });
  });

  it('reports the mode with the plan, and the public catalog matches the plan module', async () => {
    setPlan(ORG_A.id, 'starter');
    expect(
      (
        await request(ctx.app)
          .get('/api/v1/org/entitlements')
          .set(await as(CUSTOMER_A.id))
      ).body.mode,
    ).toBe('advisor');
    setPlan(ORG_A.id, 'growth');
    expect(
      (
        await request(ctx.app)
          .get('/api/v1/org/entitlements')
          .set(await as(CUSTOMER_A.id))
      ).body.mode,
    ).toBe('copilot');
    setPlan(ORG_A.id, 'pro');
    expect(
      (
        await request(ctx.app)
          .get('/api/v1/org/entitlements')
          .set(await as(CUSTOMER_A.id))
      ).body.mode,
    ).toBe('autopilot');

    const catalog = await request(ctx.app).get('/api/v1/plans');
    expect(catalog.status).toBe(200);
    expect(catalog.body.plans.map((p: { id: string; mode: string }) => [p.id, p.mode])).toEqual([
      ['starter', 'advisor'],
      ['growth', 'copilot'],
      ['pro', 'autopilot'],
      ['agency', 'autopilot'],
    ]);
    expect(catalog.body.plans.find((p: { id: string }) => p.id === 'growth').highlight).toBe(true);
  });
});
