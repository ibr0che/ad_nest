import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SAVED_EXCHANGES_FOR_AI,
  REQUEST_SYSTEM_PROMPT,
  SUGGESTION_SYSTEM_PROMPT,
  savedChatsBlock,
} from '../ai/suggestionPrompt';
import type { AiClient } from '../lib/ai';
import type { AiSavedChat } from '../repositories/types';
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

/** What the fake model answers with next. */
let answer: unknown;
const generate = vi.fn<AiClient['generate']>();
const ai = {
  provider: 'openrouter',
  local: false,
  model: 'test-model',
  generate,
} as unknown as AiClient;

const call = async (method: 'get' | 'post' | 'delete', userId: string, path: string, body = {}) =>
  request(ctx.app)
    [method](`/api/v1${path}`)
    .set({ Authorization: await ctx.bearer(userId) })
    .send(body);
const ask = (message: string, userId: string = CUSTOMER_A.id) =>
  call('post', userId, '/org/approvals/ask', { message });
const conversation = (userId: string = CUSTOMER_A.id) => call('get', userId, '/org/approvals/ask');
const save = (userId: string = CUSTOMER_A.id) => call('post', userId, '/org/ai-chat/save');
const clear = (userId: string = CUSTOMER_A.id) => call('post', userId, '/org/ai-chat/clear');
const forget = (userId: string = CUSTOMER_A.id) => call('delete', userId, '/org/ai-chat/saved');

/** The message the model was given on its last call. */
const lastPrompt = () => generate.mock.calls.at(-1)![0];

