import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Campaign } from '@adnest/shared';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  ORPHAN_CUSTOMER,
  createTestContext,
} from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
let campaignA: Campaign;
let pausedA: Campaign;
let campaignB: Campaign;

const as = async (userId: string) => ({ Authorization: await ctx.bearer(userId) });
const get = async (userId: string, path: string) =>
  request(ctx.app)
    .get(`/api/v1${path}`)
    .set(await as(userId));
const post = async (userId: string, path: string, body: unknown = {}) =>
  request(ctx.app)
    .post(`/api/v1${path}`)
    .set(await as(userId))
    .send(body as object);

const byName = (organizationId: string, name: string) =>
  [...ctx.campaigns.values()].find((c) => c.organization_id === organizationId && c.name === name)!;

beforeEach(async () => {
  ctx = await createTestContext();
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
  await post(ADMIN.id, `/admin/organizations/${ORG_B.id}/sample-campaigns`);
  ctx.auditEntries.length = 0;
  campaignA = byName(ORG_A.id, 'Brand search');
  pausedA = byName(ORG_A.id, 'Returning customers');
  campaignB = byName(ORG_B.id, 'Brand search');
});

describe('POST /admin/organizations/:id/sample-campaigns', () => {
  it('gives an organization the sample campaigns and records it', async () => {
    const created = await post(ADMIN.id, '/admin/organizations', {
      name: 'Fresh Co',
      owner: { email: 'fresh@example.com' },
    });
    const freshId: string = created.body.organization.id;
    ctx.auditEntries.length = 0;
    const res = await post(ADMIN.id, `/admin/organizations/${freshId}/sample-campaigns`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 4 });
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: freshId,
        actor_id: ADMIN.id,
        action: 'campaigns.sample_loaded',
        metadata: { name: 'Fresh Co', count: 4 },
      }),
    ]);
  });

  it('loading again resets the samples instead of duplicating them', async () => {
    ctx.campaigns.set(campaignA.id, { ...campaignA, status: 'paused' });
    await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);

    const mine = [...ctx.campaigns.values()].filter((c) => c.organization_id === ORG_A.id);
    expect(mine).toHaveLength(4);
    expect(ctx.campaigns.get(campaignA.id)?.status).toBe('enabled');
  });

  it('is for admins only, and needs a real organization', async () => {
    const asCustomer = await post(
      CUSTOMER_A.id,
      `/admin/organizations/${ORG_A.id}/sample-campaigns`,
    );
    expect(asCustomer.status).toBe(403);
    const missing = await post(
      ADMIN.id,
      '/admin/organizations/33333333-3333-4333-8333-333333333333/sample-campaigns',
    );
    expect(missing.status).toBe(404);
  });
});

