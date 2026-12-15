import type { Logger } from 'pino';
import type { Env } from './config/env';
import { createAiClientFromEnv } from './lib/ai';
import { createEmailSenderFromEnv } from './lib/email';
import { createGoogleAdsClient } from './lib/googleAds';
import { createSecretBox } from './lib/secretBox';
import { createShopifyClient } from './lib/shopify';
import { createTikTokClient } from './lib/tiktok';
import { createMetaClient } from './lib/meta';
import { createStripeClient } from './lib/stripe';
import { createSupabaseAdmin } from './lib/supabase';
import { createSupabaseRepositories } from './repositories/supabase';
import { createSandboxProviderFromEnv } from './lib/sandbox';
import { createSandboxService } from './services/sandboxService';

/**
 * Everything with I/O, built from the environment. Shared by the API (`server.ts`) and the
 * background worker (`worker.ts`), so both talk to the same database and vendors the same
 * way. Each connector is present only when its settings are complete.
 */
export function createDepsFromEnv(env: Env, logger: Logger) {
  const publicUrl = env.API_PUBLIC_URL ?? `http://localhost:${env.PORT}`;
  // Shopify only delivers webhooks over HTTPS.
  const webhookBase =
    env.WEBHOOK_PUBLIC_URL ?? (publicUrl.startsWith('https://') ? publicUrl : undefined);

  // Linking Google Ads needs the OAuth client and the key that encrypts stored tokens.
  const googleAds =
    env.GOOGLE_ADS_CLIENT_ID && env.GOOGLE_ADS_CLIENT_SECRET && env.CONNECTIONS_ENCRYPTION_KEY
      ? {
          client: createGoogleAdsClient({
            clientId: env.GOOGLE_ADS_CLIENT_ID,
            clientSecret: env.GOOGLE_ADS_CLIENT_SECRET,
          }),
          box: createSecretBox(env.CONNECTIONS_ENCRYPTION_KEY),
          redirectUri: new URL('/api/v1/connections/google-ads/callback', publicUrl).toString(),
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
          redirectUri: new URL('/api/v1/connections/shopify/callback', publicUrl).toString(),
          webhookUri: webhookBase
            ? new URL('/api/v1/webhooks/shopify', webhookBase).toString()
            : undefined,
        }
      : undefined;
  logger.info(`Shopify connections are ${shopify ? 'enabled' : 'not configured'}`);
  if (shopify) {
    logger.info(
      shopify.webhookUri
        ? `Shopify webhooks go to ${shopify.webhookUri}`
        : 'Shopify webhooks are off (no https WEBHOOK_PUBLIC_URL); stores sync on schedule only',
    );
  }

  // Linking TikTok ad accounts needs the developer app's id, secret and authorization
  // address (which already names the redirect address registered on the app).
  const tiktok =
    env.TIKTOK_APP_ID &&
    env.TIKTOK_APP_SECRET &&
    env.TIKTOK_AUTHORIZATION_URL &&
    env.CONNECTIONS_ENCRYPTION_KEY
      ? {
          client: createTikTokClient({ appId: env.TIKTOK_APP_ID, secret: env.TIKTOK_APP_SECRET }),
          box: createSecretBox(env.CONNECTIONS_ENCRYPTION_KEY),
          authorizationUrl: env.TIKTOK_AUTHORIZATION_URL,
        }
      : undefined;
  logger.info(
    tiktok
      ? `TikTok connections are enabled; TikTok must redirect to ${new URL('/api/tiktok/callback', publicUrl).toString()}`
      : 'TikTok connections are not configured',
  );

  // Meta ad accounts (read only): the Meta app, its Login for Business configuration and the
  // callback address registered on the app.
  const meta =
    env.META_APP_ID &&
    env.META_APP_SECRET &&
    env.META_LOGIN_CONFIG_ID &&
    env.META_REDIRECT_URI &&
    env.CONNECTIONS_ENCRYPTION_KEY
      ? {
          client: createMetaClient({
            appId: env.META_APP_ID,
            appSecret: env.META_APP_SECRET,
            apiVersion: env.META_API_VERSION,
          }),
          box: createSecretBox(env.CONNECTIONS_ENCRYPTION_KEY),
          redirectUri: env.META_REDIRECT_URI,
          configId: env.META_LOGIN_CONFIG_ID,
        }
      : undefined;
  logger.info(
    meta
      ? `Meta connections are enabled (API ${meta.client.apiVersion}); Meta must redirect to ${meta.redirectUri}`
      : 'Meta connections are not configured',
  );

  // Customers' own Stripe accounts (read only): the Stripe App's client id and the key of the
  // Stripe account that owns the app.
  const stripe =
    env.STRIPE_CLIENT_ID && env.STRIPE_SECRET_KEY && env.CONNECTIONS_ENCRYPTION_KEY
      ? {
          client: createStripeClient({
            clientId: env.STRIPE_CLIENT_ID,
            secretKey: env.STRIPE_SECRET_KEY,
            webhookSecret: env.STRIPE_WEBHOOK_SECRET,
            appId: env.STRIPE_APP_ID,
            authorizeUrl: env.STRIPE_AUTHORIZE_URL,
          }),
          box: createSecretBox(env.CONNECTIONS_ENCRYPTION_KEY),
          redirectUri:
            env.STRIPE_REDIRECT_URI ??
            new URL('/api/integrations/stripe/callback', publicUrl).toString(),
          webhooks: env.STRIPE_WEBHOOK_SECRET !== undefined,
        }
      : undefined;
  logger.info(
    stripe
      ? `Stripe connections are enabled (${stripe.client.livemode ? 'live' : 'test'} mode); Stripe must redirect to ${stripe.redirectUri}; webhooks are ${stripe.webhooks ? 'on' : 'off (no STRIPE_WEBHOOK_SECRET)'}`
      : 'Stripe connections are not configured',
  );

  // Email AdNest sends itself: the daily approval email (services/approvalEmailService.ts).
  const email = createEmailSenderFromEnv(env);
  logger.info(
    email
      ? `Approval emails are enabled (${email.provider})`
      : 'Approval emails are not configured (no RESEND_API_KEY); none are sent',
  );

  const repos = createSupabaseRepositories(createSupabaseAdmin(env));
  // Where links in emails lead: the web app's first address.
  const webOrigin = env.CORS_ORIGIN[0] ?? 'http://localhost:5173';
  return { repos, googleAds, shopify, tiktok, meta, stripe, email, webOrigin };
}

