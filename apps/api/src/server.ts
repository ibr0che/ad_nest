import { createApp } from './app';
import { loadEnv } from './config/env';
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

const app = createApp({
  env,
  logger,
  repos: createSupabaseRepositories(createSupabaseAdmin(env)),
  verifyToken: createSupabaseTokenVerifier(env.SUPABASE_URL),
  googleAds,
  shopify,
});

const server = app.listen(env.PORT, () => {
  logger.info(`API listening on http://localhost:${env.PORT}/api/v1`);
});

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
