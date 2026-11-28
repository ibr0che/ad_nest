import type { Logger } from 'pino';
import type { NewSyncRun, SyncRunRepository } from '../repositories/types';

/**
 * Runs one sync and records it in the sync history (`sync_runs`).
 *
 * `work` returns how many records it copied, and `partialError` when part of it failed
 * but what came before is kept (the run is then recorded as failed, with that sentence).
 * When `work` throws, the run is recorded as failed with `describe(error)` (a sentence
 * safe to show the customer) and the error is thrown on.
 *
 * The history is for watching syncs and must never stop one: if it cannot be written
 * (for example before the database has the table), that is logged and the sync goes on.
 */
export async function withSyncRun<T>(
  deps: { syncRuns: SyncRunRepository; logger: Pick<Logger, 'warn'>; now: () => number },
  run: Omit<NewSyncRun, 'started_at'>,
  describe: (error: unknown) => string,
  work: () => Promise<{ result: T; records: number; partialError: string | null }>,
): Promise<T> {
  const { syncRuns, logger, now } = deps;
  let runId: string | null = null;
  try {
    runId = await syncRuns.start({ ...run, started_at: new Date(now()).toISOString() });
  } catch (error) {
    logger.warn({ err: error, provider: run.provider }, 'Could not record the start of a sync');
  }

  const finish = async (
    status: 'succeeded' | 'failed',
    records: number | null,
    error: string | null,
  ) => {
    if (!runId) return;
    try {
      await syncRuns.finish(runId, {
        status,
        records,
        error: error === null ? null : error.slice(0, 500),
        finished_at: new Date(now()).toISOString(),
      });
    } catch (failure) {
      logger.warn({ err: failure, provider: run.provider }, 'Could not record the end of a sync');
    }
  };

  let outcome: Awaited<ReturnType<typeof work>>;
  try {
    outcome = await work();
  } catch (error) {
    await finish('failed', null, describe(error));
    throw error;
  }
  await finish(
    outcome.partialError ? 'failed' : 'succeeded',
    outcome.records,
    outcome.partialError,
  );
  return outcome.result;
}