describe('DELETE /admin/organizations/:id/sample-campaigns', () => {
  const remove = async (userId: string, organizationId: string) =>
    request(ctx.app)
      .delete(`/api/v1/admin/organizations/${organizationId}/sample-campaigns`)
      .set(await as(userId));
  const proposeFor = (campaign: Campaign) =>
    post(CUSTOMER_A.id, '/org/approvals', {
      kind: 'campaign.set_status',
      campaign_id: campaign.id,
      status: campaign.status === 'enabled' ? 'paused' : 'enabled',
    });

  it('removes the samples and their change requests, waiting and decided, and records it', async () => {
    const waiting = await proposeFor(pausedA);
    const decided = await proposeFor(campaignA);
    await post(CUSTOMER_A.id, `/org/approvals/${decided.body.id}/decision`, {
      decision: 'reject',
    });
    // A real campaign of the same organization, with a request of its own.
    await ctx.repos.campaigns.upsertMany(ORG_A.id, [
      {
        source: 'google_ads',
        external_id: '111',
        name: 'Real campaign',
        status: 'enabled',
        currency: 'USD',
        daily_budget_micros: 10_000_000,
        spend_month_micros: 0,
        clicks_month: 0,
        conversions_month: 0,
      },
    ]);
    const realCampaign = byName(ORG_A.id, 'Real campaign');
    const kept = await ctx.repos.approvals.create({
      organization_id: ORG_A.id,
      campaign_id: realCampaign.id,
      campaign_name: realCampaign.name,
      kind: 'campaign.set_status',
      proposed: { status: 'paused' },
      previous: { status: 'enabled', daily_budget_micros: 10_000_000, currency: 'USD' },
      note: null,
      source: 'person',
      reason: null,
      evidence: null,
      ai_review: null,
      requested_by: CUSTOMER_A.id,
    });
    ctx.auditEntries.length = 0;

    const res = await remove(ADMIN.id, ORG_A.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 4, requests: 2 });
    const left = [...ctx.campaigns.values()].filter((c) => c.organization_id === ORG_A.id);
    expect(left.map((c) => c.name)).toEqual(['Real campaign']);
    expect(ctx.approvals.has(waiting.body.id)).toBe(false);
    expect(ctx.approvals.has(decided.body.id)).toBe(false);
    expect(ctx.approvals.has(kept.id)).toBe(true);
    // The other organization's samples are untouched.
    expect([...ctx.campaigns.values()].filter((c) => c.organization_id === ORG_B.id)).toHaveLength(
      4,
    );
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: ADMIN.id,
        action: 'campaigns.sample_removed',
        metadata: { name: ORG_A.name, count: 4, requests: 2 },
      }),
    ]);

    const listed = await get(CUSTOMER_A.id, '/org/campaigns');
    expect(listed.body.data.map((c: Campaign) => c.name)).toEqual(['Real campaign']);
  });

  it('does nothing harmful when there are no samples, and samples can be loaded again', async () => {
    await remove(ADMIN.id, ORG_A.id);
    const again = await remove(ADMIN.id, ORG_A.id);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ count: 0, requests: 0 });

    await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
    expect([...ctx.campaigns.values()].filter((c) => c.organization_id === ORG_A.id)).toHaveLength(
      4,
    );
  });

  it('is for admins only, and needs a real organization', async () => {
    const asOwner = await remove(CUSTOMER_A.id, ORG_A.id);
    expect(asOwner.status).toBe(403);
    expect([...ctx.campaigns.values()].filter((c) => c.organization_id === ORG_A.id)).toHaveLength(
      4,
    );
    const missing = await remove(ADMIN.id, '33333333-3333-4333-8333-333333333333');
    expect(missing.status).toBe(404);
  });
});

describe('GET /org/campaigns', () => {
  it('lists only the caller’s own organization’s campaigns', async () => {
    const res = await get(MEMBER_A.id, '/org/campaigns');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.data.every((c: Campaign) => c.organization_id === ORG_A.id)).toBe(true);
    expect(res.body.data[0]).toMatchObject({ source: 'sample', currency: 'USD' });
  });

  it('reads one campaign, and hides another organization’s as if it did not exist', async () => {
    const own = await get(CUSTOMER_A.id, `/org/campaigns/${campaignA.id}`);
    expect(own.status).toBe(200);
    expect(own.body.name).toBe('Brand search');

    const other = await get(CUSTOMER_A.id, `/org/campaigns/${campaignB.id}`);
    const missing = await get(CUSTOMER_A.id, '/org/campaigns/33333333-3333-4333-8333-333333333333');
    expect(other.status).toBe(404);
    expect(other.body).toEqual(missing.body);
  });

  it('refuses users with no organization, admins, and missing tokens', async () => {
    for (const userId of [ORPHAN_CUSTOMER.id, ADMIN.id]) {
      expect((await get(userId, '/org/campaigns')).status).toBe(403);
    }
    expect((await request(ctx.app).get('/api/v1/org/campaigns')).status).toBe(401);
  });
});

