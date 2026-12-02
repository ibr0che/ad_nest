import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalRequest } from '@adnest/shared';
import { parseEnv, EnvValidationError } from '../config/env';
import { buildApprovalSummary } from '../email/approvalSummary';
import { createResendSender, EmailError, type EmailMessage, type EmailSender } from '../lib/email';
import {
  APPROVAL_EMAIL_EVERY_MS,
  createApprovalEmailService,
} from '../services/approvalEmailService';
import { createWorker } from '../worker/runner';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  MEMBER_A,
  ORG_A,
  ORG_B,
  createFakeRepos,
  createTestContext,
} from './helpers';

const HOUR = 60 * 60_000;

describe('the Resend sender', () => {
  const message: EmailMessage = {
    to: ['owner@example.com'],
    subject: 'Hello',
    html: '<p>Hi</p>',
    text: 'Hi',
    idempotencyKey: 'k1',
  };
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  it('posts the email to Resend with the key, a user agent and the idempotency key', async () => {
    const fetchMock = vi.fn(async () => answer(200, { id: 'email-1' }));
    const sender = createResendSender({
      apiKey: 're_secret',
      from: 'AdNest <notifications@example.com>',
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(await sender.send(message)).toEqual({ id: 'email-1' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer re_secret',
      'User-Agent': 'adnest-api/1.0',
      'Idempotency-Key': 'k1',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      from: 'AdNest <notifications@example.com>',
      to: ['owner@example.com'],
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
  });

  it('says why an email was refused or not sent, never with the key', async () => {
    const refused = createResendSender({
      apiKey: 're_secret',
      from: 'a@example.com',
      fetch: (async () =>
        answer(403, { message: 'The example.com domain is not verified.' })) as typeof fetch,
    });
    const error = await refused.send(message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailError);
    expect(error).toMatchObject({ status: 403 });
    expect(String((error as Error).message)).toMatch(/domain is not verified/);
    expect(JSON.stringify(error) + (error as Error).message).not.toContain('re_secret');

    const unreachable = createResendSender({
      apiKey: 're_secret',
      from: 'a@example.com',
      fetch: (async () => {
        throw new TypeError('fetch failed: Bearer re_secret');
      }) as typeof fetch,
    });
    const down = await unreachable.send(message).catch((e: unknown) => e);
    expect(down).toMatchObject({ status: 0 });
    expect((down as Error).message).not.toContain('re_secret');
    // No recipient: nothing is sent at all.
    await expect(unreachable.send({ ...message, to: [] })).rejects.toBeInstanceOf(EmailError);
  });
});

describe('the email settings in the environment', () => {
  const valid = {
    NODE_ENV: 'test',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-for-tests-only',
    CORS_ORIGIN: 'http://localhost:5173',
  };

  it('needs the key and the sender together', () => {
    const problems = (source: Record<string, string>) => {
      try {
        parseEnv({ ...valid, ...source });
        return [];
      } catch (error) {
        if (error instanceof EnvValidationError) return error.problems;
        throw error;
      }
    };
    // The base settings are accepted, with or without both email settings.
    expect(problems({})).toEqual([]);
    expect(
      problems({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'AdNest <notifications@example.com>' }),
    ).toEqual([]);
    expect(problems({ RESEND_API_KEY: 're_x' }).join(' ')).toMatch(/EMAIL_FROM/);
    expect(problems({ EMAIL_FROM: 'AdNest <n@example.com>' }).join(' ')).toMatch(/RESEND_API_KEY/);
    expect(problems({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'AdNest' }).join(' ')).toMatch(
      /EMAIL_FROM must contain an email address/,
    );
  });
});

describe('the approval email text', () => {
  const waiting = (overrides: Partial<ApprovalRequest> = {}) =>
    ({
      kind: 'campaign.set_status',
      source: 'ai',
      campaign_name: 'Brand <script>alert(1)</script> & co',
      proposed: { status: 'paused' },
      previous: { daily_budget_micros: 50_000_000, status: 'enabled', currency: 'USD' },
      ...overrides,
    }) as ApprovalRequest;

  it('escapes names typed by people and links to the Approvals page', () => {
    const email = buildApprovalSummary({
      organizationName: 'Mugs <b>R</b> Us',
      requests: [waiting()],
      total: 1,
      webOrigin: 'https://app.example.com/',
    });
    expect(email.subject).toBe('1 change is waiting for your approval in AdNest');
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<b>R</b>');
    expect(email.html).toContain('Brand &lt;script&gt;alert(1)&lt;/script&gt; &amp; co');
    expect(email.html).toContain('href="https://app.example.com/app/approvals"');
    expect(email.text).toContain('https://app.example.com/app/approvals');
    expect(email.text).toContain('Proposed by AdNest’s AI');
    expect(email.text).toMatch(/Switch it off in AdNest under Settings, then Autopilot/);
  });

  it('lists ten at most and counts the rest', () => {
    const email = buildApprovalSummary({
      organizationName: 'Mugs',
      requests: Array.from({ length: 12 }, (_, i) => waiting({ campaign_name: `Campaign ${i}` })),
      total: 14,
      webOrigin: 'https://app.example.com',
    });
    expect(email.subject).toBe('14 changes are waiting for your approval in AdNest');
    expect(email.text.match(/^- /gm)).toHaveLength(10);
    expect(email.text).toContain('And 4 more waiting changes.');
  });
});

describe('sending the approval emails', () => {
  let ctx: Awaited<ReturnType<typeof createTestContext>>;
  let sent: EmailMessage[];
  let clock: number;
  let fail: EmailError | null;
  const email: EmailSender = {
    provider: 'test',
    send: async (message) => {
      if (fail) throw fail;
      sent.push(message);
      return { id: 'x' };
    },
  };
  const log = { info: vi.fn(), warn: vi.fn() };
  const service = () =>
    createApprovalEmailService(ctx.repos, {
      email,
      webOrigin: 'https://app.example.com',
      logger: log,
      now: () => clock,
    });
  const post = async (userId: string, path: string, body: object = {}) =>
    request(ctx.app)
      .post(`/api/v1${path}`)
      .set({ Authorization: await ctx.bearer(userId) })
      .send(body);
  const byName = (name: string) =>
    [...ctx.campaigns.values()].find((c) => c.organization_id === ORG_A.id && c.name === name)!;
  /** A member proposes a budget change for a sample campaign: one request now waits. */
  const propose = async (name: string, dailyBudgetMicros: number) => {
    const res = await post(CUSTOMER_A.id, '/org/approvals', {
      kind: 'campaign.set_daily_budget',
      campaign_id: byName(name).id,
      daily_budget_micros: dailyBudgetMicros,
    });
    expect(res.status).toBe(201);
    return res.body as ApprovalRequest;
  };

  beforeEach(async () => {
    sent = [];
    fail = null;
    log.info.mockReset();
    log.warn.mockReset();
    ctx = await createTestContext({ email });
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    await post(ADMIN.id, `/admin/organizations/${ORG_A.id}/sample-campaigns`);
    const first = await propose('Brand search', 55_000_000);
    clock = Date.parse(first.created_at) + HOUR;
  });

  it('emails the owners once, with what waits and a link, and not the members', async () => {
    expect(await service().sweep()).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([CUSTOMER_A.email]);
    expect(sent[0]!.to).not.toContain(MEMBER_A.email);
    expect(sent[0]!.subject).toMatch(/^1 change is waiting/);
    expect(sent[0]!.text).toContain('Brand search');
    expect(sent[0]!.text).toContain('https://app.example.com/app/approvals');
    expect(sent[0]!.idempotencyKey).toMatch(new RegExp(`^approval-summary/${ORG_A.id}/`));
    // Logged without any address; nothing is audited.
    expect(JSON.stringify(log.info.mock.calls)).not.toContain(CUSTOMER_A.email);
    expect(ctx.auditEntries.some((e) => e.action.startsWith('approval_emails'))).toBe(false);
    // Organization B has nothing waiting and gets nothing.
    expect(sent.some((m) => m.to.includes(CUSTOMER_B.email))).toBe(false);
  });

  it('sends nothing more until something new waits and a day has passed', async () => {
    await service().sweep();
    // Nothing new: no second email, however much later.
    clock += 3 * APPROVAL_EMAIL_EVERY_MS;
    expect(await service().sweep()).toBe(0);

    // Something new within the day: still not yet.
    const again = createApprovalEmailService(ctx.repos, {
      email,
      webOrigin: 'https://app.example.com',
      logger: log,
      now: () => clock,
    });
    await again.sweep();
    const lastSent = (await ctx.repos.approvalEmails.find(ORG_A.id))!.last_sent_at!;
    const second = await propose('Summer sale', byName('Summer sale').daily_budget_micros! * 0.9);
    // The fake stamps requests with its own clock; make this one newer than the last email.
    ctx.approvals.set(second.id, {
      ...ctx.approvals.get(second.id)!,
      created_at: new Date(Date.parse(lastSent) + HOUR).toISOString(),
    });
    clock = Date.parse(lastSent) + 2 * HOUR;
    expect(await service().sweep()).toBe(0);
    // A day after the last one: one email, listing both.
    clock = Date.parse(lastSent) + APPROVAL_EMAIL_EVERY_MS + HOUR;
    expect(await service().sweep()).toBe(1);
    expect(sent.at(-1)!.subject).toMatch(/^2 changes are waiting/);
  });

  it('sends one email when two workers look at the same moment', async () => {
    const results = await Promise.all([service().sweep(), service().sweep()]);
    expect(results.reduce((a, b) => a + b, 0)).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it('tries again later when the email could not be sent, and logs no address', async () => {
    fail = new EmailError('The email service refused the email (403)', 403);
    expect(await service().sweep()).toBe(0);
    expect(log.warn).toHaveBeenCalled();
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain(CUSTOMER_A.email);
    fail = null;
    clock += HOUR;
    expect(await service().sweep()).toBe(1);
  });

  it('sends nothing when the owners switched it off, or when no email service is set', async () => {
    const off = await request(ctx.app)
      .put('/api/v1/org/approval-emails')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) })
      .send({ enabled: false });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ enabled: false, configured: true, last_sent_at: null });
    expect(ctx.auditEntries.at(-1)).toMatchObject({
      action: 'approval_emails.updated',
      metadata: { enabled: false },
    });
    expect(await service().sweep()).toBe(0);
    expect(sent).toEqual([]);

    const none = createApprovalEmailService(ctx.repos, {
      webOrigin: 'https://app.example.com',
      logger: log,
    });
    expect(await none.sweep()).toBe(0);
  });

  it('lets members read the setting and only owners change it', async () => {
    const read = await request(ctx.app)
      .get('/api/v1/org/approval-emails')
      .set({ Authorization: await ctx.bearer(MEMBER_A.id) });
    expect(read.body).toEqual({ enabled: true, configured: true, last_sent_at: null });
    const change = await request(ctx.app)
      .put('/api/v1/org/approval-emails')
      .set({ Authorization: await ctx.bearer(MEMBER_A.id) })
      .send({ enabled: false });
    expect(change.status).toBe(403);
    // Admins have no organization.
    const admin = await request(ctx.app)
      .get('/api/v1/org/approval-emails')
      .set({ Authorization: await ctx.bearer(ADMIN.id) });
    expect(admin.status).toBe(403);
    // Nothing but the switch is accepted.
    const extra = await request(ctx.app)
      .put('/api/v1/org/approval-emails')
      .set({ Authorization: await ctx.bearer(CUSTOMER_A.id) })
      .send({ enabled: true, last_sent_at: null });
    expect(extra.status).toBe(400);
    expect(ORG_B.id).not.toBe(ORG_A.id);
  });
});

describe('work the worker does on a timer', () => {
  it('runs when the worker starts and then once per interval, and survives a failure', async () => {
    const fakes = createFakeRepos();
    let clock = Date.parse('2026-12-01T12:00:00.000Z');
    const run = vi.fn(async () => {
      if (run.mock.calls.length === 2) throw new Error('down');
    });
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const worker = createWorker({
      repos: fakes.repos,
      logger,
      handlers: {},
      now: () => clock,
      periodic: [{ name: 'approval emails', everyMs: HOUR, run }],
    });
    await worker.tick();
    await worker.tick();
    expect(run).toHaveBeenCalledTimes(1);
    clock += HOUR;
    await worker.tick();
    expect(run).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalled();
    clock += HOUR;
    await worker.tick();
    expect(run).toHaveBeenCalledTimes(3);
  });
});
