import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalRequest, Campaign } from '@adnest/shared';
import { asksToReject } from '../ai/outcome';
import type { AiClient } from '../lib/ai';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createTestContext,
} from './helpers';

/**
 * The owner can tell the AI chat to reject waiting changes, by the number shown beside each.
 * The model only names numbers. Code decides whether anything is rejected, and nothing here
 * can approve.
 */

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
let brand: Campaign;
let summer: Campaign;
/** Three waiting requests in Org A, in the order the page lists them (newest first). */
let first: ApprovalRequest;
let second: ApprovalRequest;
let third: ApprovalRequest;
let otherOrgs: ApprovalRequest;

let answer: unknown;
const generate = vi.fn<AiClient['generate']>();
const ai = {
  provider: 'openrouter',
  local: false,
  model: 'test-model',
  generate,
} as unknown as AiClient;

const post = async (userId: string, path: string, body: unknown = {}) =>
  request(ctx.app)
    .post(`/api/v1${path}`)
    .set({ Authorization: await ctx.bearer(userId) })
    .send(body as object);
const ask = (message: string, waiting?: string[], userId: string = CUSTOMER_A.id) =>
  post(userId, '/org/approvals/ask', waiting ? { message, waiting } : { message });

const byName = (organizationId: string, name: string) =>
  [...ctx.campaigns.values()].find((c) => c.organization_id === organizationId && c.name === name)!;
const statusOf = (approval: ApprovalRequest) => ctx.approvals.get(approval.id)!.status;
/** The model says the owner asked to reject these numbers. */
const modelRejects = (...numbers: number[]) => {
  answer = { answer: 'Done, I rejected them.', proposals: [], reject: numbers };
};
const shown = () => {
  const { user } = generate.mock.calls.at(-1)![0];
  return JSON.parse(
    user.slice(user.indexOf('<account_data>') + 14, user.indexOf('</account_data>')),
  );
};

async function propose(userId: string, campaign: Campaign, dailyBudget: number) {
  const res = await post(userId, '/org/approvals', {
    campaign_id: campaign.id,
    kind: 'campaign.set_daily_budget',
    daily_budget_micros: dailyBudget * 1_000_000,
  });
  expect(res.status).toBe(201);
  return res.body as ApprovalRequest;
}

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
  brand = byName(ORG_A.id, 'Brand search'); // $50 a day
  summer = byName(ORG_A.id, 'Summer sale'); // $120 a day
  // Created oldest to newest; the page lists newest first, so `first` is number 1.
  third = await propose(MEMBER_A.id, brand, 55);
  second = await propose(MEMBER_A.id, summer, 110);
  first = await propose(MEMBER_A.id, byName(ORG_A.id, 'Returning customers'), 33);
  otherOrgs = await propose(CUSTOMER_B.id, byName(ORG_B.id, 'Brand search'), 55);
  ctx.auditEntries.length = 0;
  answer = { answer: 'Nothing to change.', proposals: [] };
});

