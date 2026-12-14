import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SAVED_EXCHANGES_FOR_AI,
  REQUEST_SYSTEM_PROMPT,
  SUGGESTION_SYSTEM_PROMPT,
  lookupText,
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

describe('what the AI remembers', () => {
  it('gives the AI what was said before, so a follow-up is understood', async () => {
    answer = { answer: 'Brand search spends the most.', proposals: [] };
    await ask('Which campaign spends the most?');
    await ask('why?');
    expect(lastPrompt().user).toContain('Which campaign spends the most?');
    expect(lastPrompt().user).toContain('Brand search spends the most.');
  });

  it('gives it with later requests and reviews, before the request itself', async () => {
    answer = { answer: 'Keep Brand search running.', proposals: [] };
    await ask('I never want Brand search paused');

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

  it('still gives the conversations saved when the page had one chat', async () => {
    ctx.aiSavedChats.push({
      id: 'saved-1',
      organization_id: ORG_A.id,
      saved_by: CUSTOMER_A.id,
      created_at: '2026-06-01T10:00:00Z',
      exchanges: [
        { created_at: '2026-06-01T09:00:00Z', request: 'a saved plan', answer: 'Noted.' },
      ],
    });
    await ask('hello');
    expect(lastPrompt().user).toContain('a saved plan');
  });

  it('never gives what one organization said to another’s AI', async () => {
    await ask('a private plan for organization A');
    await ask('hello', CUSTOMER_B.id);
    expect(lastPrompt().user).not.toContain('<saved_conversations>');
    expect(lastPrompt().user).not.toContain('a private plan');
  });
});

describe('DELETE /org/ai-chat/saved', () => {
  it('makes the AI forget everything said so far, for that organization only', async () => {
    ctx.aiSavedChats.push({
      id: 'saved-1',
      organization_id: ORG_A.id,
      saved_by: CUSTOMER_A.id,
      created_at: '2026-06-01T10:00:00Z',
      exchanges: [
        { created_at: '2026-06-01T09:00:00Z', request: 'a saved plan', answer: 'Noted.' },
      ],
    });
    await ask('A one');
    await ask('B one', CUSTOMER_B.id);

    const res = await forget();

    expect(res.status).toBe(200);
    expect(ctx.aiSavedChats).toEqual([]);
    expect((await call('get', CUSTOMER_A.id, '/org/ai-chats')).body.remembers).toBe(false);
    expect((await call('get', CUSTOMER_B.id, '/org/ai-chats')).body.remembers).toBe(true);
    expect(ctx.auditEntries).toContainEqual(
      expect.objectContaining({ action: 'ai.saved_chats_deleted', metadata: { deleted: 1 } }),
    );
    await ask('anything');
    expect(lastPrompt().user).not.toContain('<saved_conversations>');
    await ask('and for B?', CUSTOMER_B.id);
    expect(lastPrompt().user).toContain('B one');
  });
});

describe('who may make the AI forget', () => {
  it('is owners only', async () => {
    await ask('something');
    for (const userId of [MEMBER_A.id, ADMIN.id]) {
      expect((await forget(userId)).status).toBe(403);
    }
    expect(ctx.aiChatCleared.size).toBe(0);
  });

  it('needs a signed-in user', async () => {
    expect((await request(ctx.app).delete('/api/v1/org/ai-chat/saved')).status).toBe(401);
  });
});

describe('lookupText', () => {
  const chats = [
    { created_at: '', exchanges: [{ created_at: '', request: 'What is ROAS?', answer: 'x' }] },
  ];
  it('adds the previous request to a short one only', () => {
    expect(lookupText('why?', chats)).toBe('What is ROAS?\nwhy?');
    expect(lookupText('why?', [])).toBe('why?');
    const long = 'How are my campaigns doing compared with the week before this one?';
    expect(lookupText(long, chats)).toBe(long);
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
    // The newest answers are whole: a follow-up question is about them.
    expect(data[1]!.exchanges.at(-1)!.adnest_answered).toHaveLength(1000);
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
