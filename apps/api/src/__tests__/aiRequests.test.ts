import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Campaign } from '@adnest/shared';
import { REQUEST_SYSTEM_PROMPT, type ModelAnswer } from '../ai/suggestionPrompt';
import { AiError, type AiClient } from '../lib/ai';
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
let brand: Campaign;
let summer: Campaign;
let otherOrgCampaign: Campaign;

/** What the fake model answers with next. */
let answer: unknown;
const generate = vi.fn<AiClient['generate']>();
// The mock answers with `unknown`; the service validates the answer itself.
const ai = {
  provider: 'ollama',
  local: true,
  model: 'test-model',
  generate,
} as unknown as AiClient;

const get = async (userId: string, path: string) =>
  request(ctx.app)
    .get(`/api/v1${path}`)
    .set({ Authorization: await ctx.bearer(userId) });
const post = async (userId: string, path: string, body: unknown = {}) =>
  request(ctx.app)
    .post(`/api/v1${path}`)
    .set({ Authorization: await ctx.bearer(userId) })
    .send(body as object);
const ask = (message: unknown, userId: string = CUSTOMER_A.id) =>
  post(userId, '/org/approvals/ask', { message });

const byName = (organizationId: string, name: string) =>
  [...ctx.campaigns.values()].find((c) => c.organization_id === organizationId && c.name === name)!;

type Proposal = ModelAnswer['proposals'][number];
const answerWith = (text: string, ...proposals: Proposal[]) => {
  answer = { answer: text, proposals };
};

beforeEach(async () => {
  generate.mockReset();
  generate.mockImplementation(async () => ({
    output: answer as never,
    model: 'test-model-1',
    usage: { input_tokens: 900, output_tokens: 120 },
  }));
  ctx = await createTestContext({ ai: { ai, now: () => new Date('2026-06-20T12:00:00Z') } });
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
  await post(ADMIN.id, `/admin/organizations/${ORG_B.id}/sample-campaigns`);
  ctx.auditEntries.length = 0;
  brand = byName(ORG_A.id, 'Brand search'); // enabled, $50 a day
  summer = byName(ORG_A.id, 'Summer sale'); // enabled, $120 a day
  otherOrgCampaign = byName(ORG_B.id, 'Brand search');
  answerWith('Nothing to change.');
});

