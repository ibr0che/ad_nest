import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '@adnest/shared';
import { createWorker, MAX_ATTEMPTS, type JobHandler } from '../worker/runner';
import { ORG_A, ORG_B, createFakeRepos } from './helpers';

const HOUR = 60 * 60_000;
const START = Date.parse('2026-11-27T12:00:00.000Z');

let fakes: ReturnType<typeof createFakeRepos>;
let clock: number;
const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

const connection = (organizationId: string, lastSyncedAt: string | null = null): Connection => ({
  id: `${organizationId.slice(0, 8)}-0000-4000-8000-000000000001`,
  organization_id: organizationId,
  provider: 'google_ads',
  status: 'connected',
  external_account_id: '1000000001',
  account_name: null,
  pending_account_ids: [],
  account_options: [],
  login_account_id: null,
  connected_by: null,
  last_synced_at: lastSyncedAt,
  connected_at: '2026-11-01T00:00:00.000Z',
  updated_at: '2026-11-01T00:00:00.000Z',
});

const handler = (run: JobHandler['run']): JobHandler => ({
  provider: 'google_ads',
  intervalMs: 6 * HOUR,
  run,
  describe: (error) => (error instanceof Error ? error.message : 'failed'),
});

const worker = (run: JobHandler['run'], workerId = 'worker-1', log = logger()) =>
  createWorker({
    repos: fakes.repos,
    logger: log,
    handlers: { 'google_ads.sync': handler(run) },
    now: () => clock,
    workerId,
  });

beforeEach(() => {
  fakes = createFakeRepos();
  clock = START;
  fakes.clock.now = () => clock;
  fakes.connections.push(connection(ORG_A.id), connection(ORG_B.id));
});

describe('scheduling', () => {
  it('gives every connected organization one job, however often it runs', async () => {
    const w = worker(async () => ({ status: 'done' }));
    await w.schedule();
    await w.schedule();

    expect(fakes.jobs.map((job) => [job.kind, job.organization_id])).toEqual([
      ['google_ads.sync', ORG_A.id],
      ['google_ads.sync', ORG_B.id],
    ]);
  });

  it('waits one interval after a recent sync before the first automatic one', async () => {
    fakes.connections[0] = connection(ORG_A.id, new Date(START - HOUR).toISOString());
    await worker(async () => ({ status: 'done' })).schedule();

    expect(fakes.jobs[0]!.run_at).toBe(new Date(START + 5 * HOUR).toISOString());
    expect(fakes.jobs[1]!.run_at).toBe(new Date(START).toISOString());
  });

  it('moves jobs earlier when the interval is shortened, but never a retrying job', async () => {
    // Timed under a 6-hour interval: the last sync was an hour ago.
    fakes.connections[0] = connection(ORG_A.id, new Date(START - HOUR).toISOString());
    fakes.connections[1] = connection(ORG_B.id, new Date(START - HOUR).toISOString());
    await worker(async () => ({ status: 'done' })).schedule();
    fakes.jobs[1]!.attempts = 2; // B is waiting between retries.
    const later = new Date(START + 5 * HOUR).toISOString();
    expect(fakes.jobs.map((j) => j.run_at)).toEqual([later, later]);

    const every30 = createWorker({
      repos: fakes.repos,
      logger: logger(),
      handlers: {
        'google_ads.sync': { ...handler(async () => ({ status: 'done' })), intervalMs: HOUR / 2 },
      },
      now: () => clock,
    });
    await every30.schedule();
    // A's sync is overdue under the new setting: now. B keeps its retry wait.
    expect(fakes.jobs.map((j) => j.run_at)).toEqual([new Date(START).toISOString(), later]);

    // Back to 6 hours: nothing is moved later.
    await worker(async () => ({ status: 'done' })).schedule();
    expect(fakes.jobs[0]!.run_at).toBe(new Date(START).toISOString());
  });
});

describe('housekeeping', () => {
  it('removes sync history older than 90 days, keeping each connection’s latest run', async () => {
    const run = async (connectionId: string, daysAgo: number) => {
      const at = new Date(START - daysAgo * 24 * HOUR).toISOString();
      const id = await fakes.repos.syncRuns.start({
        organization_id: ORG_A.id,
        connection_id: connectionId,
        provider: 'google_ads',
        automatic: true,
        started_at: at,
      });
      await fakes.repos.syncRuns.finish(id, {
        status: 'succeeded',
        records: 1,
        error: null,
        finished_at: at,
      });
    };
    await run('busy', 200);
    await run('busy', 91);
    await run('busy', 2);
    // A connection that stopped syncing long ago keeps its last run.
    await run('quiet', 300);
    await run('quiet', 120);

    const log = logger();
    await worker(async () => ({ status: 'done' }), 'worker-1', log).tick();

    expect(fakes.syncRuns.map((r) => [r.connection_id, r.started_at.slice(0, 10)])).toEqual([
      ['busy', '2026-11-25'],
      ['quiet', '2026-07-30'],
    ]);
    expect(log.info).toHaveBeenCalledWith({ removed: 3 }, 'Removed old sync history');
  });
});

