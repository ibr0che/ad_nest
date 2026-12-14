import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiClient } from '../lib/ai';
import { chatTitle } from '../services/aiChatService';
import { ADMIN, CUSTOMER_A, CUSTOMER_B, MEMBER_A, ORG_A, createTestContext } from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

const generate = vi.fn<AiClient['generate']>();
const ai = {
  provider: 'openrouter',
  local: false,
  model: 'test-model',
  generate,
} as unknown as AiClient;

const call = async (
  method: 'get' | 'post' | 'put' | 'patch' | 'delete',
  path: string,
  body?: object,
  userId: string = CUSTOMER_A.id,
) =>
  request(ctx.app)
    [method](`/api/v1${path}`)
    .set({ Authorization: await ctx.bearer(userId) })
    .send(body);

const startChat = async (message: string, folder_id?: string, userId?: string) =>
  (await call('post', '/org/ai-chats', { message, folder_id }, userId)).body.id as string;
const newFolder = async (name: string, userId?: string) =>
  (await call('post', '/org/ai-chat-folders', { name }, userId)).body.id as string;
const ask = (message: string, chat_id: string, userId?: string) =>
  call('post', '/org/approvals/ask', { message, chat_id }, userId);
const list = async (userId?: string) =>
  (await call('get', '/org/ai-chats', undefined, userId)).body;
const said = async (id: string) =>
  (await call('get', `/org/ai-chats/${id}`)).body.data.map(
    (exchange: { request: string | null }) => exchange.request,
  );

beforeEach(async () => {
  generate.mockReset();
  generate.mockImplementation(async ({ user }) => ({
    output: (user.includes('<owner_request>')
      ? { answer: 'Fine.', proposals: [] }
      : { summary: 'A review.', proposals: [] }) as never,
    model: 'test-model-1',
    usage: { input_tokens: 1, output_tokens: 1 },
  }));
  ctx = await createTestContext({ ai: { ai, now: () => new Date('2026-06-20T12:00:00Z') } });
  let tick = Date.parse('2026-06-20T12:00:00Z');
  ctx.clock.now = () => (tick += 1000);
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
  await call('post', `/admin/organizations/${ORG_A.id}/sample-campaigns`, {}, ADMIN.id);
  ctx.auditEntries.length = 0;
});

describe('chatTitle', () => {
  it('is the first line of the request', () => {
    expect(chatTitle('\n  Pause Summer sale \r\nand lower Brand search')).toBe('Pause Summer sale');
  });

  it('is cut to what the database accepts, without splitting an emoji', () => {
    const title = chatTitle('😀'.repeat(100));
    expect([...title]).toHaveLength(80);
    expect(title).toBe(`${'😀'.repeat(79)}…`);
  });
});

describe('chats', () => {
  it('keeps what is said in each chat apart, reviews included', async () => {
    const one = await startChat('first question');
    const two = await startChat('second question');
    await ask('first question', one);
    await ask('second question', two);
    await call('post', '/org/approvals/suggest', { chat_id: two });

    expect(await said(one)).toEqual(['first question']);
    expect(await said(two)).toEqual([null, 'second question']);
    const { chats } = await list();
    expect(chats.map((chat: { title: string }) => chat.title).sort()).toEqual([
      'first question',
      'second question',
    ]);
  });

  it('shares what was said with every chat and folder, this chat last', async () => {
    const one = await startChat('I never want Brand search paused', await newFolder('Brand'));
    const two = await startChat('hello there', await newFolder('Other'));
    await ask('hello there', two);
    await ask('I never want Brand search paused', one);
    await ask('why?', two);

    const { user } = generate.mock.calls.at(-1)![0];
    expect(user).toContain('"this_chat": true');
    expect(user.indexOf('I never want Brand search paused')).toBeGreaterThan(-1);
    expect(user.indexOf('I never want Brand search paused')).toBeLessThan(
      user.indexOf('hello there'),
    );
    // Each exchange is given once.
    expect(user.split('hello there')).toHaveLength(2);
  });

  it('archives and restores a chat, and writing in an archived one brings it back', async () => {
    const id = await startChat('a question');
    const archived = await call('patch', `/org/ai-chats/${id}`, { archived: true });
    expect(archived.body.archived_at).not.toBeNull();
    expect((await list()).chats).toHaveLength(1);

    const restored = await call('patch', `/org/ai-chats/${id}`, { archived: false });
    expect(restored.body.archived_at).toBeNull();

    await call('patch', `/org/ai-chats/${id}`, { archived: true });
    await ask('one more thing', id);
    expect((await list()).chats[0].archived_at).toBeNull();
    expect(ctx.auditEntries.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['ai.chat_created', 'ai.chat_archived', 'ai.chat_restored']),
    );
  });

  it('refuses a change that changes nothing, and an unknown field', async () => {
    const id = await startChat('a question');
    expect((await call('patch', `/org/ai-chats/${id}`, {})).status).toBe(400);
    expect((await call('patch', `/org/ai-chats/${id}`, { title: 'x' })).status).toBe(400);
  });
});