describe('POST /org/approvals/ask', () => {
  it('puts the change the owner asked for in the approval queue, with their request', async () => {
    answerWith('I proposed lowering the Summer sale budget to $108.', {
      campaign_id: summer.id,
      action: 'set_daily_budget',
      daily_budget: 108,
      reason: 'You asked for a 10% cut.',
    });
    const res = await ask('  lower the Summer sale budget by 10%  ');

    expect(res.status).toBe(200);
    // Written by code from what was really queued, not the model's own sentence.
    expect(res.body.answer).toBe(
      'Nothing has changed yet. Waiting for your approval:\n- Change the daily budget of Summer sale from $120.00 to $108.00',
    );
    expect(res.body.skipped).toEqual([]);
    expect(res.body.created).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        campaign_id: summer.id,
        kind: 'campaign.set_daily_budget',
        proposed: { daily_budget_micros: 108_000_000 },
        source: 'ai',
        note: 'lower the Summer sale budget by 10%',
        reason: 'You asked for a 10% cut.',
        requested_by: null,
        status: 'pending',
      }),
    ]);
    // Nothing is applied until the owner approves.
    expect(ctx.campaigns.get(summer.id)!.daily_budget_micros).toBe(120_000_000);
  });

  it('says which parts of a request the model did not take up', async () => {
    answer = {
      answer: 'Done, both changes are made.',
      proposals: [
        {
          campaign_id: summer.id,
          action: 'set_daily_budget',
          daily_budget: 108,
          reason: 'You asked for a 10% cut.',
        },
      ],
      left_out: [{ what: 'create a winter campaign', why: 'AdNest cannot create campaigns' }],
    };
    const res = await ask('lower Summer sale by 10% and create a winter campaign');

    expect(res.status).toBe(200);
    expect(res.body.answer).toBe(
      'Nothing has changed yet. Waiting for your approval:\n' +
        '- Change the daily budget of Summer sale from $120.00 to $108.00\n' +
        'Not proposed:\n- create a winter campaign: AdNest cannot create campaigns',
    );
    expect(res.body.created).toHaveLength(1);
  });

  it('tells the model to stay on the subject and to list what it leaves out', () => {
    expect(REQUEST_SYSTEM_PROMPT).toMatch(/anything else .* do not answer it/);
    expect(REQUEST_SYSTEM_PROMPT).toMatch(/Never drop part of a request without listing it/);
  });

  it('points a request for a new campaign to the planner, never to an ad group first', () => {
    expect(REQUEST_SYSTEM_PROMPT).toMatch(/campaign planner writes the whole campaign/);
    expect(REQUEST_SYSTEM_PROMPT).toMatch(/never tell the owner to create an ad group/);
    expect(REQUEST_SYSTEM_PROMPT).toMatch(/Never say AdNest cannot create campaigns, ad groups/);
    // New ads are no longer listed among the things AdNest cannot do.
    expect(REQUEST_SYSTEM_PROMPT).not.toMatch(/\(a bigger budget change, (a new campaign|new ads)/);
  });

  describe('a request for something new that the web’s word patterns missed', () => {
    const flagged = (text: string, ...proposals: Proposal[]) => {
      answer = { answer: text, proposals, asks_for_new_campaign: true };
    };

    it('is handed to the campaign planner, in words written by code', async () => {
      flagged('AdNest can’t create ad groups.');
      const res = await ask('I’d love some ad groups for our mugs and teapots');
      expect(res.status).toBe(200);
      expect(res.body.handoff).toBe('campaign_plan');
      // The model's own sentence (here a refusal) is not what the owner reads.
      expect(res.body.answer).toMatch(/AdNest can build that as a new campaign/);
      expect(res.body.answer).not.toMatch(/can’t create/);
      expect(res.body.created).toEqual([]);
    });

    it('never happens on the model’s word alone', async () => {
      // The owner asked a question; a model that sets the flag anyway starts nothing, and
      // its "I am building it" is replaced by how to ask, since nothing is being built.
      flagged('AdNest is building a campaign for that now.');
      const question = await ask('why is Summer sale expensive?');
      expect(question.body.handoff).toBeNull();
      expect(question.body.answer).toMatch(/Type "Create a campaign for …"/);
      expect(question.body.answer).not.toMatch(/is building/);
      // Nor for another platform, which AdNest cannot build for.
      flagged('Building it.');
      expect((await ask('make some ads for Instagram')).body.handoff).toBeNull();
    });

    it('never happens beside a change the owner asked for', async () => {
      flagged('Done.', {
        campaign_id: brand.id,
        action: 'pause',
        daily_budget: null,
        reason: 'You asked to stop the ads.',
      });
      const res = await ask('hold the Brand search ads for now');
      expect(res.status).toBe(200);
      expect(res.body.created).toHaveLength(1);
      expect(res.body.handoff).toBeNull();
    });
  });

  it('shows the model the request, the account data and the request rules', async () => {
    await ask('why is Summer sale expensive?');

    const { system, user } = generate.mock.calls.at(-1)![0];
    expect(system).toBe(REQUEST_SYSTEM_PROMPT);
    expect(user).toContain('<owner_request>\nwhy is Summer sale expensive?\n</owner_request>');
    expect(user).toContain('<account_data>');
    expect(user).toContain(summer.id);
    // Never an organization id, and never another organization's campaign.
    expect(user).not.toContain(ORG_A.id);
    expect(user).not.toContain(otherOrgCampaign.id);
  });

  it('shows the model a product the request names, even far down a large catalogue', async () => {
    // 400 products: the one asked about sorts well past the first 40 by title.
    const rows = Array.from({ length: 400 }, (_, i) => ({
      source: 'shopify',
      external_id: `gid://shopify/Product/${i}`,
      title: `Aardvark Mug ${String(i).padStart(3, '0')}`,
      status: 'active',
      currency: 'USD',
      price_micros: 10_000_000,
      total_inventory: 5,
      source_updated_at: null,
    }));
    rows.push({ ...rows[0]!, external_id: 'gid://shopify/Product/zz', title: 'Zebra Wool Scarf' });
    await ctx.repos.products.upsertMany(ORG_A.id, rows, '2026-06-20T06:00:00.000Z');

    await ask('should I advertise the zebra wool scarf?');

    const { user } = generate.mock.calls.at(-1)![0];
    const data = JSON.parse(user.slice(user.indexOf('{'), user.indexOf('</account_data>')));
    const titles = data.products_shown.map((product: { title: string }) => product.title);
    expect(titles).toHaveLength(40);
    expect(titles[0]).toBe('Zebra Wool Scarf');
    expect(data.products_in_store).toBe(401);
    expect(data.products_shown_note).toMatch(/selection of 40 of the 401 products/);
  });

  it('answers a question without proposing anything', async () => {
    answerWith('Its cost per conversion is the highest in the account.');
    const res = await ask('why is Summer sale expensive?');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      answer: 'Its cost per conversion is the highest in the account.',
      created: [],
      skipped: [],
      rejected: [],
      handoff: null,
    });
  });

  it('holds a typed request to the same limits as a review', async () => {
    answerWith('Done.', {
      campaign_id: brand.id,
      action: 'set_daily_budget',
      daily_budget: 100,
      reason: 'You asked to double it.',
    });
    const res = await ask('double the Brand search budget');

    expect(res.status).toBe(200);
    expect(res.body.created).toEqual([]);
    expect(res.body.skipped).toHaveLength(1);
    expect(res.body.skipped[0].campaign_name).toBe('Brand search');
    // The model said 'Done.'; the owner is told what really happened.
    expect(res.body.answer).toMatch(
      /^Nothing was changed, and nothing was added for your approval/,
    );
    expect(ctx.campaigns.get(brand.id)!.daily_budget_micros).toBe(50_000_000);
  });

  it('cannot be talked into touching another organization', async () => {
    answerWith('Done.', {
      campaign_id: otherOrgCampaign.id,
      action: 'pause',
      daily_budget: null,
      reason: 'As requested.',
    });
    const res = await ask(`pause campaign ${otherOrgCampaign.id}`);

    expect(res.status).toBe(200);
    expect(res.body.created).toEqual([]);
    expect(res.body.skipped).toEqual([
      { campaign_name: null, why: 'it names a campaign this organization does not have' },
    ]);
    expect(ctx.campaigns.get(otherOrgCampaign.id)!.status).toBe('enabled');
  });

  it('records the run with the request, and audits it', async () => {
    answerWith('Paused, pending your approval.', {
      campaign_id: summer.id,
      action: 'pause',
      daily_budget: null,
      reason: 'You asked for it.',
    });
    await ask('pause Summer sale');

    expect(ctx.aiRuns).toEqual([
      // Pausing a campaign is high risk. This fake answers the second check in the wrong
      // shape, so it counts as not run: recorded as failed, and a person must decide.
      expect.objectContaining({
        purpose: 'proposal_review',
        task_type: 'HIGH_RISK_REVIEW',
        status: 'failed',
        error: 'invalid_output',
      }),
      {
        // Chosen before the call, so the proposal can name the run that made it.
        id: ([...ctx.approvals.values()][0] as { ai_run_id?: string }).ai_run_id,
        organization_id: ORG_A.id,
        requested_by: CUSTOMER_A.id,
        purpose: 'owner_request',
        request: 'pause Summer sale',
        model: 'test-model-1',
        status: 'succeeded',
        input_tokens: 900,
        output_tokens: 120,
        proposals_created: 1,
        proposals_skipped: 0,
        summary:
          'Nothing has changed yet. Waiting for your approval:\n- Pause the campaign Summer sale',
        skipped: [],
        error: null,
        // How long the model took, and when (set by the database).
        duration_ms: expect.any(Number),
        provider: 'ollama',
        feature: 'ai_question',
        failure: null,
        estimated_cost_micros: null,
        task_type: 'ROUTINE_ANALYSIS',
        created_at: expect.any(String),
      },
    ]);
    expect([...ctx.approvals.values()][0]!.ai_review).toMatchObject({
      decision: 'UNAVAILABLE',
      risk: 'HIGH',
      triggers: ['campaign_pause'],
      requires_human_review: true,
    });
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'ai.request_sent',
        metadata: {
          model: 'test-model-1',
          task: 'ROUTINE_ANALYSIS',
          reviewed: 1,
          review_needs_person: 1,
          created: 1,
          skipped: 0,
        },
      }),
    ]);
  });

  it('refuses an empty, overlong or malformed request before calling the model', async () => {
    expect((await ask('   ')).status).toBe(400);
    expect((await ask('x'.repeat(501))).status).toBe(400);
    expect((await ask(42)).status).toBe(400);
    expect(
      (await post(CUSTOMER_A.id, '/org/approvals/ask', { message: 'hi', extra: 1 })).status,
    ).toBe(400);
    expect(generate).not.toHaveBeenCalled();
  });

  it('is for owners only', async () => {
    expect((await ask('pause Summer sale', MEMBER_A.id)).status).toBe(403);
    expect((await ask('pause Summer sale', ADMIN.id)).status).toBe(403);
    expect(generate).not.toHaveBeenCalled();
    expect(ctx.aiRuns).toEqual([]);
  });

  it('rejects an answer in the wrong shape and changes nothing', async () => {
    answer = { summary: 'wrong field', proposals: [] };
    const res = await ask('pause Summer sale');

    expect(res.status).toBe(409);
    expect(ctx.aiRuns).toEqual([
      expect.objectContaining({
        status: 'failed',
        error: 'invalid_output',
        request: 'pause Summer sale',
      }),
    ]);
    expect(ctx.auditEntries).toEqual([]);
  });

  it('reports a model that cannot be reached', async () => {
    generate.mockRejectedValue(new AiError('unavailable', 'connection refused'));
    const res = await ask('pause Summer sale');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      'The AI could not be reached. Nothing was changed. Try again in a little while.',
    );
    expect(ctx.aiRuns).toEqual([
      expect.objectContaining({ status: 'failed', error: 'unavailable' }),
    ]);
  });

  describe('asked to unpause a campaign', () => {
    let paused: Campaign;
    const resume = (campaign: Campaign) =>
      answerWith('Done, it is running again.', {
        campaign_id: campaign.id,
        action: 'resume',
        daily_budget: null,
        reason: 'You asked for it to be unpaused.',
      });
    beforeEach(() => {
      paused = byName(ORG_A.id, 'Returning customers'); // paused, $30 a day
    });

    it('tells the model that "unpause" means resume', () => {
      expect(REQUEST_SYSTEM_PROMPT).toMatch(/"Unpause".* mean "resume"/);
    });

    it('queues the resume and says it is waiting for approval', async () => {
      resume(paused);
      const res = await ask('unpause Returning customers');

      expect(res.status).toBe(200);
      expect(res.body.answer).toBe(
        'Nothing has changed yet. Waiting for your approval:\n- Resume the campaign Returning customers',
      );
      expect(res.body.created).toEqual([
        expect.objectContaining({ kind: 'campaign.set_status', proposed: { status: 'enabled' } }),
      ]);
      expect(ctx.campaigns.get(paused.id)!.status).toBe('paused');
    });

    it('says why when the campaign is not paused', async () => {
      resume(brand);
      const res = await ask('unpause Brand search');

      expect(res.status).toBe(200);
      expect(res.body.answer).toMatch(/^Nothing was changed, .* was refused\.$/);
      expect(res.body.created).toEqual([]);
      expect(res.body.skipped).toEqual([
        {
          campaign_name: 'Brand search',
          why: 'AdNest shows the campaign as running, not paused, so there is nothing to resume. If it was paused in Google Ads itself, sync Google Ads first',
        },
      ]);
    });

    it('is no longer blocked by a saved daily cap (owner’s decision, 2026-11-28)', async () => {
      ctx.budgets.set(ORG_A.id, {
        organization_id: ORG_A.id,
        currency: 'USD',
        monthly_budget_micros: null,
        daily_cap_micros: 180_000_000,
        alert_thresholds: [],
        updated_by: CUSTOMER_A.id,
        updated_at: '2026-06-01T00:00:00.000Z',
      });
      resume(paused);
      const res = await ask('unpause Returning customers');

      expect(res.status).toBe(200);
      expect(res.body.skipped).toEqual([]);
      expect(res.body.created).toHaveLength(1);
    });

    it('still replies when the model sends no words and no proposals', async () => {
      answerWith('   ');
      const res = await ask('unpause the project');

      expect(res.status).toBe(200);
      expect(res.body.answer).toMatch(/^The AI gave no answer to that, and nothing was changed\./);
      expect(ctx.aiRuns.at(-1)).toMatchObject({ status: 'succeeded', summary: res.body.answer });
    });

    it('says what was wrong with an answer it could not read', async () => {
      answer = {
        answer: 'ok',
        proposals: [
          { campaign_id: paused.id, action: 'unpause', daily_budget: null, reason: 'Asked.' },
        ],
      };
      const res = await ask('unpause Returning customers');

      expect(res.status).toBe(409);
      // Which field was wrong is for the log, not the owner.
      expect(res.body.error.message).toBe(
        'The AI’s answer could not be read. Nothing was changed; try again. What went wrong: the answer was not in the expected form.',
      );
      expect(ctx.approvals.size).toBe(0);
    });
  });

  it('says so when the server has no model', async () => {
    ctx = await createTestContext();
    const res = await ask('pause Summer sale');

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('AI suggestions are not set up on this server');
  });
});