describe('running jobs', () => {
  it('runs each due job with its own organization, then schedules the next run', async () => {
    const seen: string[] = [];
    const w = worker(async (job) => {
      seen.push(job.organization_id);
      return { status: 'done' };
    });

    expect(await w.tick()).toEqual({ ran: 2, failed: 0 });
    expect(seen).toEqual([ORG_A.id, ORG_B.id]);
    for (const job of fakes.jobs) {
      expect(job).toMatchObject({
        run_at: new Date(START + 6 * HOUR).toISOString(),
        attempts: 0,
        locked_by: null,
        last_error: null,
      });
    }
    expect(await w.tick()).toEqual({ ran: 0, failed: 0 });
  });

  it('never gives the same job to two workers', async () => {
    const run = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { status: 'done' } as const;
    });
    const results = await Promise.all([
      worker(run, 'worker-1').tick(),
      worker(run, 'worker-2').tick(),
    ]);

    expect(run).toHaveBeenCalledTimes(2);
    expect(results.map((r) => r.ran).sort()).toEqual([0, 2]);
  });

  it('retries a failing job after 1, 5 and 30 minutes, then waits for its regular run', async () => {
    fakes.connections.splice(1);
    const log = logger();
    const w = worker(
      async () => {
        throw new Error('Google Ads could not be reached.');
      },
      'worker-1',
      log,
    );
    const waits: number[] = [];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      expect(await w.tick()).toEqual({ ran: 1, failed: 1 });
      const job = fakes.jobs[0]!;
      waits.push((Date.parse(job.run_at) - clock) / 60_000);
      expect(job.last_error).toBe('Google Ads could not be reached.');
      clock = Date.parse(job.run_at);
    }

    expect(waits).toEqual([1, 5, 30, 30, 360]);
    // After giving up, the count starts again for the next regular run.
    expect(fakes.jobs[0]!.attempts).toBe(0);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('treats a partial failure like an error, and clears it after a success', async () => {
    fakes.connections.splice(1);
    let partial = true;
    const w = worker(async () =>
      partial ? { status: 'retry', error: 'The daily figures were not.' } : { status: 'done' },
    );
    expect(await w.tick()).toEqual({ ran: 1, failed: 1 });
    expect(fakes.jobs[0]).toMatchObject({ attempts: 1, last_error: 'The daily figures were not.' });

    partial = false;
    clock += 60_000;
    expect(await w.tick()).toEqual({ ran: 1, failed: 0 });
    expect(fakes.jobs[0]).toMatchObject({ attempts: 0, last_error: null });
  });

  it('removes the job of an organization that disconnected', async () => {
    const w = worker(async (job) =>
      job.organization_id === ORG_B.id ? { status: 'gone' } : { status: 'done' },
    );
    await w.tick();
    expect(fakes.jobs.map((job) => job.organization_id)).toEqual([ORG_A.id]);
  });

  it('lets another worker take a job whose lock expired, and the first cannot overwrite it', async () => {
    fakes.connections.splice(1);
    const log = logger();
    let release: () => void = () => {};
    const slow = worker(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 'retry', error: 'late' });
        }),
      'slow-worker',
      log,
    );
    const pending = slow.tick();
    await vi.waitFor(() => expect(fakes.jobs[0]!.locked_by).toBe('slow-worker'));

    // The lock (10 minutes) runs out while the slow worker is still busy.
    clock += 11 * 60_000;
    expect(await worker(async () => ({ status: 'done' }), 'worker-2').tick()).toEqual({
      ran: 1,
      failed: 0,
    });
    release();
    await pending;

    expect(fakes.jobs[0]).toMatchObject({ last_error: null, attempts: 0 });
    expect(log.warn).toHaveBeenCalledWith(
      expect.anything(),
      'A background job took longer than its lock; another worker has it',
    );
  });

  it('leaves a job of a kind this worker does not run for later, without running it', async () => {
    await fakes.repos.jobs.ensure('shopify.sync', ORG_A.id, new Date(START).toISOString());
    fakes.connections.length = 0;
    const run = vi.fn(async () => ({ status: 'done' }) as const);
    expect(await worker(run).tick()).toEqual({ ran: 1, failed: 0 });

    expect(run).not.toHaveBeenCalled();
    expect(fakes.jobs[0]!.run_at).toBe(new Date(START + HOUR).toISOString());
  });
});

describe('the loop', () => {
  it('logs a round that crashes and keeps going until stopped', async () => {
    vi.spyOn(fakes.repos.jobs, 'claim').mockRejectedValue(new Error('database unreachable'));
    const log = logger();
    const stop = worker(async () => ({ status: 'done' }), 'worker-1', log).start();
    await vi.waitFor(() => expect(log.error).toHaveBeenCalled());
    await stop();

    expect(log.error).toHaveBeenCalledWith(expect.anything(), 'Background worker round failed');
  });
});
