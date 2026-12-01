import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Campaign } from '@adnest/shared';
import {
  proposalRisk,
  reviewWithModel,
  type ReviewItem,
  type RiskContext,
} from '../ai/proposalReview';
import type { AcceptedProposal } from '../ai/suggestionPolicy';
import { suggestionTask } from '../ai/taskRouting';
import { EnvValidationError, parseEnv } from '../config/env';
import {
  AiError,
  createAiClientFromEnv,
  modelFor,
  resolveModels,
  selectModel,
  type AiClient,
} from '../lib/ai';
import { createOpenRouterClient } from '../lib/ai/openrouter';
import { ADMIN, CUSTOMER_A, ORG_A, createTestContext } from './helpers';

const MODELS = { routine: 'vendor/cheap', complex: 'vendor/strong', reviewer: 'vendor/checker' };

describe('selectModel', () => {
  it('picks the model for each task role', () => {
    expect(selectModel(MODELS, 'ROUTINE_ANALYSIS')).toBe('vendor/cheap');
    expect(selectModel(MODELS, 'COMPLEX_ANALYSIS')).toBe('vendor/strong');
    expect(selectModel(MODELS, 'HIGH_RISK_REVIEW')).toBe('vendor/checker');
  });

  it('uses the base model for every role that is not set', () => {
    expect(resolveModels('base/model')).toEqual({
      routine: 'base/model',
      complex: 'base/model',
      reviewer: 'base/model',
    });
    expect(resolveModels('base/model', { complex: 'vendor/strong' })).toEqual({
      routine: 'base/model',
      complex: 'vendor/strong',
      reviewer: 'base/model',
    });
  });
});

describe('OpenRouter model roles', () => {
  const schema = z.object({ ok: z.boolean() });
  const reply = () =>
    new Response(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  it('sends the model of the task, with the same routing and privacy settings', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => reply());
    const client = createOpenRouterClient({ apiKey: 'k', models: MODELS, fetch: fetchMock });
    for (const task of ['ROUTINE_ANALYSIS', 'COMPLEX_ANALYSIS', 'HIGH_RISK_REVIEW'] as const) {
      await client.generate({ system: 's', user: 'u', schema, task });
    }
    await client.generate({ system: 's', user: 'u', schema });
    const bodies = fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]!.body)));
    expect(bodies.map((body) => body.model)).toEqual([
      'vendor/cheap',
      'vendor/strong',
      'vendor/checker',
      // No task: routine.
      'vendor/cheap',
    ]);
    for (const body of bodies) {
      expect(body.provider).toEqual({
        require_parameters: true,
        data_collection: 'deny',
        zdr: true,
      });
    }
    expect(client.model).toBe('vendor/cheap');
    expect(modelFor(client, 'HIGH_RISK_REVIEW')).toBe('vendor/checker');
  });

  it('reads the roles from the environment, falling back to OPENROUTER_MODEL, then the default', () => {
    const base = {
      SUPABASE_URL: 'https://abc.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
      CORS_ORIGIN: 'http://localhost:5173',
      OPENROUTER_API_KEY: 'k',
    };
    const roles = createAiClientFromEnv(
      parseEnv({ ...base, OPENROUTER_MODEL: 'vendor/base', OPENROUTER_MODEL_COMPLEX: 'vendor/x' }),
    )!;
    expect(roles.models).toEqual({
      routine: 'vendor/base',
      complex: 'vendor/x',
      reviewer: 'vendor/base',
    });
    expect(createAiClientFromEnv(parseEnv(base))!.models).toEqual({
      routine: 'openai/gpt-oss-120b',
      complex: 'openai/gpt-oss-120b',
      reviewer: 'openai/gpt-oss-120b',
    });
    // The start-up log names the models and never the key.
    expect(roles.settings).toContain('complex vendor/x');
    expect(roles.settings).not.toContain('k;');
  });

  it('refuses a model id that is not one at start-up', () => {
    let problems: string[] = [];
    try {
      parseEnv({
        SUPABASE_URL: 'https://abc.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-key',
        CORS_ORIGIN: 'http://localhost:5173',
        OPENROUTER_MODEL_REVIEWER: 'not a model; rm -rf',
      });
    } catch (error) {
      if (error instanceof EnvValidationError) problems = error.problems;
    }
    expect(problems).toEqual([
      expect.stringMatching(/^OPENROUTER_MODEL_REVIEWER must be a model id/),
    ]);
  });
});