describe('POST /org/approvals', () => {
  const budgetChange = () => ({
    kind: 'campaign.set_daily_budget',
    campaign_id: campaignA.id,
    daily_budget_micros: 60_000_000,
  });

  it('holds a person’s proposal to the same rules as the AI’s', async () => {
    const propose = (body: object) =>
      post(MEMBER_A.id, '/org/approvals', { campaign_id: campaignA.id, ...body });

    // ±20% of $50: $40 to $60.
    const tooBig = await propose({
      kind: 'campaign.set_daily_budget',
      daily_budget_micros: 61_000_000,
    });
    expect(tooBig.status).toBe(409);
    expect(tooBig.body.error.message).toBe(
      'This change cannot be proposed: the change is larger than 20% of the current daily budget.',
    );
    expect(
      (await propose({ kind: 'campaign.set_daily_budget', daily_budget_micros: 39_990_000 }))
        .status,
    ).toBe(409);
    expect(
      (await propose({ kind: 'campaign.set_daily_budget', daily_budget_micros: 40_000_000 }))
        .status,
    ).toBe(201);

    // One waiting change per campaign.
    const second = await propose({ kind: 'campaign.set_status', status: 'paused' });
    expect(second.status).toBe(409);
    expect(second.body.error.message).toBe(
      'This change cannot be proposed: this campaign already has a change waiting for a decision.',
    );
  });

  it('a member can propose a budget change; the campaign is untouched until approved', async () => {
    const res = await post(MEMBER_A.id, '/org/approvals', { ...budgetChange(), note: 'Q4 push' });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      organization_id: ORG_A.id,
      campaign_id: campaignA.id,
      campaign_name: 'Brand search',
      kind: 'campaign.set_daily_budget',
      proposed: { daily_budget_micros: 60_000_000 },
      previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
      note: 'Q4 push',
      status: 'pending',
      requested_by: MEMBER_A.id,
      decided_by: null,
    });
    expect(ctx.campaigns.get(campaignA.id)?.daily_budget_micros).toBe(50_000_000);
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: MEMBER_A.id,
        action: 'approval.requested',
        target_type: 'approval',
        target_id: res.body.id,
      }),
    ]);
  });

  it('cannot propose a change to another organization’s campaign', async () => {
    const res = await post(CUSTOMER_A.id, '/org/approvals', {
      ...budgetChange(),
      campaign_id: campaignB.id,
    });
    expect(res.status).toBe(404);
    expect(ctx.approvals.size).toBe(0);
  });

  it('refuses a change that would change nothing, or one to a removed campaign', async () => {
    const same = await post(CUSTOMER_A.id, '/org/approvals', {
      kind: 'campaign.set_status',
      campaign_id: campaignA.id,
      status: 'enabled',
    });
    expect(same.status).toBe(409);

    ctx.campaigns.set(campaignA.id, { ...campaignA, status: 'removed' });
    const removed = await post(CUSTOMER_A.id, '/org/approvals', budgetChange());
    expect(removed.status).toBe(409);
    expect(ctx.approvals.size).toBe(0);
  });

  it.each([
    ['an unknown kind', { kind: 'campaign.delete' }],
    ['removing a campaign', { kind: 'campaign.set_status', status: 'removed' }],
    ['a budget of zero', { daily_budget_micros: 0 }],
    ['fractions of a cent', { daily_budget_micros: 1_000_001 }],
    ['an organization in the body', { organization_id: ORG_B.id }],
    ['a status on a budget change', { status: 'paused' }],
    ['a campaign id that is not an id', { campaign_id: 'nope' }],
  ])('rejects %s', async (_name, override) => {
    const res = await post(CUSTOMER_A.id, '/org/approvals', { ...budgetChange(), ...override });
    expect(res.status).toBe(400);
    expect(ctx.approvals.size).toBe(0);
  });
});

