import { createApp, startBackgroundJobs } from './app';
import { loadEnv } from './config/env';
import { createAiClientFromEnv } from './lib/ai';
import { createGoogleAdsClient } from './lib/googleAds';
import { createLogger } from './lib/logger';
import { createSecretBox } from './lib/secretBox';
import { createShopifyClient } from './lib/shopify';
import { createSupabaseAdmin } from './lib/supabase';
import { createSupabaseTokenVerifier } from './lib/tokenVerifier';
import { createSupabaseRepositories } from './repositories/supabase';

const env = loadEnv();
const logger = createLogger(env);

// Linking Google Ads needs the OAuth client and the key that encrypts stored tokens.
const googleAds =
  env.GOOGLE_ADS_CLIENT_ID && env.GOOGLE_ADS_CLIENT_SECRET && env.CONNECTIONS_ENCRYPTION_KEY
    ? {
        client: createGoogleAdsClient({
          clientId: env.GOOGLE_ADS_CLIENT_ID,
          clientSecret: env.GOOGLE_ADS_CLIENT_SECRET,
        }),
        box: createSecretBox(env.CONNECTIONS_ENCRYPTION_KEY),
        redirectUri: new URL(
          '/api/v1/connections/google-ads/callback',
          env.API_PUBLIC_URL ?? `http://localhost:${env.PORT}`,
        ).toString(),
      }
    : undefined;
logger.info(`Google Ads connections are ${googleAds ? 'enabled' : 'not configured'}`);

const shopify =
  env.SHOPIFY_CLIENT_ID && env.SHOPIFY_CLIENT_SECRET && env.CONNECTIONS_ENCRYPTION_KEY
    ? {
        client: createShopifyClient({
          clientId: env.SHOPIFY_CLIENT_ID,
          clientSecret: env.SHOPIFY_CLIENT_SECRET,
        }),
        box: createSecretBox(env.CONNECTIONS_ENCRYPTION_KEY),
        redirectUri: new URL(
          '/api/v1/connections/shopify/callback',
          env.API_PUBLIC_URL ?? `http://localhost:${env.PORT}`,
        ).toString(),
      }
    : undefined;
logger.info(`Shopify connections are ${shopify ? 'enabled' : 'not configured'}`);

// The AI only writes proposals into the approval queue; it needs nothing but its own key.
// Which model answers is decided in lib/ai from the environment; nothing else knows.
const aiClient = createAiClientFromEnv(env);
const ai = aiClient ? { ai: aiClient } : undefined;
logger.info(
  `AI suggestions are ${
    aiClient ? `enabled (${aiClient.provider}: ${aiClient.model})` : 'not configured'
  }`,
);

const repos = createSupabaseRepositories(createSupabaseAdmin(env));

const app = createApp({
  env,
  logger,
  repos,
  verifyToken: createSupabaseTokenVerifier(env.SUPABASE_URL),
  // Five seconds: a page's burst of requests shares one profile read. The owner's choice
  // (2026-11-27), knowing a change made outside this process takes that long to apply.
  profileCacheMs: 5000,
  googleAds,
  shopify,
  ai,
});

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}/api/v1`);
});

const stopBackgroundJobs = startBackgroundJobs(
  { repos, logger, shopify },
  { shopifySyncIntervalMinutes: env.SHOPIFY_SYNC_INTERVAL_MINUTES },
);

function shutdown(signal: string) {
  stopBackgroundJobs();
  logger.info(`${signal} received, shutting down`);
  server.close(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