describe('suggestionTask', () => {
  it.each([
    'How did Campaign A perform this week?',
    'What is my CPA?',
    'Explain this campaign.',
    'Which campaign spent the most?',
    'Why is CTR down?',
    "Give me today's most important recommendation.",
  ])('keeps "%s" on the routine model', (text) => {
    expect(suggestionTask(text, 3)).toBe('ROUTINE_ANALYSIS');
  });

  it.each([
    'Build my Google Ads account.',
    'Create a complete campaign strategy.',
    'Which products should I advertise and how should I divide my budget?',
    'Analyze my entire account and tell me what needs to change.',
    'Should I change my bidding strategy?',
    'Why did performance decline across multiple campaigns?',
  ])('sends "%s" to the complex model', (text) => {
    expect(suggestionTask(text, 3)).toBe('COMPLEX_ANALYSIS');
  });

  it('reviews a large account on the complex model, a small one on the routine model', () => {
    expect(suggestionTask(null, 3)).toBe('ROUTINE_ANALYSIS');
    expect(suggestionTask(null, 11)).toBe('COMPLEX_ANALYSIS');
  });
});

const campaign = { id: 'c1', name: 'Shoes', daily_budget_micros: 50_000_000 } as Campaign;
const accepted = (over: Partial<AcceptedProposal>): AcceptedProposal => ({
  campaign,
  kind: 'campaign.set_daily_budget',
  proposed: { daily_budget_micros: 52_500_000 },
  reason: 'Strong cost per conversion.',
  evidence: [],
  ...over,
});
const wellMeasured: RiskContext = {
  recentClicks: new Map([['c1', 500]]),
  trackingStatus: 'recording',
};

describe('proposalRisk', () => {
  it('rates a 5% budget change on good data as medium', () => {
    expect(proposalRisk(accepted({}), wellMeasured)).toEqual({ level: 'MEDIUM', triggers: [] });
    // A small cut stays medium even on thin data: spend goes down.
    const cut = accepted({ proposed: { daily_budget_micros: 47_500_000 } });
    expect(proposalRisk(cut, { recentClicks: new Map(), trackingStatus: null }).level).toBe(
      'MEDIUM',
    );
  });

  it('rates large changes, pauses, launches, thin data and other platforms as high', () => {
    const risk = (over: Partial<AcceptedProposal>, context = wellMeasured) =>
      proposalRisk(accepted(over), context);
    expect(risk({ proposed: { daily_budget_micros: 70_000_000 } }).triggers).toEqual([
      'large_budget_change',
    ]);
    expect(risk({ proposed: { daily_budget_micros: 42_000_000 } }).triggers).toEqual([
      'large_budget_change',
    ]);
    expect(risk({ kind: 'campaign.set_status', proposed: { status: 'paused' } })).toEqual({
      level: 'HIGH',
      triggers: ['campaign_pause'],
    });
    expect(risk({ kind: 'campaign.set_status', proposed: { status: 'enabled' } }).triggers).toEqual(
      ['campaign_activation'],
    );
    expect(risk({}, { recentClicks: new Map([['c1', 40]]), trackingStatus: 'recording' })).toEqual({
      level: 'HIGH',
      triggers: ['thin_data'],
    });
    expect(
      risk({}, { recentClicks: wellMeasured.recentClicks, trackingStatus: 'not_set_up' }).triggers,
    ).toEqual(['no_conversion_evidence']);
    expect(
      risk({ otherPlatforms: { platforms: ['meta_ads'], owner_step: 'Cut Meta by 10%.' } })
        .triggers,
    ).toEqual(['other_platform_figures']);
  });
});