describe('folders', () => {
  it('holds several chats, can be renamed, and keeps its chats when deleted', async () => {
    const folder = await newFolder('  Summer  ');
    const one = await startChat('one', folder);
    const two = await startChat('two');
    await call('patch', `/org/ai-chats/${two}`, { folder_id: folder });
    await ask('one', one);

    let state = await list();
    expect(state.folders).toEqual([expect.objectContaining({ id: folder, name: 'Summer' })]);
    expect(state.chats.map((chat: { folder_id: string }) => chat.folder_id)).toEqual([
      folder,
      folder,
    ]);

    const renamed = await call('patch', `/org/ai-chat-folders/${folder}`, { name: 'Autumn' });
    expect(renamed.body.name).toBe('Autumn');

    expect((await call('delete', `/org/ai-chat-folders/${folder}`)).status).toBe(204);
    state = await list();
    expect(state.folders).toEqual([]);
    expect(state.chats.map((chat: { folder_id: null }) => chat.folder_id)).toEqual([null, null]);
    expect(await said(one)).toEqual(['one']);
    expect(ctx.auditEntries).toContainEqual(
      expect.objectContaining({ action: 'ai.folder_deleted', metadata: { name: 'Autumn' } }),
    );
  });

  it('gives each folder its own memory only while the owner has that switched on', async () => {
    const settings = (separate_folders: boolean) =>
      call('put', '/org/ai-chat/settings', { separate_folders });
    const summer = await newFolder('Summer');
    const inSummer = await startChat('summer one', summer);
    const alsoSummer = await startChat('summer two', summer);
    const inWinter = await startChat('winter one', await newFolder('Winter'));
    const loose = await startChat('loose one');
    await ask('summer one', inSummer);
    await ask('winter one', inWinter);
    await ask('loose one', loose);
    await call('post', '/org/approvals/ask', { message: 'outside any chat' });
    ctx.aiSavedChats.push({
      id: 'saved-1',
      organization_id: ORG_A.id,
      saved_by: CUSTOMER_A.id,
      created_at: '2026-06-01T10:00:00Z',
      exchanges: [{ created_at: '2026-06-01T09:00:00Z', request: 'saved one', answer: 'Noted.' }],
    });
    const all = ['summer one', 'winter one', 'loose one', 'outside any chat', 'saved one'];
    /** Which of the earlier requests the AI is given when asked something in this chat. */
    const given = async (chatId: string) => {
      await ask('What do you know so far about everything we have talked about?', chatId);
      const { user } = generate.mock.calls.at(-1)![0];
      return all.filter((text) => user.includes(text));
    };

    expect(await given(alsoSummer)).toEqual(all);

    expect((await settings(true)).body).toEqual({ separate_folders: true });
    expect((await list()).separate_folders).toBe(true);
    expect(await given(alsoSummer)).toEqual(['summer one']);
    expect(await given(inWinter)).toEqual(['winter one']);
    expect(await given(loose)).toEqual(['loose one', 'outside any chat', 'saved one']);
    // A chat that is moved takes what was said in it along.
    await call('patch', `/org/ai-chats/${inWinter}`, { folder_id: summer });
    expect(await given(alsoSummer)).toEqual(['summer one', 'winter one']);

    await settings(false);
    expect(await given(alsoSummer)).toEqual(all);
    expect(ctx.auditEntries.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['ai.folder_memory_separated', 'ai.folder_memory_shared']),
    );
  });

  it('needs a name', async () => {
    expect((await call('post', '/org/ai-chat-folders', { name: '   ' })).status).toBe(400);
  });
});

describe('who may use chats and folders', () => {
  it('reports another organization’s chats and folders as missing', async () => {
    const chat = await startChat('a private question');
    const folder = await newFolder('Private');
    await ask('a private question', chat);
    const modelCalls = generate.mock.calls.length;
    const B = CUSTOMER_B.id;

    expect(await list(B)).toEqual({
      folders: [],
      chats: [],
      remembers: false,
      separate_folders: false,
    });
    const theirs = await startChat('B question', undefined, B);
    for (const res of [
      await call('get', `/org/ai-chats/${chat}`, undefined, B),
      await call('patch', `/org/ai-chats/${chat}`, { archived: true }, B),
      await call('patch', `/org/ai-chats/${theirs}`, { folder_id: folder }, B),
      await call('post', '/org/ai-chats', { message: 'x', folder_id: folder }, B),
      await call('patch', `/org/ai-chat-folders/${folder}`, { name: 'Mine' }, B),
      await call('delete', `/org/ai-chat-folders/${folder}`, undefined, B),
      await ask('hello', chat, B),
      await call('post', '/org/approvals/suggest', { chat_id: chat }, B),
      await call('post', '/org/campaign-plans/generate', { brief: 'a campaign', chat_id: chat }, B),
    ]) {
      expect(res.status).toBe(404);
    }
    expect(generate.mock.calls).toHaveLength(modelCalls);
    expect((await list()).folders[0].name).toBe('Private');
  });

  it('is owners only', async () => {
    const chat = await startChat('a question');
    const folder = await newFolder('Folder');
    for (const userId of [MEMBER_A.id, ADMIN.id]) {
      for (const res of [
        await call('get', '/org/ai-chats', undefined, userId),
        await call('get', `/org/ai-chats/${chat}`, undefined, userId),
        await call('post', '/org/ai-chats', { message: 'x' }, userId),
        await call('patch', `/org/ai-chats/${chat}`, { archived: true }, userId),
        await call('post', '/org/ai-chat-folders', { name: 'x' }, userId),
        await call('patch', `/org/ai-chat-folders/${folder}`, { name: 'x' }, userId),
        await call('delete', `/org/ai-chat-folders/${folder}`, undefined, userId),
        await call('put', '/org/ai-chat/settings', { separate_folders: true }, userId),
      ]) {
        expect(res.status).toBe(403);
      }
    }
  });
});
