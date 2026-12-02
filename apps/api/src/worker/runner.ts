import { AI_CONTEXT_RETENTION_DAYS } from '../billing/aiContextRecording';
import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { Connection } from '@adnest/shared';
import type { Job, JobKind, Repositories } from '../repositories/types';

/**
 * What a job's handler found:
 * - `done`: ran (or had nothing to do this time); runs again after its interval.
 * - `gone`: there is nothing left to do for this organization (e.g. disconnected); the
 *   job is deleted. The scheduler adds it back if the connection returns.
 * - `retry`: part of the work failed; retried with backoff like a thrown error.
 * A handler that throws counts as a failure.
 */
export type JobOutcome =
  { status: 'done' } | { status: 'gone' } | { status: 'retry'; error: string };

export type JobHandler = {
  /** The connections this job exists for: one job per organization connected to it. */
  provider: Connection['provider'];
  /** How long between runs, in milliseconds. */
  intervalMs: number;
  run: (job: Job) => Promise<JobOutcome>;
  /** A sentence safe to store with the job about why it failed. */
  describe: (error: unknown) => string;
};

/** Waits before each retry of a failing job; then MAX_ATTEMPTS ends the retries. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000];
/** After this many failures in a row the job waits for its next regular run. */
export const MAX_ATTEMPTS = 5;
/** Sync history older than this is removed (each connection keeps its latest run). */
export const SYNC_HISTORY_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export type WorkerOptions = {
  repos: Pick<Repositories, 'jobs' | 'connections' | 'syncRuns' | 'aiContexts'>;
  logger: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
  handlers: Partial<Record<JobKind, JobHandler>>;
  now?: () => number;
  /** Names this worker's locks; unique per process. */
  workerId?: string;
  /** Jobs taken per round. */
  batchSize?: number;
  /** How long a claimed job stays locked; longer than any job should take. */
  lockSeconds?: number;
  /** Time between rounds when there was nothing to do. */
  pollMs?: number;
  /** How often to make sure every connection has its job. */
  scheduleEveryMs?: number;
  /** How often to tidy up (remove old sync history). */
  housekeepingEveryMs?: number;
  /**
   * Work done on a timer rather than per connection (the daily approval emails). Each runs
   * when the worker starts and then every `everyMs`; it must be safe for several workers to
   * run at once. A failure is logged and tried again next time.
   */
  periodic?: Array<{ name: string; everyMs: number; run: () => Promise<unknown> }>;
};

/**
 * The background worker: takes due jobs from the `jobs` table and runs them, one at a
 * time. The database gives each job to one worker only (`claim_jobs`), so any number of
 * workers, in their own process or inside the API, can run at once.
 *
 * Every job's organization comes from its row, which only the scheduler below writes,
 * from the organization's own connection.
 */