describe('reviewWithModel', () => {
  const item: ReviewItem = {
    proposal: accepted({ proposed: { daily_budget_micros: 59_000_000 } }),
    risk: { level: 'HIGH', triggers: ['large_budget_change'] },
  };
  const context = { profile: null, trackingStatus: 'recording' as const, figures: new Map() };
  const reviewer = (output: unknown | Error) => {
    const generate = vi.fn<AiClient['generate']>(async () => {
      if (output instanceof Error) throw output;
      return {
        output: output as never,
        model: 'vendor/checker',
        usage: { input_tokens: 10, output_tokens: 5 },
      };
    });
    return {
      generate,
      ai: {
        provider: 'openrouter',
        local: false,
        model: 'vendor/cheap',
        models: MODELS,
        generate,
      } as AiClient,
    };
  };
  const answer = (decision: string, requiresHumanReview: boolean) => ({
    reviews: [
      { number: 1, decision, risk: 'HIGH', reason: '  Spend rose  18%. ', requiresHumanReview },
    ],
  });

  it('makes no call when nothing is high risk', async () => {
    const { ai, generate } = reviewer(answer('AGREE', false));
    expect(await reviewWithModel(ai, [], context)).toEqual({ reviews: [], run: null });
    expect(generate).not.toHaveBeenCalled();
  });

  it('asks the reviewer role, with only the suggestion and its context', async () => {
    const { ai, generate } = reviewer(answer('AGREE', false));
    const { reviews, run } = await reviewWithModel(ai, [item], context);
    expect(generate.mock.calls[0]![0].task).toBe('HIGH_RISK_REVIEW');
    expect(generate.mock.calls[0]![0].user).toContain('large_budget_change');
    expect(reviews).toEqual([
      {
        decision: 'AGREE',
        risk: 'HIGH',
        reviewer_risk: 'HIGH',
        triggers: ['large_budget_change'],
        reason: 'Spend rose 18%.',
        requires_human_review: false,
        model: 'vendor/checker',
      },
    ]);
    expect(run).toMatchObject({
      model: 'vendor/checker',
      status: 'succeeded',
      usage: { input_tokens: 10, output_tokens: 5 },
    });
  });

  it('requires a person when the reviewer disagrees, lacks data or still wants a person', async () => {
    for (const [decision, wants] of [
      ['DISAGREE', false],
      ['INSUFFICIENT_DATA', false],
      ['AGREE', true],
    ] as const) {
      const { ai } = reviewer(answer(decision, wants));
      const { reviews } = await reviewWithModel(ai, [item], context);
      expect(reviews[0]!.requires_human_review).toBe(true);
    }
  });

  it('fails safe: a provider failure, a wrong shape or a missing answer needs a person', async () => {
    const failed = await reviewWithModel(
      reviewer(new AiError('unavailable', 'timed out')).ai,
      [item],
      context,
    );
    expect(failed.reviews[0]).toMatchObject({
      decision: 'UNAVAILABLE',
      requires_human_review: true,
      model: null,
    });
    // Recorded against the reviewer model; no other role is tried instead.
    expect(failed.run).toMatchObject({
      model: 'vendor/checker',
      status: 'failed',
      error: 'unavailable',
    });

    const wrongShape = await reviewWithModel(reviewer({ verdict: 'yes' }).ai, [item], context);
    expect(wrongShape.reviews[0]!.requires_human_review).toBe(true);
    expect(wrongShape.run).toMatchObject({ status: 'failed', error: 'invalid_output' });

    const missing = await reviewWithModel(reviewer({ reviews: [] }).ai, [item], context);
    expect(missing.reviews[0]).toMatchObject({
      decision: 'UNAVAILABLE',
      requires_human_review: true,
    });
  });
});

