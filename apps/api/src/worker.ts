/**
 * The background worker's own process: `pnpm dev:worker` in development, `node
 * dist/worker.js` when deployed. It syncs connected Google Ads accounts and Shopify stores
 * on their schedule, whether or not anyone is signed in. It serves no requests and needs
 * no AI model.
 */
import { loadEnv } from './config/env';
import { createDepsFromEnv } from './deps';
import { createLogger } from './lib/logger';
import { startBackgroundWorker } from './worker/jobs';

const env = loadEnv();
const logger = createLogger(env);
const { repos, googleAds, shopify } = createDepsFromEnv(env, logger);

const stop = startBackgroundWorker({ repos, logger, env, googleAds, shopify });

function shutdown(signal: string) {
  logger.info(`${signal} received; finishing the current job, then stopping`);
  void stop().finally(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