export function createWorker({
  repos,
  logger,
  handlers,
  now = Date.now,
  workerId = `worker-${randomUUID()}`,
  batchSize = 5,
  lockSeconds = 600,
  pollMs = 30_000,
  scheduleEveryMs = 5 * 60_000,
  housekeepingEveryMs = DAY_MS,
  periodic = [],
}: WorkerOptions) {
  const lastPeriodic = periodic.map(() => -Infinity);
  const kinds = Object.keys(handlers) as JobKind[];
  let lastScheduled = -Infinity;
  let lastHousekeeping = -Infinity;

  /**
   * Removes sync history older than SYNC_HISTORY_DAYS, and AI contexts older than
   * AI_CONTEXT_RETENTION_DAYS. Any worker may do it; doing it twice
   * is harmless. A failure is logged and tried again next time.
   */
  async function housekeeping(): Promise<void> {
    try {
      const removed = await repos.syncRuns.deleteOld(
        new Date(now() - SYNC_HISTORY_DAYS * DAY_MS).toISOString(),
      );
      if (removed > 0) logger.info({ removed }, 'Removed old sync history');
    } catch (error) {
      logger.warn({ err: error }, 'Old sync history could not be removed');
    }
    // Recorded AI contexts are kept for AI_CONTEXT_RETENTION_DAYS, recording on or off.
    try {
      const removed = await repos.aiContexts.deleteOld(
        new Date(now() - AI_CONTEXT_RETENTION_DAYS * DAY_MS).toISOString(),
      );
      if (removed > 0) logger.info({ removed }, 'Removed old AI contexts');
    } catch (error) {
      logger.warn({ err: error }, 'Old AI contexts could not be removed');
    }
  }

  /**
   * Gives every connected organization its job, if it does not have one yet. A new job
   * runs at once, or one interval after the last sync (an owner may just have pressed
   * Sync). A job due more than one interval from now was timed under a longer interval (the
   * setting was shortened): it is moved to that time, so a new setting applies at once. A job
   * that is retrying keeps its wait.
   */
  async function schedule(): Promise<void> {
    for (const kind of kinds) {
      const handler = handlers[kind]!;
      for (const connection of await repos.connections.listByProvider(handler.provider)) {
        const last = connection.last_synced_at ? Date.parse(connection.last_synced_at) : 0;
        const runAt = Math.max(now(), last + handler.intervalMs);
        await repos.jobs.ensure(
          kind,
          connection.organization_id,
          new Date(runAt).toISOString(),
          new Date(now() + handler.intervalMs).toISOString(),
        );
      }
    }
  }

  async function runJob(job: Job): Promise<boolean> {
    const handler = handlers[job.kind];
    const started = now();
    const context = { job: job.id, kind: job.kind, organizationId: job.organization_id };
    let outcome: JobOutcome;
    let error: string | null = null;
    if (!handler) {
      // A kind this worker was not given (switched off by its setting): left for later.
      outcome = { status: 'done' };
    } else {
      try {
        outcome = await handler.run(job);
      } catch (thrown) {
        logger.warn({ err: thrown, ...context }, 'Background job failed');
        outcome = { status: 'retry', error: handler.describe(thrown) };
      }
    }
    const durationMs = now() - started;

    if (outcome.status === 'gone') {
      await repos.jobs.delete(job.id);
      logger.debug({ ...context, durationMs }, 'Background job no longer needed; removed');
      return true;
    }
    const intervalMs = handler?.intervalMs ?? 60 * 60_000;
    let runAt: number;
    let resetAttempts: boolean;
    if (outcome.status === 'done') {
      runAt = now() + intervalMs;
      resetAttempts = true;
      logger.debug({ ...context, durationMs }, 'Background job finished');
    } else {
      error = outcome.error.slice(0, 500);
      if (job.attempts >= MAX_ATTEMPTS) {
        // Stop retrying; try again at the next regular run, starting the count afresh.
        runAt = now() + intervalMs;
        resetAttempts = true;
        logger.error(
          { ...context, attempts: job.attempts, error, durationMs },
          'Background job keeps failing; waiting for its next regular run',
        );
      } else {
        runAt = now() + RETRY_DELAYS_MS[Math.min(job.attempts - 1, RETRY_DELAYS_MS.length - 1)]!;
        resetAttempts = false;
        logger.warn(
          { ...context, attempts: job.attempts, error, durationMs },
          'Background job will be retried',
        );
      }
    }
    const released = await repos.jobs.release(job.id, workerId, {
      runAt: new Date(runAt).toISOString(),
      error,
      resetAttempts,
    });
    if (!released) {
      logger.warn(context, 'A background job took longer than its lock; another worker has it');
    }
    return outcome.status === 'done';
  }

  /** One round: schedule if due, then run what is due. */
  async function tick(): Promise<{ ran: number; failed: number }> {
    if (now() - lastScheduled >= scheduleEveryMs) {
      await schedule();
      lastScheduled = now();
    }
    if (now() - lastHousekeeping >= housekeepingEveryMs) {
      lastHousekeeping = now();
      await housekeeping();
    }
    for (const [index, task] of periodic.entries()) {
      if (now() - lastPeriodic[index]! < task.everyMs) continue;
      lastPeriodic[index] = now();
      try {
        await task.run();
      } catch (error) {
        logger.warn({ err: error, task: task.name }, 'A periodic task failed');
      }
    }
    const jobs = await repos.jobs.claim(workerId, batchSize, lockSeconds);
    let failed = 0;
    for (const job of jobs) {
      if (!(await runJob(job))) failed += 1;
    }
    return { ran: jobs.length, failed };
  }

  /**
   * Runs rounds until stopped. A full batch means more may be waiting, so the next round
   * starts at once; otherwise it waits `pollMs`. A round that crashes (the database is
   * unreachable, say) is logged and the next one tried later. Returns `stop`, which waits
   * for the round in progress to finish.
   */
  function start(): () => Promise<void> {
    let stopped = false;
    let timer: NodeJS.Timeout | null = null;
    let current: Promise<unknown> = Promise.resolve();

    const loop = () => {
      if (stopped) return;
      current = tick()
        .then(({ ran }) => (ran >= batchSize ? 0 : pollMs))
        .catch((error: unknown) => {
          logger.error({ err: error }, 'Background worker round failed');
          return pollMs;
        })
        .then((delay) => {
          if (!stopped) timer = setTimeout(loop, delay);
        });
    };
    loop();
    logger.info(`Background worker started (${kinds.join(', ') || 'no jobs'})`);

    return async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await current;
    };
  }

  return { tick, schedule, housekeeping, start, workerId };
}

export type Worker = ReturnType<typeof createWorker>;
