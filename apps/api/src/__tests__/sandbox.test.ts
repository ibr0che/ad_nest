import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../config/env';
import { AppError } from '../lib/errors';
import type { CommandResult, Sandbox, SandboxProvider, SandboxSpec } from '../lib/sandbox';
import {
  createSandboxService,
  type SandboxServiceOptions,
  type StaticSite,
} from '../services/sandboxService';
import { ADMIN, CUSTOMER_A, createTestContext } from './helpers';

type FakeOptions = {
  python?: boolean;
  createError?: Error;
  /** Resolves creation only when called (for timeout tests). */
  holdCreate?: boolean;
  hangWrite?: boolean;
  destroyError?: Error;
  /** How many probes fail before the web server answers. */
  slowStart?: number;
};

function fakeProvider(options: FakeOptions = {}) {
  const specs: SandboxSpec[] = [];
  const destroyed: string[] = [];
  const files = new Map<string, string>();
  const commands: string[] = [];
  const started: string[] = [];
  let probes = 0;
  let count = 0;
  let releaseCreate: (() => void) | null = null;

  function sandbox(id: string): Sandbox {
    return {
      id,
      workDir: async () => '/home/daytona',
      async run(command): Promise<CommandResult> {
        commands.push(command);
        if (command === 'python3 --version') {
          return options.python === false
            ? { exitCode: 127, output: 'python3: command not found' }
            : { exitCode: 0, output: 'Python 3.12.1\n' };
        }
        if (command.includes('urlopen')) {
          probes += 1;
          return { exitCode: probes > (options.slowStart ?? 0) ? 0 : 1, output: '' };
        }
        return { exitCode: 0, output: '' };
      },
      async start(command) {
        started.push(command);
      },
      async writeFiles(list) {
        if (options.hangWrite) await new Promise(() => undefined);
        for (const file of list) files.set(file.path, String(file.content));
      },
      async preview(port, seconds) {
        return {
          url: `https://${port}-${id}.preview.example/?tkn=secret`,
          expiresAt: new Date(Date.now() + seconds * 1000),
        };
      },
      async destroy() {
        if (options.destroyError) throw options.destroyError;
        destroyed.push(id);
      },
    };
  }

  const provider: SandboxProvider = {
    name: 'fake',
    async create(spec) {
      specs.push(spec);
      if (options.createError) throw options.createError;
      count += 1;
      const made = sandbox(`sbx-${count}`);
      if (options.holdCreate) {
        await new Promise<void>((resolve) => (releaseCreate = resolve));
      }
      return made;
    },
    close: async () => undefined,
  };
  return {
    provider,
    specs,
    destroyed,
    files,
    commands,
    started,
    releaseCreate: () => releaseCreate?.(),
  };
}

/** A fetch that serves whatever index.html the fake sandbox holds. */
const servingFetch = (files: Map<string, string>, status = 200) =>
  (async () =>
    new Response(files.get('/home/daytona/adnest-preview/index.html') ?? 'nothing', {
      status,
    })) as unknown as typeof fetch;

/** A one-page site whose index.html the serving fetch returns. */
function site(overrides: Partial<StaticSite> = {}): StaticSite {
  return {
    purpose: 'test-site',
    scope: 'org-a',
    files: [{ name: 'index.html', content: '<h1>Hello from the test</h1>' }],
    expect: '<h1>Hello from the test</h1>',
    keepSeconds: 0,
    ...overrides,
  };
}

function service(
  fake: ReturnType<typeof fakeProvider>,
  overrides: Partial<SandboxServiceOptions> = {},
) {
  const scheduled: Array<{ run: () => void; ms: number }> = [];
  const svc = createSandboxService(fake.provider, {
    logger: pino({ level: 'silent' }),
    maxMinutes: 15,
    fetch: servingFetch(fake.files),
    sleep: async () => undefined,
    schedule: (run, ms) => {
      scheduled.push({ run, ms });
      return () => undefined;
    },
    ...overrides,
  });
  return { svc, scheduled };
}