beforeEach(async () => {
  generate.mockReset();
  generate.mockImplementation(async () => ({
    output: answer as never,
    model: 'test-model-1',
    usage: { input_tokens: 900, output_tokens: 120 },
  }));
  // The service's clock is behind the database's, which moves on a second at every write,
  // so each run is clearly before or after the moment the chat was cleared.
  ctx = await createTestContext({ ai: { ai, now: () => new Date('2026-06-20T12:00:00Z') } });
  let tick = Date.parse('2026-06-20T12:00:00Z');
  ctx.clock.now = () => (tick += 1000);
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  await call('post', ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
  await call('post', ADMIN.id, `/admin/organizations/${ORG_B.id}/sample-campaigns`);
  ctx.auditEntries.length = 0;
  answer = { answer: 'Nothing to change.', proposals: [] };
});

describe('POST /org/ai-chat/save', () => {
  it('saves the chat, oldest first, with reviews, and clears it for the organization', async () => {
    answer = { answer: 'First answer.', proposals: [] };
    await ask('first question');
    answer = { summary: 'A review.', proposals: [] };
    await call('post', CUSTOMER_A.id, '/org/approvals/suggest');
    answer = { answer: 'Second answer.', proposals: [] };
    await ask('second question');

    const res = await save();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ saved_exchanges: 3, saved_chats: 1 });
    expect(ctx.aiSavedChats).toHaveLength(1);
    expect(ctx.aiSavedChats[0]).toMatchObject({
      organization_id: ORG_A.id,
      saved_by: CUSTOMER_A.id,
      exchanges: [
        { request: 'first question', answer: 'First answer.' },
        { request: null, answer: 'A review.' },
        { request: 'second question', answer: 'Second answer.' },
      ],
    });

    const after = await conversation();
    expect(after.body).toMatchObject({ data: [], saved_chats: 1 });
    expect(after.body.cleared_at).toBe(res.body.cleared_at);
    // The review is no longer shown either.
    expect((await call('get', CUSTOMER_A.id, '/org/approvals/suggest')).body.last_review).toBe(
      null,
    );
    expect(ctx.auditEntries).toContainEqual(
      expect.objectContaining({
        action: 'ai.chat_saved',
        actor_id: CUSTOMER_A.id,
        organization_id: ORG_A.id,
        metadata: { exchanges: 3 },
      }),
    );
  });

  it('refuses when there is nothing to save, and saves nothing', async () => {
    const res = await save();
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/nothing in the chat to save/i);
    expect(ctx.aiSavedChats).toHaveLength(0);
  });

  it('saves only what came after the last save', async () => {
    await ask('old question');
    await save();
    await ask('new question');

    expect((await conversation()).body.data).toEqual([
      expect.objectContaining({ request: 'new question' }),
    ]);
    await save();
    expect(ctx.aiSavedChats.map((chat) => chat.exchanges.map((e) => e.request))).toEqual([
      ['old question'],
      ['new question'],
    ]);
  });

  it('saves what the chat shows: the newest 10 questions and the latest review', async () => {
    const run = (purpose: string, text: string, request?: string) =>
      ctx.aiRuns.push({
        organization_id: ORG_A.id,
        requested_by: CUSTOMER_A.id,
        purpose,
        ...(request === undefined ? {} : { request }),
        model: 'm',
        status: 'succeeded',
        input_tokens: 1,
        output_tokens: 1,
        proposals_created: 0,
        proposals_skipped: 0,
        summary: text,
        skipped: [],
        error: null,
        created_at: new Date(ctx.clock.now()).toISOString(),
      });
    run('suggest_changes', 'An older review.');
    for (let i = 1; i <= 8; i += 1) run('owner_request', `answer ${i}`, `question ${i}`);
    run('suggest_changes', 'The latest review.');
    for (let i = 9; i <= 15; i += 1) run('owner_request', `answer ${i}`, `question ${i}`);

    // The chat shows the same ten questions and the latest review.
    expect((await conversation()).body.data).toHaveLength(10);

    const res = await save();
    expect(res.body.saved_exchanges).toBe(11);
    expect(ctx.aiSavedChats[0]!.exchanges.map((e) => e.request ?? e.answer)).toEqual([
      'question 6',
      'question 7',
      'question 8',
      'The latest review.',
      'question 9',
      'question 10',
      'question 11',
      'question 12',
      'question 13',
      'question 14',
      'question 15',
    ]);
    // Everything older is cleared from the chat too, and not saved.
    expect((await conversation()).body.data).toEqual([]);
    expect((await save()).status).toBe(409);
  });

  it('gives the saved chats to the AI with later requests and reviews', async () => {
    answer = { answer: 'Keep Brand search running.', proposals: [] };
    await ask('I never want Brand search paused');
    await save();

    answer = { answer: 'Fine.', proposals: [] };
    await ask('what should I change?');
    expect(lastPrompt().system).toBe(REQUEST_SYSTEM_PROMPT);
    expect(lastPrompt().user).toContain('<saved_conversations>');
    expect(lastPrompt().user).toContain('I never want Brand search paused');
    expect(lastPrompt().user).toContain('Keep Brand search running.');
    // The owner's request now comes after the history, in its own tags.
    expect(lastPrompt().user.indexOf('<saved_conversations>')).toBeLessThan(
      lastPrompt().user.indexOf('<owner_request>'),
    );

    answer = { summary: 'A review.', proposals: [] };
    await call('post', CUSTOMER_A.id, '/org/approvals/suggest');
    expect(lastPrompt().system).toBe(SUGGESTION_SYSTEM_PROMPT);
    expect(lastPrompt().user).toContain('I never want Brand search paused');
  });

  it('never gives one organization’s saved chats to another’s AI', async () => {
    await ask('a private plan for organization A');
    await save();
    await ask('hello', CUSTOMER_B.id);
    expect(lastPrompt().user).not.toContain('<saved_conversations>');
    expect(lastPrompt().user).not.toContain('a private plan');
  });
});

describe('POST /org/ai-chat/clear', () => {
  it('clears the chat without saving it, and the AI does not remember it', async () => {
    await ask('a question to forget');

    const res = await clear();

    expect(res.status).toBe(200);
    expect(typeof res.body.cleared_at).toBe('string');
    expect((await conversation()).body).toMatchObject({ data: [], saved_chats: 0 });
    expect(ctx.aiSavedChats).toHaveLength(0);
    // AdNest's own record of the run is kept.
    expect(ctx.aiRuns.some((run) => run.request === 'a question to forget')).toBe(true);
    expect(ctx.auditEntries).toContainEqual(
      expect.objectContaining({ action: 'ai.chat_cleared', actor_id: CUSTOMER_A.id }),
    );

    await ask('next question');
    expect(lastPrompt().user).not.toContain('a question to forget');
    expect((await conversation()).body.data).toEqual([
      expect.objectContaining({ request: 'next question' }),
    ]);
  });

  it('leaves another organization’s chat alone', async () => {
    await ask('B’s question', CUSTOMER_B.id);
    await clear(CUSTOMER_A.id);
    expect((await conversation(CUSTOMER_B.id)).body.data).toEqual([
      expect.objectContaining({ request: 'B’s question' }),
    ]);
  });
});