describe('rejecting waiting changes through the AI chat', () => {
  it('rejects the numbers the owner named, as that owner, and says so in our words', async () => {
    modelRejects(1, 3);
    const res = await ask('reject 1 and 3', [first.id, second.id, third.id]);

    expect(res.status).toBe(200);
    expect(statusOf(first)).toBe('rejected');
    expect(statusOf(second)).toBe('pending');
    expect(statusOf(third)).toBe('rejected');
    expect(ctx.approvals.get(first.id)!.decided_by).toBe(CUSTOMER_A.id);
    expect(res.body.rejected.map((r: ApprovalRequest) => r.id)).toEqual([first.id, third.id]);
    // Written from what was really rejected, not the model's "Done".
    expect(res.body.answer).toBe(
      'Rejected, as you asked:\n' +
        '- 1. Change the daily budget of Returning customers from $30.00 to $33.00\n' +
        '- 3. Change the daily budget of Brand search from $50.00 to $55.00',
    );
    // Each rejection is in the activity log under the owner's name, like the Reject button.
    expect(
      ctx.auditEntries.filter((e) => e.action === 'approval.rejected').map((e) => e.actor_id),
    ).toEqual([CUSTOMER_A.id, CUSTOMER_A.id]);
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'ai.request_sent',
      metadata: expect.objectContaining({ rejected: 2 }),
    });
    // Nothing was applied to any campaign.
    expect(ctx.campaigns.get(brand.id)!.daily_budget_micros).toBe(50_000_000);
  });

  it('rejects every waiting change when asked for all of them', async () => {
    modelRejects(1, 2, 3);
    const res = await ask('decline all of them', [first.id, second.id, third.id]);

    expect(res.body.rejected).toHaveLength(3);
    expect([first, second, third].map(statusOf)).toEqual(['rejected', 'rejected', 'rejected']);
  });

  it('numbers them as the server lists them when the page sent no order', async () => {
    modelRejects(1);
    await ask('reject number 1');

    // Newest first, like the page.
    expect(statusOf(first)).toBe('rejected');
    expect(statusOf(second)).toBe('pending');
  });

  it('keeps the numbers the owner sees when the page listed them in its own order', async () => {
    modelRejects(1);
    await ask('reject number 1', [third.id, first.id, second.id]);

    expect(statusOf(third)).toBe('rejected');
    expect(statusOf(first)).toBe('pending');
  });

  it('keeps a number in place after an earlier one was decided elsewhere', async () => {
    await post(CUSTOMER_A.id, `/org/approvals/${first.id}/decision`, { decision: 'reject' });
    modelRejects(2);
    // The page still shows three, as it did before the first was decided.
    const res = await ask('reject 2', [first.id, second.id, third.id]);

    expect(statusOf(second)).toBe('rejected');
    expect(statusOf(third)).toBe('pending');
    expect(res.body.answer).toMatch(/^Rejected, as you asked:\n- 2\. /);
  });

  it('rejects nothing when the owner only asked a question, whatever the model says', async () => {
    modelRejects(1, 2, 3);
    const res = await ask('which of these should I approve?', [first.id, second.id, third.id]);

    expect([first, second, third].map(statusOf)).toEqual(['pending', 'pending', 'pending']);
    expect(res.body.rejected).toEqual([]);
    // The model's "Done, I rejected them." is not shown.
    expect(res.body.answer).toMatch(/^Not rejected:\n- nothing was rejected/);
    expect(res.body.answer).not.toContain('Done');
  });

  it('says which numbers are not in the list, and still rejects the ones that are', async () => {
    modelRejects(2, 9, 2.5, -1);
    const res = await ask('reject 2 and 9', [first.id, second.id, third.id]);

    expect(statusOf(second)).toBe('rejected');
    expect(res.body.answer).toBe(
      'Rejected, as you asked:\n' +
        '- 2. Change the daily budget of Summer sale from $120.00 to $110.00\n' +
        'Not rejected:\n' +
        '- number 9 is not in the waiting list\n' +
        '- number -1 is not in the waiting list',
    );
  });

  it("cannot reach another organization's waiting change, even by its id", async () => {
    modelRejects(1);
    const res = await ask('reject 1', [otherOrgs.id]);

    expect(statusOf(otherOrgs)).toBe('pending');
    // The foreign id is ignored; number 1 is not a waiting change of this organization.
    expect(res.body.rejected).toEqual([]);
    expect([first, second, third].map(statusOf)).toEqual(['pending', 'pending', 'pending']);
  });

  it('can never approve: asking for it changes nothing', async () => {
    answer = {
      answer: 'You need to press Approve on the page yourself.',
      proposals: [],
      reject: [],
      approve: [1, 2, 3],
    };
    const res = await ask('approve all of them', [first.id, second.id, third.id]);

    expect([first, second, third].map(statusOf)).toEqual(['pending', 'pending', 'pending']);
    expect(ctx.campaigns.get(summer.id)!.daily_budget_micros).toBe(120_000_000);
    expect(res.body.answer).toBe('You need to press Approve on the page yourself.');
  });

  it('frees the campaign for a new proposal in the same request', async () => {
    answer = {
      answer: 'Done.',
      reject: [2],
      proposals: [
        {
          campaign_id: summer.id,
          action: 'set_daily_budget',
          daily_budget: 108,
          reason: 'You asked for a 10% cut instead.',
        },
      ],
    };
    const res = await ask('reject 2 and lower Summer sale by 10% instead', [
      first.id,
      second.id,
      third.id,
    ]);

    expect(statusOf(second)).toBe('rejected');
    expect(res.body.created).toHaveLength(1);
    expect(res.body.answer).toBe(
      'Rejected, as you asked:\n' +
        '- 2. Change the daily budget of Summer sale from $120.00 to $110.00\n' +
        'Nothing has changed yet. Waiting for your approval:\n' +
        '- Change the daily budget of Summer sale from $120.00 to $108.00',
    );
  });

  it('shows the model the waiting changes by number, never by id', async () => {
    await ask('what is waiting?', [first.id, second.id, third.id]);

    expect(shown().waiting_for_decision).toEqual([
      expect.objectContaining({
        number: 1,
        change: 'Change the daily budget of Returning customers from $30.00 to $33.00',
        proposed_by: 'a team member',
      }),
      expect.objectContaining({ number: 2, campaign: 'Summer sale' }),
      expect.objectContaining({ number: 3, campaign: 'Brand search' }),
    ]);
    const { user } = generate.mock.calls.at(-1)![0];
    for (const approval of [first, second, third, otherOrgs]) {
      expect(user).not.toContain(approval.id);
    }
  });

  it('does not let a review of every campaign reject anything', async () => {
    answer = { summary: 'All fine.', proposals: [], reject: [1, 2, 3] };
    const res = await post(CUSTOMER_A.id, '/org/approvals/suggest');

    expect(res.status).toBe(200);
    expect([first, second, third].map(statusOf)).toEqual(['pending', 'pending', 'pending']);
    // A review is not shown the numbered list at all.
    expect(shown().waiting_for_decision).toBeUndefined();
  });

  it('refuses a member, who cannot use the chat or decide', async () => {
    modelRejects(1);
    const res = await ask('reject 1', [first.id], MEMBER_A.id);

    expect(res.status).toBe(403);
    expect(statusOf(first)).toBe('pending');
    expect(generate).not.toHaveBeenCalled();
  });

  it('refuses a list of waiting ids that is not a list of ids', async () => {
    const res = await ask('reject 1', ['not-an-id']);
    expect(res.status).toBe(400);
  });
});

describe('asksToReject', () => {
  it.each([
    'reject 2',
    'Reject all of them',
    'please decline number 3',
    'dismiss the keyword ones',
    'get rid of 1 and 4',
    'remove everything that is waiting',
    'turn down the budget change',
    'cancel number 5',
  ])('hears a rejection in "%s"', (message) => {
    expect(asksToReject(message)).toBe(true);
  });

  it.each([
    'which of these should I approve?',
    'what is number 4?',
    'approve all',
    'lower the Summer sale budget by 10%',
    'how are my campaigns doing',
    'add the negative keyword jobs',
  ])('hears none in "%s"', (message) => {
    expect(asksToReject(message)).toBe(false);
  });
});