describe('the AI chat with model roles', () => {
  type Context = Awaited<ReturnType<typeof createTestContext>>;
  let ctx: Context;
  let brand: Campaign;
  let answer: unknown;
  let reviewerFails = false;
  const generate = vi.fn<AiClient['generate']>();
  const ai = {
    provider: 'openrouter',
    local: false,
    model: 'vendor/cheap',
    models: MODELS,
    generate,
  } as AiClient;

  const ask = async (message: string) =>
    request(ctx.app)
      .post('/api/v1/org/approvals/ask')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) })
      .send({ message });

  beforeEach(async () => {
    reviewerFails = false;
    generate.mockReset();
    generate.mockImplementation(async (input) => {
      if (input.task === 'HIGH_RISK_REVIEW' && reviewerFails) {
        throw new AiError('unavailable', 'The model did not answer');
      }
      return {
        output: answer as never,
        model: selectModel(MODELS, input.task ?? 'ROUTINE_ANALYSIS'),
        usage: { input_tokens: 100, output_tokens: 10, estimated_cost_micros: 420 },
      };
    });
    ctx = await createTestContext({ ai: { ai, now: () => new Date('2026-06-20T12:00:00Z') } });
    await request(ctx.app)
      .post(`/api/v1/admin/organizations/${ORG_A.id}/sample-campaigns`)
      .set({ Authorization: await ctx.bearer(ADMIN.id) });
    brand = [...ctx.campaigns.values()].find(
      (c) => c.organization_id === ORG_A.id && c.name === 'Brand search',
    )!;
  });

  it('answers a low-risk request with one call to the routine model', async () => {
    answer = {
      answer: 'Trimmed.',
      proposals: [
        { campaign_id: brand.id, action: 'set_daily_budget', daily_budget: 48, reason: 'Trim.' },
      ],
    };
    const res = await ask('trim Brand search a little');
    expect(res.status).toBe(200);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]![0].task).toBe('ROUTINE_ANALYSIS');
    expect([...ctx.approvals.values()][0]!.ai_review).toBeUndefined();
    // Model, tokens, the provider's own cost and the task type, on one row.
    expect(ctx.aiRuns).toEqual([
      expect.objectContaining({
        model: 'vendor/cheap',
        input_tokens: 100,
        output_tokens: 10,
        estimated_cost_micros: 420,
        task_type: 'ROUTINE_ANALYSIS',
      }),
    ]);
  });

  it('sends a strategy question to the complex model', async () => {
    answer = { answer: 'Here is a plan.', proposals: [] };
    await ask('Should I change my bidding strategy?');
    expect(generate.mock.calls[0]![0].task).toBe('COMPLEX_ANALYSIS');
    expect(ctx.aiRuns[0]).toMatchObject({ model: 'vendor/strong', task_type: 'COMPLEX_ANALYSIS' });
  });

  it('when the reviewer fails, queues the high-risk change for a person and changes nothing', async () => {
    reviewerFails = true;
    answer = {
      answer: 'Paused.',
      proposals: [{ campaign_id: brand.id, action: 'pause', daily_budget: null, reason: 'Asked.' }],
    };
    const res = await ask('pause Brand search');
    expect(res.status).toBe(200);
    expect(generate).toHaveBeenCalledTimes(2);
    const queued = [...ctx.approvals.values()][0]!;
    expect(queued.status).toBe('pending');
    expect(queued.ai_review).toMatchObject({
      decision: 'UNAVAILABLE',
      requires_human_review: true,
    });
    expect(ctx.campaigns.get(brand.id)!.status).toBe('enabled');
    expect(ctx.aiRuns.map((run) => [run.purpose, run.model, run.status, run.task_type])).toEqual([
      ['proposal_review', 'vendor/checker', 'failed', 'HIGH_RISK_REVIEW'],
      ['owner_request', 'vendor/cheap', 'succeeded', 'ROUTINE_ANALYSIS'],
    ]);
  });
});
