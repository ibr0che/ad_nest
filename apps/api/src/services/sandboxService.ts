import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { z } from 'zod';
import { AppError, badRequest, conflict, rateLimited } from '../lib/errors';
import { SandboxError, type Sandbox, type SandboxProvider } from '../lib/sandbox';

/**
 * Temporary, isolated sandboxes for running generated code (the first planned use: building and
 * previewing landing page drafts before anything is published). Not for ordinary AI calls.
 *
 * Every sandbox is deleted three ways, so none is left running: by AdNest when the work ends or
 * fails, by AdNest's timer after a requested hold, and by the provider itself `maxMinutes`
 * after creation (set on the sandbox when it is made, so it holds even if this process dies).
 * At most `maxConcurrent` sandboxes run at a time from this process.
 */

export type SandboxServiceOptions = {
  logger: Logger;
  /** Longest a sandbox may live, in minutes (SANDBOX_MAX_MINUTES). */
  maxMinutes: number;
  /** Sandboxes allowed at once, held ones included. Default 2. */
  maxConcurrent?: number;
  /** Longest one piece of work may take, in milliseconds. Default 3 minutes. */
  workTimeoutMs?: number;
  /** Replaced in tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  schedule?: (run: () => void, ms: number) => () => void;
};

export type CleanupState =
  /** Deleted by AdNest. */
  | 'destroyed'
  /** Kept for a while on request; AdNest deletes it at `destroy_at`. */
  | 'scheduled'
  /** AdNest's delete failed; the provider deletes it when its lifetime ends. */
  | 'left_to_expire'
  /** No sandbox was made. */
  | 'not_created';

export type PreviewCheckStep = {
  name: 'create' | 'command' | 'write' | 'start' | 'wait' | 'preview' | 'verify';
  ok: boolean;
  ms: number;
  detail?: string;
};

export type PreviewCheckResult = {
  ok: boolean;
  provider: string;
  sandbox_id: string | null;
  /** Opens the page while the sandbox lives; carries an access token until `preview_expires_at`. */
  preview_url: string | null;
  preview_expires_at: string | null;
  steps: PreviewCheckStep[];
  error: string | null;
  cleanup: CleanupState;
  destroy_at: string | null;
};

/** The longest an admin may keep a test sandbox open to look at its preview, in seconds. */
export const MAX_KEEP_SECONDS = 600;

export const previewCheckSchema = z
  .object({ keep_seconds: z.number().int().min(0).max(MAX_KEEP_SECONDS).default(0) })
  .strict();

/** A static site to serve from a sandbox: plain files, `index.html` at the top. */
export type StaticSite = {
  /** What it is for, in logs and on the sandbox's labels, e.g. `landing-page-preview`. */
  purpose: string;
  /**
   * Who it belongs to, e.g. an organization id. Only one preview per scope is kept open: a new
   * one deletes the previous one first.
   */
  scope: string;
  /** Relative paths (letters, digits, `.`, `_`, `-`, `/`; no `..`) and their contents. */
  files: Array<{ name: string; content: string | Buffer }>;
  /** Text the served `index.html` must contain, proving the preview shows this very site. */
  expect: string;
  /** Seconds to keep the sandbox (and its address) after a successful check; 0 deletes it. */
  keepSeconds: number;
};

const PREVIEW_PORT = 8080;
const FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

const defaultSchedule = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  // A pending delete must not keep the process alive; the provider's lifetime is the backstop.
  timer.unref();
  return () => clearTimeout(timer);
};