describe('sandbox preview check', () => {
  it('creates, writes, serves, verifies and deletes the sandbox', async () => {
    const fake = fakeProvider({ slowStart: 2 });
    const { svc } = service(fake);

    const result = await svc.previewCheck();

    expect(result.ok).toBe(true);
    expect(result.error).toBeNull();
    expect(result.steps.map((s) => [s.name, s.ok])).toEqual([
      ['create', true],
      ['command', true],
      ['write', true],
      ['start', true],
      ['wait', true],
      ['preview', true],
      ['verify', true],
    ]);
    expect(result.steps.find((s) => s.name === 'wait')?.detail).toBe('answered after 3 tries');
    expect(fake.specs).toEqual([
      { labels: { app: 'adnest', purpose: 'preview-check' }, maxMinutes: 15 },
    ]);
    expect(fake.files.get('/home/daytona/adnest-preview/index.html')).toContain(
      'adnest-sandbox-check-',
    );
    expect(fake.started[0]).toContain('python3 -m http.server 8080');
    expect(result.cleanup).toBe('destroyed');
    expect(fake.destroyed).toEqual(['sbx-1']);
    // The address leads nowhere once the sandbox is gone.
    expect(result.preview_url).toBeNull();
    expect(svc.running()).toBe(0);
  });

  it('keeps the sandbox open on request and deletes it when the hold ends', async () => {
    const fake = fakeProvider();
    const { svc, scheduled } = service(fake);

    const result = await svc.previewCheck({ keep_seconds: 300 });

    expect(result.ok).toBe(true);
    expect(result.cleanup).toBe('scheduled');
    expect(result.preview_url).toContain('https://8080-sbx-1');
    expect(result.destroy_at).not.toBeNull();
    expect(fake.destroyed).toEqual([]);
    expect(svc.running()).toBe(1);
    expect(scheduled.map((s) => s.ms)).toEqual([300_000]);

    scheduled[0]!.run();
    await vi.waitFor(() => expect(fake.destroyed).toEqual(['sbx-1']));
    expect(svc.running()).toBe(0);
  });

  it('reports a failed step and still deletes the sandbox', async () => {
    const fake = fakeProvider({ python: false });
    const { svc } = service(fake);

    const result = await svc.previewCheck({ keep_seconds: 300 });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('python3 is not available');
    expect(result.steps.at(-1)).toMatchObject({ name: 'command', ok: false });
    // A failed check is never kept, whatever was asked.
    expect(result.cleanup).toBe('destroyed');
    expect(fake.destroyed).toEqual(['sbx-1']);
  });

  it('fails when the preview does not serve the page AdNest wrote', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake, {
      fetch: (async () => new Response('a warning page')) as unknown as typeof fetch,
    });

    const result = await svc.previewCheck();

    expect(result.ok).toBe(false);
    expect(result.error).toContain('not with the page AdNest wrote');
    expect(fake.destroyed).toEqual(['sbx-1']);
  });

  it('fails when the preview answers with an error status', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake, { fetch: servingFetch(fake.files, 401) });

    const result = await svc.previewCheck();

    expect(result.error).toBe('The preview answered HTTP 401');
    expect(fake.destroyed).toEqual(['sbx-1']);
  });

  it('gives up on work that takes too long and deletes the sandbox', async () => {
    const fake = fakeProvider({ hangWrite: true });
    const { svc } = service(fake, { workTimeoutMs: 50 });

    const result = await svc.previewCheck();

    expect(result.ok).toBe(false);
    expect(result.error).toBe('Took too long: write');
    expect(fake.destroyed).toEqual(['sbx-1']);
    expect(svc.running()).toBe(0);
  });

  it('deletes a sandbox whose creation finishes after AdNest gave up', async () => {
    const fake = fakeProvider({ holdCreate: true });
    const { svc } = service(fake, { workTimeoutMs: 30 });

    const result = await svc.previewCheck();
    expect(result).toMatchObject({ ok: false, cleanup: 'not_created', sandbox_id: null });
    expect(result.error).toBe('Took too long: creating the sandbox');

    fake.releaseCreate();
    await vi.waitFor(() => expect(fake.destroyed).toEqual(['sbx-1']));
  });

  it('reports a failed creation without a sandbox to clean up', async () => {
    const fake = fakeProvider({
      createError: new Error('Daytona could not create a sandbox: quota'),
    });
    const { svc } = service(fake);

    const result = await svc.previewCheck();

    expect(result).toMatchObject({ ok: false, cleanup: 'not_created', sandbox_id: null });
    expect(result.error).toContain('quota');
  });

  it('leaves a sandbox it cannot delete to the provider, without failing the call', async () => {
    const fake = fakeProvider({ destroyError: new Error('network down') });
    const { svc } = service(fake);

    const result = await svc.previewCheck();

    expect(result.ok).toBe(true);
    expect(result.cleanup).toBe('left_to_expire');
    expect(svc.running()).toBe(0);
  });

  it('refuses more sandboxes than the limit at once', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake, { maxConcurrent: 1 });
    await svc.previewCheck({ keep_seconds: 60 });

    const refused = await svc
      .previewSite(site({ scope: 'org-b' }))
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(AppError);
    expect((refused as AppError).status).toBe(429);
    expect(fake.specs).toHaveLength(1);
  });

  it('replaces a scope’s open preview with the new one', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake, { maxConcurrent: 1 });
    await svc.previewSite(site({ scope: 'org-a', keepSeconds: 300 }));

    const second = await svc.previewSite(site({ scope: 'org-a', keepSeconds: 300 }));

    expect(second.ok).toBe(true);
    expect(fake.destroyed).toEqual(['sbx-1']);
    expect(second.sandbox_id).toBe('sbx-2');
    expect(svc.running()).toBe(1);
  });

  it('serves several files and checks the expected text', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake);

    const result = await svc.previewSite(
      site({ files: [...site().files, { name: 'css/site.css', content: 'body{}' }] }),
    );

    expect(result.ok).toBe(true);
    expect(fake.files.get('/home/daytona/adnest-preview/css/site.css')).toBe('body{}');
    expect(fake.commands).toContain(
      "mkdir -p '/home/daytona/adnest-preview' '/home/daytona/adnest-preview/css'",
    );
  });

  it('refuses unsafe file names and a site without index.html before making a sandbox', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake);

    for (const name of ['../escape.html', '/etc/passwd', 'a/../../b', '.hidden', "it's.html"]) {
      await expect(
        svc.previewSite(site({ files: [...site().files, { name, content: 'x' }] })),
      ).rejects.toMatchObject({ status: 400 });
    }
    await expect(
      svc.previewSite(site({ files: [{ name: 'page.html', content: 'x' }] })),
    ).rejects.toMatchObject({ status: 400 });
    expect(fake.specs).toHaveLength(0);
  });

  it('refuses a hold the provider lifetime would cut short', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake, { maxMinutes: 5 });

    await expect(svc.previewCheck({ keep_seconds: 600 })).rejects.toMatchObject({ status: 400 });
    await expect(svc.previewCheck({ keep_seconds: -1 } as never)).rejects.toThrow();
    expect(fake.specs).toHaveLength(0);
  });

  it('deletes every open sandbox on shutdown', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake);
    await svc.previewCheck({ keep_seconds: 120 });

    await svc.shutdown();

    expect(fake.destroyed).toEqual(['sbx-1']);
    expect(svc.running()).toBe(0);
  });

  it('withSandbox deletes the sandbox when the work throws', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake);

    await expect(
      svc.withSandbox('test', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(fake.destroyed).toEqual(['sbx-1']);
  });

  it('refuses everything when no provider is configured', async () => {
    const svc = createSandboxService(null, { logger: pino({ level: 'silent' }), maxMinutes: 15 });
    expect(svc.enabled).toBe(false);
    await expect(svc.previewCheck()).rejects.toMatchObject({ status: 409 });
  });
});

