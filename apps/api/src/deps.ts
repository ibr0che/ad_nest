import type { Logger } from 'pino';
import type { Env } from './config/env';
import { createAiClientFromEnv } from './lib/ai';
import { createEmailSenderFromEnv } from './lib/email';
import { createGoogleAdsClient } from './lib/googleAds';
import { createSecretBox } from './lib/secretBox';
import { createShopifyClient } from './lib/shopify';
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

  // Billing: Stripe's webhooks set each organization's plan.
  const stripe =
    env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_PLANS
      ? {
          client: createStripeClient({
            secretKey: env.STRIPE_SECRET_KEY,
            webhookSecret: env.STRIPE_WEBHOOK_SECRET,
          }),
          pricePlans: env.STRIPE_PRICE_PLANS,
        }
      : undefined;
  logger.info(
    stripe
      ? `Stripe billing is enabled (${stripe.pricePlans.size} prices); webhooks go to /api/v1/webhooks/stripe`
      : 'Stripe billing is not configured',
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
  return { repos, googleAds, shopify, stripe, email, webOrigin };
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
  return aiClient ? { ai: aiClient } : undefined;
}