/**
 * Sandboxes for running generated code (Daytona), when DAYTONA_API_KEY is set. Only the API
 * uses them. The service is always returned; without a key it refuses every request.
 */
export function createSandboxesFromEnv(env: Env, logger: Logger) {
  const provider = createSandboxProviderFromEnv(env);
  logger.info(
    provider
      ? `Sandboxes are enabled (${provider.name}; deleted at the latest ${env.SANDBOX_MAX_MINUTES} min after creation)`
      : 'Sandboxes are not configured',
  );
  return createSandboxService(provider, { logger, maxMinutes: env.SANDBOX_MAX_MINUTES });
}

/**
 * The AI model, if one is configured. Only the API needs it: the AI only writes proposals
 * into the approval queue, and which model answers is decided in lib/ai.
 */
export function createAiFromEnv(env: Env, logger: Logger) {
  const aiClient = createAiClientFromEnv(env);
  logger.info(
    `AI suggestions are ${
      aiClient
        ? `enabled (${aiClient.provider}: ${aiClient.model}${aiClient.settings ? `; ${aiClient.settings}` : ''})`
        : 'not configured'
    }`,
  );
  if (aiClient) {
    logger.info(
      `Knowledge search is ${
        aiClient.embeddings
          ? `enabled (${aiClient.embeddings.model})`
          : 'off (no AI_EMBEDDING_MODEL); knowledge is chosen by words only'
      }`,
    );
    logger.info(
      `Google Ads Help lookup is ${aiClient.helpSearch ? 'on (OpenRouter web search)' : 'off (OpenRouter only)'}`,
    );
  }
  return aiClient ? { ai: aiClient } : undefined;
}