describe('DELETE /org/ai-chat/saved', () => {
  it('deletes the organization’s saved chats, and only theirs', async () => {
    await ask('A one');
    await save();
    await ask('B one', CUSTOMER_B.id);
    await save(CUSTOMER_B.id);

    const res = await forget();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: 1 });
    expect(ctx.aiSavedChats.map((chat) => chat.organization_id)).toEqual([ORG_B.id]);
    expect((await conversation()).body.saved_chats).toBe(0);
    expect(ctx.auditEntries).toContainEqual(
      expect.objectContaining({ action: 'ai.saved_chats_deleted', metadata: { deleted: 1 } }),
    );
    await ask('anything');
    expect(lastPrompt().user).not.toContain('<saved_conversations>');
  });
});

describe('who may save, clear and forget', () => {
  it('is owners only', async () => {
    await ask('something');
    for (const userId of [MEMBER_A.id, ADMIN.id]) {
      expect((await save(userId)).status).toBe(403);
      expect((await clear(userId)).status).toBe(403);
      expect((await forget(userId)).status).toBe(403);
    }
    expect(ctx.aiSavedChats).toHaveLength(0);
    expect(ctx.aiChatCleared.size).toBe(0);
  });

  it('needs a signed-in user', async () => {
    expect((await request(ctx.app).post('/api/v1/org/ai-chat/save')).status).toBe(401);
    expect((await request(ctx.app).post('/api/v1/org/ai-chat/clear')).status).toBe(401);
    expect((await request(ctx.app).delete('/api/v1/org/ai-chat/saved')).status).toBe(401);
  });
});

describe('savedChatsBlock', () => {
  const chat = (created: string, count: number, answerText = 'ok'): AiSavedChat => ({
    id: created,
    organization_id: ORG_A.id,
    saved_by: CUSTOMER_A.id,
    created_at: `${created}T10:00:00Z`,
    exchanges: Array.from({ length: count }, (_, i) => ({
      created_at: `${created}T09:00:00Z`,
      request: `${created} question ${i + 1}`,
      answer: answerText,
    })),
  });

  it('is empty without saved chats', () => {
    expect(savedChatsBlock([])).toBe('');
    expect(savedChatsBlock(undefined)).toBe('');
  });

  it('gives the newest messages across chats, oldest first, with long answers shortened', () => {
    // Newest chat first, as the repository lists them.
    const block = savedChatsBlock([
      chat('2026-06-03', 15, 'x'.repeat(1000)),
      chat('2026-06-02', 15),
      chat('2026-06-01', 15),
    ]);
    const data = JSON.parse(
      block.replace('<saved_conversations>', '').replace('</saved_conversations>', ''),
    ) as Array<{
      saved_on: string;
      exchanges: Array<{ owner_asked: string; adnest_answered: string }>;
    }>;
    expect(data.map((c) => c.saved_on)).toEqual(['2026-06-02', '2026-06-03']);
    expect(data.flatMap((c) => c.exchanges)).toHaveLength(MAX_SAVED_EXCHANGES_FOR_AI);
    expect(data[0]!.exchanges[0]!.owner_asked).toBe('2026-06-02 question 11');
    expect(data[1]!.exchanges[0]!.adnest_answered.length).toBeLessThanOrEqual(401);
  });

  it('names a review of every campaign as such', () => {
    const block = savedChatsBlock([
      {
        ...chat('2026-06-01', 1),
        exchanges: [{ created_at: '2026-06-01', request: null, answer: 'A review.' }],
      },
    ]);
    expect(block).toContain('Review all my campaigns');
  });
});
