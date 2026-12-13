/**
 * The background worker's own process: `pnpm dev:worker` in development, `node
 * dist/worker.js` when deployed. It syncs connected Google Ads accounts, Shopify stores
 * and Stripe accounts on their schedule, whether or not anyone is signed in. It serves no requests. With an AI
 * model configured, Autopilot's writing runs here after a sync.
 */
import { loadEnv } from './config/env';
import { createAiFromEnv, createDepsFromEnv } from './deps';
import { createLogger } from './lib/logger';
import { startBackgroundWorker } from './worker/jobs';

const env = loadEnv();
const logger = createLogger(env);
const { repos, googleAds, shopify, stripe, email, webOrigin } = createDepsFromEnv(env, logger);

const stop = startBackgroundWorker({
  repos,
  logger,
  env,
  googleAds,
  shopify,
  stripe,
  email,
  webOrigin,
  // For Autopilot's writing after a sync (ad ideas and campaign plans for approval).
  ai: createAiFromEnv(env, logger),
  aiPrices: env.AI_PRICES,
  aiContextRecording: env.AI_CONTEXT_RECORDING,
});

function shutdown(signal: string) {
  logger.info(`${signal} received; finishing the current job, then stopping`);
  void stop().finally(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