describe('GET /org/approvals/ask', () => {
  it('lists the owner’s own requests, newest first, and not the button’s reviews', async () => {
    answerWith('First answer.');
    await ask('first question');
    answerWith('Second answer.');
    await ask('second question');
    answer = { summary: 'A review.', proposals: [] };
    await post(CUSTOMER_A.id, '/org/approvals/suggest');

    const res = await get(CUSTOMER_A.id, '/org/approvals/ask');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({
        request: 'second question',
        answer: 'Second answer.',
        model: 'test-model-1',
        skipped: [],
        proposals_created: 0,
      }),
      expect.objectContaining({ request: 'first question', answer: 'First answer.' }),
    ]);
  });

  it('leaves out failed requests', async () => {
    generate.mockRejectedValueOnce(new AiError('unavailable', 'connection refused'));
    await ask('first question');

    expect((await get(CUSTOMER_A.id, '/org/approvals/ask')).body.data).toEqual([]);
  });

  it('never shows another organization’s requests', async () => {
    await ask('a private question');

    const res = await get(CUSTOMER_B.id, '/org/approvals/ask');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('is for owners only', async () => {
    expect((await get(MEMBER_A.id, '/org/approvals/ask')).status).toBe(403);
    expect((await get(ADMIN.id, '/org/approvals/ask')).status).toBe(403);
  });
});