/** Rejects with a SandboxError when `deadline` (epoch ms) passes first. */
function beforeDeadline<T>(promise: Promise<T>, deadline: number, what: string): Promise<T> {
  // The work may still settle after a timeout; its result is no longer wanted.
  promise.catch(() => undefined);
  const left = deadline - Date.now();
  if (left <= 0) return Promise.reject(new SandboxError(`Ran out of time before: ${what}`));
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SandboxError(`Took too long: ${what}`)), left);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createSandboxService(
  provider: SandboxProvider | null,
  options: SandboxServiceOptions,
) {
  const maxConcurrent = options.maxConcurrent ?? 2;
  const workTimeoutMs = options.workTimeoutMs ?? 180_000;
  const fetchFn = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const schedule = options.schedule ?? defaultSchedule;
  const log = options.logger.child({ component: 'sandbox', provider: provider?.name ?? null });

  /** Sandboxes being worked in right now. */
  const active = new Map<string, Sandbox>();
  /**
   * Sandboxes kept open on request, with the cancel for their scheduled delete and the scope
   * they belong to (one held preview per scope, e.g. per organization).
   */
  const held = new Map<string, { sandbox: Sandbox; cancel: () => void; scope: string }>();
  /** Creations in flight (counted against the limit before an id exists). */
  let creating = 0;

  function requireProvider(): SandboxProvider {
    if (!provider) {
      throw conflict('Sandboxes are not configured on this server (DAYTONA_API_KEY is not set)');
    }
    return provider;
  }

  /** Deletes a sandbox; never throws (the provider's lifetime limit is the backstop). */
  async function destroy(sandbox: Sandbox, reason: string): Promise<CleanupState> {
    active.delete(sandbox.id);
    held.get(sandbox.id)?.cancel();
    held.delete(sandbox.id);
    const started = Date.now();
    try {
      await sandbox.destroy();
      log.info({ sandboxId: sandbox.id, reason, ms: Date.now() - started }, 'sandbox destroyed');
      return 'destroyed';
    } catch (error) {
      log.error(
        { sandboxId: sandbox.id, reason, err: messageOf(error) },
        `sandbox could not be destroyed; the provider deletes it within ${options.maxMinutes} minutes of creation`,
      );
      return 'left_to_expire';
    }
  }

  /** Creates a sandbox, counted against the limit, within `deadline`. */
  async function acquire(purpose: string, deadline: number): Promise<Sandbox> {
    const current = requireProvider();
    if (active.size + held.size + creating >= maxConcurrent) {
      throw rateLimited(
        `${maxConcurrent} sandboxes are already running; try again when one has finished`,
      );
    }
    creating += 1;
    const started = Date.now();
    const pending = current.create({
      labels: { app: 'adnest', purpose },
      maxMinutes: options.maxMinutes,
    });
    try {
      const sandbox = await beforeDeadline(pending, deadline, 'creating the sandbox');
      active.set(sandbox.id, sandbox);
      log.info({ sandboxId: sandbox.id, purpose, ms: Date.now() - started }, 'sandbox created');
      return sandbox;
    } catch (error) {
      // A creation that finishes after AdNest gave up is deleted at once.
      pending.then((late) => destroy(late, 'created after a timeout')).catch(() => undefined);
      log.warn({ purpose, err: messageOf(error) }, 'sandbox creation failed');
      throw error;
    } finally {
      creating -= 1;
    }
  }

  /** Keeps a sandbox for `seconds`, then deletes it. */
  function hold(sandbox: Sandbox, seconds: number, scope: string): Date {
    active.delete(sandbox.id);
    const cancel = schedule(() => void destroy(sandbox, 'hold ended'), seconds * 1000);
    held.set(sandbox.id, { sandbox, cancel, scope });
    const until = new Date(Date.now() + seconds * 1000);
    log.info({ sandboxId: sandbox.id, scope, until: until.toISOString() }, 'sandbox kept open');
    return until;
  }

  /** Deletes the sandboxes held for `scope`, so a new preview replaces the old one. */
  async function releaseScope(scope: string): Promise<void> {
    const mine = [...held.values()].filter((entry) => entry.scope === scope);
    await Promise.all(mine.map((entry) => destroy(entry.sandbox, 'replaced by a newer preview')));
  }

  /**
   * Runs `work` in a fresh sandbox and deletes the sandbox afterwards, whether the work
   * succeeded, failed or ran out of time. The building block for later features.
   */
  async function withSandbox<T>(
    purpose: string,
    work: (sandbox: Sandbox, deadline: number) => Promise<T>,
  ): Promise<T> {
    const deadline = Date.now() + workTimeoutMs;
    const sandbox = await acquire(purpose, deadline);
    try {
      return await beforeDeadline(work(sandbox, deadline), deadline, purpose);
    } finally {
      await destroy(sandbox, 'work finished');
    }
  }

  /**
   * Serves a static site from a fresh sandbox and proves it works: create the sandbox, run a
   * command, write the files, start a web server, get a preview address, fetch the page through
   * it from AdNest, then delete the sandbox (or keep it `keepSeconds` so a person can open the
   * address). Step failures are reported in the result, not thrown; only "not configured" (409),
   * "too many running" (429) and bad input throw.
   */
  async function previewSite(site: StaticSite): Promise<PreviewCheckResult> {
    const current = requireProvider();
    const { keepSeconds } = site;
    // The provider's own lifetime limit must outlast the hold.
    if (!Number.isInteger(keepSeconds) || keepSeconds < 0) {
      throw badRequest('keep_seconds must be a whole number of seconds');
    }
    if (keepSeconds > options.maxMinutes * 60 - 60) {
      throw badRequest(
        `keep_seconds must be under SANDBOX_MAX_MINUTES (${options.maxMinutes} min) less a minute`,
      );
    }
    if (!site.files.some((file) => file.name === 'index.html')) {
      throw badRequest('A site needs an index.html');
    }
    const badName = site.files.find((file) => !FILE_NAME.test(file.name));
    if (badName) throw badRequest(`Not an allowed file name: ${badName.name.slice(0, 80)}`);

    // A newer preview replaces the scope's previous one (and frees its place in the limit).
    await releaseScope(site.scope);

    const deadline = Date.now() + workTimeoutMs;
    const steps: PreviewCheckStep[] = [];
    const result: PreviewCheckResult = {
      ok: false,
      provider: current.name,
      sandbox_id: null,
      preview_url: null,
      preview_expires_at: null,
      steps,
      error: null,
      cleanup: 'not_created',
      destroy_at: null,
    };

    async function step<T>(
      name: PreviewCheckStep['name'],
      run: () => Promise<T>,
      describe?: (value: T) => string,
    ): Promise<T> {
      const started = Date.now();
      try {
        const value = await beforeDeadline(run(), deadline, name);
        steps.push({ name, ok: true, ms: Date.now() - started, detail: describe?.(value) });
        return value;
      } catch (error) {
        steps.push({ name, ok: false, ms: Date.now() - started, detail: messageOf(error) });
        log.warn(
          {
            sandboxId: result.sandbox_id,
            purpose: site.purpose,
            step: name,
            err: messageOf(error),
          },
          'sandbox step failed',
        );
        throw error;
      }
    }

    let sandbox: Sandbox;
    try {
      sandbox = await step(
        'create',
        () => acquire(site.purpose, deadline),
        (s) => s.id,
      );
    } catch (error) {
      // Too many running is the caller's to retry: answer 429 rather than a failed check.
      if (error instanceof AppError) throw error;
      result.error = messageOf(error);
      return result;
    }
    result.sandbox_id = sandbox.id;

    try {
      const version = await step(
        'command',
        async () => {
          const ran = await sandbox.run('python3 --version', { timeoutSeconds: 30 });
          if (ran.exitCode !== 0) {
            throw new SandboxError(
              `python3 is not available in the sandbox (exit ${ran.exitCode})`,
            );
          }
          return ran.output.trim();
        },
        (output) => output,
      );
      log.info(
        { sandboxId: sandbox.id, command: 'python3 --version', version },
        'sandbox command finished',
      );

      const dir = await step(
        'write',
        async () => {
          const root = await sandbox.workDir();
          const base = `${root.replace(/\/+$/, '')}/adnest-preview`;
          const folders = new Set([base]);
          for (const file of site.files) {
            const parent = file.name.split('/').slice(0, -1).join('/');
            if (parent) folders.add(`${base}/${parent}`);
          }
          const made = await sandbox.run(
            `mkdir -p ${[...folders].map((folder) => `'${folder}'`).join(' ')}`,
            { timeoutSeconds: 30 },
          );
          if (made.exitCode !== 0) throw new SandboxError(`Could not create ${base}`);
          await sandbox.writeFiles(
            site.files.map((file) => ({ path: `${base}/${file.name}`, content: file.content })),
          );
          return base;
        },
        (base) => `${site.files.length} ${site.files.length === 1 ? 'file' : 'files'} in ${base}`,
      );

      await step('start', () =>
        sandbox.start(
          `python3 -m http.server ${PREVIEW_PORT} --bind 0.0.0.0 --directory '${dir}' > '${dir}.log' 2>&1`,
        ),
      );

      await step(
        'wait',
        async () => {
          for (let attempt = 1; attempt <= 20; attempt += 1) {
            const probe = await sandbox.run(
              `python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:${PREVIEW_PORT}/', timeout=2)"`,
              { timeoutSeconds: 15 },
            );
            if (probe.exitCode === 0) return attempt;
            await sleep(500);
          }
          throw new SandboxError(`The web server did not answer on port ${PREVIEW_PORT}`);
        },
        (attempts) => `answered after ${attempts} ${attempts === 1 ? 'try' : 'tries'}`,
      );

      const link = await step('preview', () =>
        sandbox.preview(PREVIEW_PORT, keepSeconds > 0 ? keepSeconds : 120),
      );
      result.preview_url = link.url;
      result.preview_expires_at = link.expiresAt.toISOString();
      log.info(
        { sandboxId: sandbox.id, port: PREVIEW_PORT, expiresAt: result.preview_expires_at },
        'sandbox preview ready',
      );

      await step(
        'verify',
        async () => {
          const response = await fetchFn(link.url, {
            // Daytona shows browsers a warning page first unless this header is sent.
            headers: { 'X-Daytona-Skip-Preview-Warning': 'true' },
            signal: AbortSignal.timeout(20_000),
          });
          const body = await response.text();
          if (!response.ok) throw new SandboxError(`The preview answered HTTP ${response.status}`);
          if (!body.includes(site.expect)) {
            throw new SandboxError('The preview answered, but not with the page AdNest wrote');
          }
          return response.status;
        },
        (status) => `HTTP ${status}, page found`,
      );

      result.ok = true;
    } catch (error) {
      result.error = messageOf(error);
    }

    if (result.ok && keepSeconds > 0) {
      result.cleanup = 'scheduled';
      result.destroy_at = hold(sandbox, keepSeconds, site.scope).toISOString();
    } else {
      result.cleanup = await destroy(sandbox, result.ok ? 'preview checked' : 'preview failed');
      // The address no longer leads anywhere.
      if (result.cleanup === 'destroyed') result.preview_url = null;
    }
    log.info(
      { sandboxId: sandbox.id, purpose: site.purpose, ok: result.ok, cleanup: result.cleanup },
      'sandbox preview finished',
    );
    return result;
  }

  /**
   * The admin test of the whole path: a small page carrying a random marker, served and fetched
   * back, then deleted (or kept `keep_seconds`).
   */
  async function previewCheck(input: { keep_seconds?: number } = {}): Promise<PreviewCheckResult> {
    requireProvider();
    const { keep_seconds: keepSeconds } = previewCheckSchema.parse(input);
    const marker = `adnest-sandbox-check-${randomUUID()}`;
    return previewSite({
      purpose: 'preview-check',
      scope: 'admin-check',
      files: [{ name: 'index.html', content: checkPage(marker) }],
      expect: marker,
      keepSeconds,
    });
  }

  /** Deletes every sandbox this process still has (on shutdown) and closes the provider. */
  async function shutdown(): Promise<void> {
    const all = [...active.values(), ...[...held.values()].map((entry) => entry.sandbox)];
    await Promise.allSettled(all.map((sandbox) => destroy(sandbox, 'server shutting down')));
    await provider?.close().catch(() => undefined);
  }

  return {
    enabled: provider !== null,
    /** The longest a sandbox may be held: its lifetime limit less a minute. */
    maxKeepSeconds: options.maxMinutes * 60 - 60,
    withSandbox,
    previewSite,
    previewCheck,
    shutdown,
    /** For tests and logs: sandboxes this process holds right now. */
    running: () => active.size + held.size,
  };
}

export type SandboxService = ReturnType<typeof createSandboxService>;

/** The page the preview check writes; `marker` proves the preview serves this very file. */
function checkPage(marker: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AdNest sandbox check</title>
<style>body{font-family:system-ui,sans-serif;margin:3rem auto;max-width:36rem;padding:0 1rem;line-height:1.5}</style>
</head>
<body>
<h1>AdNest sandbox check</h1>
<p>This page was written and served inside a temporary sandbox. It is deleted shortly.</p>
<p><small>${marker}</small></p>
</body>
</html>
`;
}