describe('POST /org/approvals/:id/decision', () => {
  const propose = async (userId: string, body: object) =>
    (await post(userId, '/org/approvals', body)).body.id as string;
  const proposeBudget = () =>
    propose(MEMBER_A.id, {
      kind: 'campaign.set_daily_budget',
      campaign_id: campaignA.id,
      daily_budget_micros: 60_000_000,
    });
  const decide = (userId: string, id: string, body: object) =>
    post(userId, `/org/approvals/${id}/decision`, body);

  it('refuses to apply a stored request outside the rules, even when an owner approves', async () => {
    // As a request written before the ±20% rule, or altered in the database since.
    const id = await proposeBudget();
    const stored = ctx.approvals.get(id)!;
    ctx.approvals.set(id, { ...stored, proposed: { daily_budget_micros: 150_000_000 } });
    const res = await decide(CUSTOMER_A.id, id, { decision: 'approve' });

    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe(
      'This change is outside the rules (the change is larger than 20% of the current daily budget), so it can only be rejected.',
    );
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect(ctx.campaigns.get(campaignA.id)?.daily_budget_micros).toBe(50_000_000);
    expect((await decide(CUSTOMER_A.id, id, { decision: 'reject' })).status).toBe(200);
  });

  it('an owner approving applies the change and records the decision', async () => {
    const id = await proposeBudget();
    ctx.auditEntries.length = 0;
    const res = await decide(CUSTOMER_A.id, id, { decision: 'approve', note: 'Go ahead' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'approved',
      decided_by: CUSTOMER_A.id,
      decision_note: 'Go ahead',
    });
    expect(res.body.decided_at).toEqual(expect.any(String));
    expect(ctx.campaigns.get(campaignA.id)?.daily_budget_micros).toBe(60_000_000);
    expect(ctx.auditEntries).toEqual([
      {
        organization_id: ORG_A.id,
        actor_id: CUSTOMER_A.id,
        action: 'approval.approved',
        target_type: 'approval',
        target_id: id,
        metadata: {
          kind: 'campaign.set_daily_budget',
          campaign: 'Brand search',
          proposed: { daily_budget_micros: 60_000_000 },
          note: 'Go ahead',
        },
      },
    ]);
  });

  it('approving a status change pauses or resumes the campaign', async () => {
    const pause = await propose(CUSTOMER_A.id, {
      kind: 'campaign.set_status',
      campaign_id: campaignA.id,
      status: 'paused',
    });
    const resume = await propose(MEMBER_A.id, {
      kind: 'campaign.set_status',
      campaign_id: pausedA.id,
      status: 'enabled',
    });
    await decide(CUSTOMER_A.id, pause, { decision: 'approve' });
    await decide(CUSTOMER_A.id, resume, { decision: 'approve' });

    expect(ctx.campaigns.get(campaignA.id)?.status).toBe('paused');
    expect(ctx.campaigns.get(pausedA.id)?.status).toBe('enabled');
  });

  it('rejecting leaves the campaign alone and records the decision', async () => {
    const id = await proposeBudget();
    ctx.auditEntries.length = 0;
    const res = await decide(CUSTOMER_A.id, id, { decision: 'reject' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('rejected');
    expect(ctx.campaigns.get(campaignA.id)?.daily_budget_micros).toBe(50_000_000);
    expect(ctx.auditEntries[0]).toMatchObject({ action: 'approval.rejected', target_id: id });
  });

  it('a member cannot decide, not even on their own proposal', async () => {
    const id = await proposeBudget();
    const res = await decide(MEMBER_A.id, id, { decision: 'approve' });

    expect(res.status).toBe(403);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect(ctx.campaigns.get(campaignA.id)?.daily_budget_micros).toBe(50_000_000);
  });

  it('a request can only be decided once', async () => {
    const id = await proposeBudget();
    await decide(CUSTOMER_A.id, id, { decision: 'reject' });
    const again = await decide(CUSTOMER_A.id, id, { decision: 'approve' });

    expect(again.status).toBe(409);
    expect(ctx.approvals.get(id)?.status).toBe('rejected');
    expect(ctx.campaigns.get(campaignA.id)?.daily_budget_micros).toBe(50_000_000);
  });

  it('an owner of organization B cannot decide, or even find, organization A’s request', async () => {
    const id = await proposeBudget();
    const other = await decide(CUSTOMER_B.id, id, { decision: 'approve' });
    const missing = await decide(CUSTOMER_B.id, '33333333-3333-4333-8333-333333333333', {
      decision: 'approve',
    });

    expect(other.status).toBe(404);
    expect(other.body).toEqual(missing.body);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });

  it('a request for a campaign that has gone can be rejected but not approved', async () => {
    const id = await proposeBudget();
    ctx.campaigns.set(campaignA.id, { ...campaignA, status: 'removed' });

    expect((await decide(CUSTOMER_A.id, id, { decision: 'approve' })).status).toBe(409);
    expect(ctx.approvals.get(id)?.status).toBe('pending');
    expect((await decide(CUSTOMER_A.id, id, { decision: 'reject' })).status).toBe(200);
  });

  it('rejects anything but approve or reject', async () => {
    const id = await proposeBudget();
    for (const body of [{}, { decision: 'maybe' }, { decision: 'approve', status: 'approved' }]) {
      expect((await decide(CUSTOMER_A.id, id, body)).status).toBe(400);
    }
    expect(ctx.approvals.get(id)?.status).toBe('pending');
  });
});

describe('GET /org/approvals', () => {
  it('lists only the caller’s organization, and can be narrowed to pending or decided', async () => {
    const first = (
      await post(MEMBER_A.id, '/org/approvals', {
        kind: 'campaign.set_daily_budget',
        campaign_id: campaignA.id,
        daily_budget_micros: 60_000_000,
      })
    ).body.id;
    // One waiting change per campaign: the first is decided before the next is proposed.
    await post(CUSTOMER_A.id, `/org/approvals/${first}/decision`, { decision: 'reject' });
    await post(MEMBER_A.id, '/org/approvals', {
      kind: 'campaign.set_status',
      campaign_id: campaignA.id,
      status: 'paused',
    });
    await post(CUSTOMER_B.id, '/org/approvals', {
      kind: 'campaign.set_status',
      campaign_id: campaignB.id,
      status: 'paused',
    });

    const all = await get(MEMBER_A.id, '/org/approvals');
    const pending = await get(MEMBER_A.id, '/org/approvals?state=pending');
    const decided = await get(MEMBER_A.id, '/org/approvals?state=decided');

    expect(all.body.total).toBe(2);
    expect(pending.body.data.map((a: { status: string }) => a.status)).toEqual(['pending']);
    expect(decided.body.data.map((a: { id: string }) => a.id)).toEqual([first]);
    expect((await get(CUSTOMER_B.id, '/org/approvals')).body.total).toBe(1);
    expect((await get(MEMBER_A.id, '/org/approvals?state=other')).status).toBe(400);
  });
});

describe('the admin audits, split by who acted', () => {
  // Each on its own campaign: one waiting change per campaign at a time.
  const ask = async (campaignName: string) => {
    const campaign = byName(ORG_A.id, campaignName);
    const res = await post(MEMBER_A.id, '/org/approvals', {
      kind: 'campaign.set_status',
      campaign_id: campaign.id,
      status: campaign.status === 'enabled' ? 'paused' : 'enabled',
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  it('lists admins’ and customers’ entries apart', async () => {
    await ask('Brand search');
    await post(ADMIN.id, `/admin/organizations/${ORG_B.id}/sample-campaigns`);

    const customers = await get(ADMIN.id, '/admin/audit-log?by=customers');
    const admins = await get(ADMIN.id, '/admin/audit-log?by=admins');
    const everyone = await get(ADMIN.id, '/admin/audit-log');

    expect(customers.body.data.map((e: { actor_id: string }) => e.actor_id)).toEqual([MEMBER_A.id]);
    expect(admins.body.data.map((e: { actor_id: string }) => e.actor_id)).toEqual([ADMIN.id]);
    expect(everyone.body.total).toBe(2);
    expect((await get(ADMIN.id, '/admin/audit-log?by=someone')).status).toBe(400);
  });

  it('lists what no person did: proposed without one, or applied by Autopilot', async () => {
    const byPerson = await ask('Brand search');
    const byRules = await ask('Returning customers');
    const appliedByAutopilot = await ask('Summer sale');
    ctx.approvals.set(byRules, {
      ...ctx.approvals.get(byRules)!,
      requested_by: null,
      source: 'rule',
    });
    ctx.approvals.set(appliedByAutopilot, {
      ...ctx.approvals.get(appliedByAutopilot)!,
      status: 'approved',
      decided_mode: 'autopilot',
    });

    const res = await get(ADMIN.id, '/admin/automatic-changes');

    expect(res.status).toBe(200);
    const ids = res.body.data.map((r: { id: string }) => r.id);
    expect(ids).toEqual(expect.arrayContaining([byRules, appliedByAutopilot]));
    expect(ids).not.toContain(byPerson);
    expect(res.body.total).toBe(2);
  });

  it('is for admins only', async () => {
    expect((await get(CUSTOMER_A.id, '/admin/automatic-changes')).status).toBe(403);
    expect((await get(CUSTOMER_A.id, '/admin/audit-log?by=admins')).status).toBe(403);
  });
});
