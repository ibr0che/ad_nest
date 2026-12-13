import { createApp } from './app';
import { loadEnv } from './config/env';
import { createAiFromEnv, createDepsFromEnv, createSandboxesFromEnv } from './deps';
import { createLogger } from './lib/logger';
import { createSupabaseTokenVerifier } from './lib/tokenVerifier';
import { startBackgroundWorker } from './worker/jobs';

const env = loadEnv();
const logger = createLogger(env);
const { repos, googleAds, shopify, tiktok, meta, stripe, email, webOrigin } = createDepsFromEnv(
  env,
  logger,
);
const sandboxes = createSandboxesFromEnv(env, logger);
const ai = createAiFromEnv(env, logger);

const app = createApp({
  env,
  logger,
  repos,
  verifyToken: createSupabaseTokenVerifier(env.SUPABASE_URL),
  // Five seconds: a page's burst of requests shares one profile read. The owner's choice
  // (2026-11-27), knowing a change made outside this process takes that long to apply.
  profileCacheMs: 5000,
  entitlementCacheMs: 5000,
  googleAds,
  shopify,
  tiktok,
  meta,
  stripe,
  email,
  aiPrices: env.AI_PRICES,
  aiContextRecording: env.AI_CONTEXT_RECORDING,
  ai,
  sandboxes,
  zapierRateLimitPerMinute: env.ZAPIER_RATE_LIMIT_PER_MINUTE,
  // All three or none (config/env.ts refuses anything in between).
  zapierOAuth:
    env.ZAPIER_OAUTH_CLIENT_ID && env.ZAPIER_OAUTH_CLIENT_SECRET && env.ZAPIER_OAUTH_REDIRECT_URIS
      ? {
          clientId: env.ZAPIER_OAUTH_CLIENT_ID,
          clientSecret: env.ZAPIER_OAUTH_CLIENT_SECRET,
          redirectUris: env.ZAPIER_OAUTH_REDIRECT_URIS,
        }
      : undefined,
});

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}/api/v1`);
});

// The background worker normally runs on its own (worker.ts). Where a separate worker
// costs extra (Render's free plan, the owner's choice on 2026-11-27) the API runs it too,
// and it then only works while the API is awake.
const stopWorker = env.RUN_WORKER_IN_API
  ? startBackgroundWorker({
      repos,
      logger,
      env,
      googleAds,
      shopify,
      stripe,
      email,
      webOrigin,
      ai,
      aiPrices: env.AI_PRICES,
      aiContextRecording: env.AI_CONTEXT_RECORDING,
    })
  : null;

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  // Sandboxes still open are deleted now rather than left to their lifetime limit.
  void Promise.allSettled([stopWorker?.(), sandboxes.shutdown()]).finally(() => {
    server.close(() => process.exit(0));
  });
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
