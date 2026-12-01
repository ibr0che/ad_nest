import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Campaign } from '@adnest/shared';
import {
  AI_CONTEXT_RETENTION_DAYS,
  AI_PROMPT_VERSION,
  recordingAiRuns,
} from '../billing/aiContextRecording';
import { REQUEST_SYSTEM_PROMPT } from '../ai/suggestionPrompt';
import { AiError, type AiClient } from '../lib/ai';
import { createWorker } from '../worker/runner';
import { ADMIN, CUSTOMER_A, ORG_A, ORG_B, createFakeRepos, createTestContext } from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
let summer: Campaign;

let answer: unknown;
const generate = vi.fn<AiClient['generate']>();
const ai = { provider: 'test', local: false, model: 'test-model', generate } as unknown as AiClient;

const call = async (method: 'get' | 'post' | 'put', userId: string, path: string, body?: object) =>
  request(ctx.app)
    [method](`/api/v1${path}`)
    .set({ Authorization: await ctx.bearer(userId) })
    .send(body);
const ask = (message: string) => call('post', CUSTOMER_A.id, '/org/approvals/ask', { message });

async function setup(aiContextRecording?: boolean) {
  generate.mockReset();
  generate.mockImplementation(async () => ({
    output: answer as never,
    model: 'test-model-1',
    usage: { input_tokens: 900, output_tokens: 120 },
  }));
  ctx = await createTestContext({
    ai: { ai, now: () => new Date('2026-06-20T12:00:00Z') },
    aiContextRecording,
  });
  await call('post', ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
  summer = [...ctx.campaigns.values()].find(
    (c) => c.organization_id === ORG_A.id && c.name === 'Summer sale',
  )!;
  ctx.auditEntries.length = 0;
  answer = { answer: 'All looks fine.', proposals: [] };
}

describe('AI context recording', () => {
  beforeEach(() => setup(true));

  it('saves nothing when the server does not record contexts (the default)', async () => {
    await setup();
    expect((await ask('how is my account doing?')).status).toBe(200);

    expect(ctx.aiRuns).toHaveLength(1);
    expect(ctx.aiContexts).toEqual([]);
  });

  it('saves the prompt and the raw answer under the run, and never in ai_runs', async () => {
    expect((await ask('how is my account doing?')).status).toBe(200);

    expect(ctx.aiContexts).toHaveLength(1);
    const [context] = ctx.aiContexts;
    const sent = generate.mock.calls[0]![0];
    expect(context).toMatchObject({
      organization_id: ORG_A.id,
      purpose: 'owner_request',
      prompt_version: AI_PROMPT_VERSION,
      system_prompt: REQUEST_SYSTEM_PROMPT,
      user_message: sent.user,
      output: { answer: 'All looks fine.', proposals: [] },
    });
    expect(context!.user_message).toContain('<account_data>');
    expect(context!.user_message).toContain('how is my account doing?');
    const run = ctx.aiRuns.find((r) => r.id === context!.ai_run_id);
    expect(run).toMatchObject({ purpose: 'owner_request', status: 'succeeded' });
    expect(run).not.toHaveProperty('context');
  });

  it('links each AI proposal to the run that made it, and records the second check too', async () => {
    answer = {
      answer: 'Pausing it.',
      proposals: [
        {
          campaign_id: summer.id,
          action: 'pause',
          daily_budget: null,
          reason: 'You asked to pause it.',
        },
      ],
    };
    const res = await ask('pause Summer sale');
    expect(res.status).toBe(200);
    expect(res.body.created).toHaveLength(1);

    const proposal = ctx.approvals.get(res.body.created[0].id) as { ai_run_id?: string };
    const main = ctx.aiContexts.find((c) => c.purpose === 'owner_request')!;
    expect(proposal.ai_run_id).toBe(main.ai_run_id);
    // A high-risk change gets the reviewer's call, recorded the same way.
    const review = ctx.aiContexts.find((c) => c.purpose === 'proposal_review');
    expect(review?.user_message).toContain('Summer sale');
    expect(ctx.aiRuns.find((r) => r.id === review!.ai_run_id)?.purpose).toBe('proposal_review');
  });

  it('records what was sent when the provider gives no answer', async () => {
    generate.mockRejectedValueOnce(new AiError('unavailable', 'down'));
    expect((await ask('how is my account doing?')).status).toBe(409);

    expect(ctx.aiContexts).toEqual([
      expect.objectContaining({ purpose: 'owner_request', output: null }),
    ]);
    expect(ctx.aiRuns[0]).toMatchObject({ status: 'failed', error: 'unavailable' });
  });

  it('saves nothing for an organization an admin opted out', async () => {
    ctx.aiContextOptOuts.add(ORG_A.id);
    expect((await ask('how is my account doing?')).status).toBe(200);

    expect(ctx.aiRuns).toHaveLength(1);
    expect(ctx.aiContexts).toEqual([]);
  });

  it('never fails the AI call when the context cannot be saved', async () => {
    vi.spyOn(ctx.repos.aiContexts, 'insert').mockRejectedValueOnce(new Error('db down'));
    const res = await ask('how is my account doing?');

    expect(res.status).toBe(200);
    expect(res.body.answer).toBe('All looks fine.');
    expect(ctx.aiRuns).toHaveLength(1);
  });
});

describe('the recording wrapper (unit)', () => {
  const run = {
    organization_id: ORG_A.id,
    requested_by: null,
    purpose: 'owner_request',
    model: 'm',
    status: 'succeeded' as const,
    input_tokens: 1,
    output_tokens: 1,
    proposals_created: 0,
    proposals_skipped: 0,
    summary: null,
    skipped: [],
    error: null,
    context: { system: 'S', user: 'U', output: { a: 1 } },
  };
  const logger = { warn: vi.fn() };

  it('treats a failed opt-out check as opted out, so nothing is stored', async () => {
    const { repos } = createFakeRepos();
    vi.spyOn(repos.aiContexts, 'isOptedOut').mockRejectedValueOnce(new Error('db down'));
    const insert = vi.spyOn(repos.aiContexts, 'insert');
    const runs = recordingAiRuns(repos.aiRuns, repos.aiContexts, { enabled: true, logger });
    await runs.insert(run);

    expect(insert).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('keeps an id the service chose', async () => {
    const fakes = createFakeRepos();
    const runs = recordingAiRuns(fakes.repos.aiRuns, fakes.repos.aiContexts, {
      enabled: true,
      logger,
    });
    await runs.insert({ ...run, id: 'chosen-id' });

    expect(fakes.aiRuns[0]?.id).toBe('chosen-id');
    expect(fakes.aiContexts[0]).toMatchObject({ ai_run_id: 'chosen-id', system_prompt: 'S' });
  });
});

describe('the admin switch', () => {
  beforeEach(() => setup(true));
  const path = `/admin/organizations/${ORG_A.id}/ai-context-recording`;

  it('shows and changes whether an organization is recorded, audited', async () => {
    expect((await call('get', ADMIN.id, path)).body).toEqual({
      server_enabled: true,
      opted_out: false,
      recording: true,
    });

    const res = await call('put', ADMIN.id, path, { opted_out: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ server_enabled: true, opted_out: true, recording: false });
    expect(ctx.aiContextOptOuts.has(ORG_A.id)).toBe(true);
    expect(ctx.aiContextOptOuts.has(ORG_B.id)).toBe(false);
    expect(ctx.auditEntries).toEqual([
      expect.objectContaining({
        organization_id: ORG_A.id,
        actor_id: ADMIN.id,
        action: 'ai_context_recording.updated',
        metadata: { opted_out: true },
      }),
    ]);

    // Saving the same value again changes and audits nothing.
    await call('put', ADMIN.id, path, { opted_out: true });
    expect(ctx.auditEntries).toHaveLength(1);
  });

  it('says recording is off for everyone when the server does not record', async () => {
    await setup(false);
    expect((await call('get', ADMIN.id, path)).body).toEqual({
      server_enabled: false,
      opted_out: false,
      recording: false,
    });
  });

  it('is for admins only, and 404s an unknown organization', async () => {
    expect((await call('get', CUSTOMER_A.id, path)).status).toBe(403);
    expect((await call('put', CUSTOMER_A.id, path, { opted_out: true })).status).toBe(403);
    const unknown =
      '/admin/organizations/00000000-0000-4000-8000-000000000999/ai-context-recording';
    expect((await call('get', ADMIN.id, unknown)).status).toBe(404);
    expect((await call('put', ADMIN.id, path, { opted_out: 'yes' })).status).toBe(400);
  });
});

describe('the worker’s housekeeping', () => {
  beforeEach(() => setup(true));

  it('removes contexts older than the retention period and keeps the rest', async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const now = Date.parse('2027-12-01T00:00:00Z');
    ctx.clock.now = () => now - (AI_CONTEXT_RETENTION_DAYS + 1) * DAY;
    await ask('an old question');
    ctx.clock.now = () => now - 10 * DAY;
    await ask('a recent question');
    expect(ctx.aiContexts).toHaveLength(2);

    await createWorker({
      repos: ctx.repos,
      logger: pino({ level: 'silent' }),
      handlers: {},
      now: () => now,
    }).housekeeping();

    expect(ctx.aiContexts).toHaveLength(1);
    expect(ctx.aiContexts[0]!.user_message).toContain('a recent question');
  });
});
