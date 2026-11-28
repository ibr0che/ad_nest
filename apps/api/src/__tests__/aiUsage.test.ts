import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { summarizeAiUsage, type AiRunFacts } from '../metrics/aiUsage';
import { ADMIN, CUSTOMER_A, ORG_A, ORG_B, createTestContext } from './helpers';

const run = (overrides: Partial<AiRunFacts> = {}): AiRunFacts => ({
  organization_id: ORG_A.id,
  model: 'openai/gpt-oss-120b',
  status: 'succeeded',
  input_tokens: 1000,
  output_tokens: 200,
  proposals_skipped: 0,
  error: null,
  duration_ms: 5000,
  ...overrides,
});
const PERIOD = { from: '2026-10-29', to: '2026-11-28', days: 30 };

describe('AI usage (pure)', () => {
  it('counts runs, failures, tokens and response times, by model and organization', () => {
    const usage = summarizeAiUsage({
      runs: [
        run({ duration_ms: 1000 }),
        run({ duration_ms: 3000, proposals_skipped: 2 }),
        run({ duration_ms: 9000, organization_id: ORG_B.id, input_tokens: 5000 }),
        run({
          status: 'failed',
          error: 'unavailable',
          input_tokens: 0,
          output_tokens: 0,
          model: 'qwen2.5:7b',
          duration_ms: 30000,
        }),
        // Recorded before durations were.
        run({ duration_ms: null }),
      ],
      proposals: [],
      period: PERIOD,
      organizationNames: new Map([[ORG_A.id, 'Shop A']]),
    });

    expect(usage.runs).toEqual({ total: 5, succeeded: 4, failed: 1, failure_rate_pct: 20 });
    expect(usage.failures).toEqual([{ reason: 'unavailable', count: 1 }]);
    expect(usage.tokens).toEqual({ input: 8000, output: 800 });
    expect(usage.timed_runs).toBe(4);
    expect(usage.duration_ms).toEqual({ median: 3000, p95: 30000, max: 30000 });
    expect(usage.proposals_refused_by_policy).toBe(2);
    expect(usage.by_model.map((m) => [m.model, m.runs, m.failed, m.median_ms])).toEqual([
      ['openai/gpt-oss-120b', 4, 0, 3000],
      ['qwen2.5:7b', 1, 1, 30000],
    ]);
    expect(usage.by_organization).toEqual([
      { organization_id: ORG_B.id, name: null, runs: 1, failed: 0, tokens: 5200 },
      { organization_id: ORG_A.id, name: 'Shop A', runs: 4, failed: 1, tokens: 3600 },
    ]);
  });

  it('works out how often owners approve the AI’s and the rules’ proposals', () => {
    const usage = summarizeAiUsage({
      runs: [],
      proposals: [
        { source: 'ai', status: 'approved' },
        { source: 'ai', status: 'rejected' },
        { source: 'ai', status: 'rejected' },
        { source: 'ai', status: 'pending' },
        { source: 'rule', status: 'pending' },
      ],
      period: PERIOD,
      organizationNames: new Map(),
    });
    expect(usage.proposals.ai).toEqual({
      created: 4,
      approved: 1,
      rejected: 2,
      waiting: 1,
      approval_rate_pct: 33.3,
    });
    // Nothing decided yet: no rate, not 0%.
    expect(usage.proposals.rule.approval_rate_pct).toBeNull();
    expect(usage.runs.failure_rate_pct).toBeNull();
    expect(usage.duration_ms).toEqual({ median: null, p95: null, max: null });
  });
});

describe('GET /admin/ai-usage', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  const get = async (userId: string, query = '') =>
    request(ctx.app)
      .get(`/api/v1/admin/ai-usage${query}`)
      .set({ Authorization: await ctx.bearer(userId) });

  beforeEach(async () => {
    ctx = await createTestContext();
  });

  it('gives an admin every organization’s usage over the chosen period', async () => {
    await ctx.repos.aiRuns.insert({
      organization_id: ORG_A.id,
      requested_by: CUSTOMER_A.id,
      purpose: 'suggest_changes',
      model: 'test-model',
      status: 'succeeded',
      input_tokens: 100,
      output_tokens: 20,
      proposals_created: 0,
      proposals_skipped: 0,
      summary: 'ok',
      skipped: [],
      error: null,
      duration_ms: 1500,
    });

    const res = await get(ADMIN.id, '?days=7');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      period: { days: 7 },
      runs: { total: 1, failed: 0 },
      tokens: { input: 100, output: 20 },
      duration_ms: { median: 1500 },
      by_organization: [{ organization_id: ORG_A.id, name: ORG_A.name }],
    });
    expect((await get(ADMIN.id)).body.period.days).toBe(30);
    expect((await get(ADMIN.id, '?days=5')).status).toBe(400);
  });

  it('is for admins only', async () => {
    expect((await get(CUSTOMER_A.id)).status).toBe(403);
  });
});