describe('POST /api/v1/admin/sandbox/preview-check', () => {
  it('runs the check for an admin', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake);
    const ctx = await createTestContext({ sandboxes: svc });

    const res = await request(ctx.app)
      .post('/api/v1/admin/sandbox/preview-check')
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({});

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, provider: 'fake', cleanup: 'destroyed' });
  });

  it('is refused to customers before any sandbox is made', async () => {
    const fake = fakeProvider();
    const { svc } = service(fake);
    const ctx = await createTestContext({ sandboxes: svc });

    const res = await request(ctx.app)
      .post('/api/v1/admin/sandbox/preview-check')
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id))
      .send({});

    expect(res.status).toBe(403);
    expect(fake.specs).toHaveLength(0);
  });

  it('answers 409 when sandboxes are not configured, and 400 for a bad body', async () => {
    const ctx = await createTestContext();
    const missing = await request(ctx.app)
      .post('/api/v1/admin/sandbox/preview-check')
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({});
    expect(missing.status).toBe(409);

    const fake = fakeProvider();
    const configured = await createTestContext({ sandboxes: service(fake).svc });
    const bad = await request(configured.app)
      .post('/api/v1/admin/sandbox/preview-check')
      .set('Authorization', await configured.bearer(ADMIN.id))
      .send({ keep_seconds: 'long' });
    expect(bad.status).toBe(400);
    expect(fake.specs).toHaveLength(0);
  });
});

describe('sandbox settings and boundaries', () => {
  const base = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    CORS_ORIGIN: 'http://localhost:5173',
  };

  it('reads the Daytona settings', () => {
    expect(parseEnv(base)).toMatchObject({ SANDBOX_MAX_MINUTES: 15 });
    expect(parseEnv(base).DAYTONA_API_KEY).toBeUndefined();
    expect(
      parseEnv({
        ...base,
        DAYTONA_API_KEY: ' key ',
        DAYTONA_TARGET: 'eu',
        SANDBOX_MAX_MINUTES: '30',
      }),
    ).toMatchObject({ DAYTONA_API_KEY: 'key', DAYTONA_TARGET: 'eu', SANDBOX_MAX_MINUTES: 30 });
    expect(() => parseEnv({ ...base, DAYTONA_TARGET: 'EU West' })).toThrow('DAYTONA_TARGET');
    expect(() => parseEnv({ ...base, SANDBOX_MAX_MINUTES: '1' })).toThrow('SANDBOX_MAX_MINUTES');
  });

  it('nothing outside lib/sandbox imports Daytona', () => {
    const src = path.resolve(import.meta.dirname, '..');
    const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => !file.startsWith('lib/sandbox/') && !file.startsWith('__tests__/'))
      .filter((file) =>
        /from '[^']*(@daytona|lib\/sandbox\/(?!index))/.test(
          readFileSync(path.join(src, file), 'utf8'),
        ),
      );
    expect(offenders).toEqual([]);
  });

  it('the web app never mentions Daytona', () => {
    const web = path.resolve(import.meta.dirname, '../../../web/src');
    const offenders = readdirSync(web, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(tsx?|css|html)$/.test(file))
      .filter((file) => /daytona/i.test(readFileSync(path.join(web, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
