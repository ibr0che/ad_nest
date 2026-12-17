import cors from 'cors';
import express, { type Express } from 'express';
import { AVATAR_CONTENT_TYPES, AVATAR_MAX_BYTES } from '@adnest/shared';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Env } from './config/env';
import type { AiClient } from './lib/ai';
import type { GoogleAdsConnectDeps } from './services/googleAdsConnectService';
import type { ShopifyDeps } from './services/shopifyService';
import type { TikTokConnectDeps } from './services/tiktokConnectService';
import type { MetaDeps } from './services/metaService';
import type { StripeDeps } from './services/stripeService';
import { createRequestLogger } from './lib/logger';
import { createProfileCache } from './lib/profileCache';
import type { TokenVerifier } from './lib/tokenVerifier';
import { createAuthMiddleware } from './middleware/auth';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler';
import { createRateLimiter, type RateLimitOptions } from './middleware/rateLimit';
import type { Repositories } from './repositories/types';
import { createV1Router } from './routes';
import { createShopifyWebhookHandler } from './services/shopifyWebhooks';
import { createStripeWebhookHandler } from './services/stripeWebhooks';
import { createEntitlementService } from './entitlements/service';
import type { EmailSender } from './lib/email';
import type { AiPrices } from './billing/aiMetering';
import type { SandboxService } from './services/sandboxService';
import type { ZapierOAuthConfig } from './zapier/oauth';

export type AppDeps = {
  env: Pick<Env, 'NODE_ENV' | 'CORS_ORIGIN'> & Partial<Pick<Env, 'TRUST_PROXY'>>;
  logger: Logger;
  repos: Repositories;
  verifyToken: TokenVerifier;
  rateLimit?: RateLimitOptions;
  /**
   * How long the sign-in check may reuse a caller's profile, in milliseconds (see
   * lib/profileCache.ts). Absent or 0: the profile is read on every request.
   */
  profileCacheMs?: number;
  /**
   * How long a plan and its overrides may be reused per organization, in milliseconds (see
   * entitlements/service.ts). Absent or 0: read on every check.
   */
  entitlementCacheMs?: number;
  /** The clock the profile cache uses; tests replace it. */
  now?: () => number;
  /** Present only when the server is configured to link Google Ads accounts. */
  googleAds?: Omit<GoogleAdsConnectDeps, 'logger'>;
  /** Present only when the server is configured to link Shopify stores. */
  shopify?: Omit<ShopifyDeps, 'logger'>;
  /** Present only when the server is configured to link TikTok ad accounts. */
  tiktok?: Omit<TikTokConnectDeps, 'logger'>;
  /** Present only when the server is configured to connect Meta ad accounts. */
  meta?: Omit<MetaDeps, 'logger'>;
  /**
   * Present only when the server is configured to connect customers' Stripe accounts.
   * `webhooks`: receive Stripe's events too (the client then needs a webhook secret).
   */
  stripe?: StripeDeps & { webhooks?: boolean };
  /** The email service; absent, AdNest sends no email of its own. */
  email?: EmailSender;
  /** Model prices for the internal AI cost estimate (AI_PRICES). */
  aiPrices?: AiPrices;
  /** Save each AI call's prompt and answer to ai_contexts (AI_CONTEXT_RECORDING). */
  aiContextRecording?: boolean;
  /** Present only when the server has an AI model configured. */
  ai?: { ai: AiClient; now?: () => Date };
  /** Sandboxes for running generated code (admin test endpoint only, for now). */
  sandboxes?: SandboxService;
  /** Requests one Zapier connection may make a minute (ZAPIER_RATE_LIMIT_PER_MINUTE). */
  zapierRateLimitPerMinute?: number;
  /** The OAuth client Zapier connects as (ZAPIER_OAUTH_*); absent, nothing can connect. */
  zapierOAuth?: ZapierOAuthConfig;
};

/** Builds the Express app. All I/O dependencies are injected so tests can replace them. */
export function createApp({
  env,
  logger,
  repos: givenRepos,
  verifyToken,
  rateLimit,
  profileCacheMs = 0,
  entitlementCacheMs = 0,
  now,
  googleAds,
  shopify,
  tiktok,
  meta,
  stripe,
  email,
  ai,
  aiPrices,
  aiContextRecording = false,
  sandboxes,
  zapierRateLimitPerMinute,
  zapierOAuth,
}: AppDeps): Express {
  const app = express();
  const profileCache =
    profileCacheMs > 0 ? createProfileCache(givenRepos, profileCacheMs, now) : null;
  // With the cache on, everything writes through repositories that keep it correct.
  const repos = profileCache?.repos ?? givenRepos;

  // Behind a host's proxy every request arrives from the proxy's address. Trusting exactly
  // the number of proxies in front gives the visitor's own address to the rate limiter.
  if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);

  app.use(helmet());
  // Only this check reads through the cache; services always read the database.
  const entitlements = createEntitlementService(repos, {
    ttlMs: entitlementCacheMs,
    now,
    logger,
  });
  // Shopify's webhooks: before the rate limiter (Shopify sends bursts from shared
  // addresses) and before the JSON parser (the signature covers the raw body).
  if (shopify) {
    app.post(
      '/api/v1/webhooks/shopify',
      express.raw({ type: () => true, limit: '1mb' }),
      createShopifyWebhookHandler(repos, { client: shopify.client, logger, now }),
    );
  }
  // Stripe's webhooks, for the same two reasons. The address is the one given to Stripe.
  if (stripe?.webhooks) {
    app.post(
      '/api/webhooks/stripe',
      express.raw({ type: () => true, limit: '1mb' }),
      createStripeWebhookHandler(repos, { client: stripe.client, logger, now }),
    );
  }
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
    }),
  );
  // Zapier calls from addresses it shares between all its users, so `/zapier` (limited per
  // connection, and per address for wrong tokens) and the OAuth token endpoints under
  // `/oauth` have limits of their own in their routers instead of this one.
  // Off in development: every local request shares one address and a page's queries reach
  // the limit within minutes. Tests (NODE_ENV=test) and production keep it.
  app.use(
    createRateLimiter({
      ...rateLimit,
      skip: (req) =>
        env.NODE_ENV === 'development' ||
        req.path.startsWith('/api/v1/zapier/') ||
        req.path.startsWith('/api/v1/oauth/'),
    }),
  );
  app.use(createRequestLogger(logger));
  // A profile picture arrives as the image file itself (checked again in the service).
  app.use(
    '/api/v1/me/avatar',
    express.raw({ type: [...AVATAR_CONTENT_TYPES], limit: AVATAR_MAX_BYTES }),
  );
  app.use(express.json({ limit: '100kb' }));

  const authenticate = createAuthMiddleware({
    verifyToken,
    profiles: profileCache ?? repos.profiles,
  });
  const v1 = createV1Router({
    repos,
    logger,
    authenticate,
    entitlements,
    googleAds: googleAds ? { ...googleAds, logger } : undefined,
    shopify: shopify ? { ...shopify, logger } : undefined,
    tiktok: tiktok ? { ...tiktok, logger } : undefined,
    meta: meta ? { ...meta, logger } : undefined,
    stripe,
    ai: { ai: ai?.ai ?? null, now: ai?.now, logger },
    aiPrices,
    aiContextRecording,
    sandboxes,
    email,
    zapierRateLimitPerMinute,
    zapierOAuth,
    now,
    // Invitation links point at the web app, which is the first allowed origin.
    webOrigin: env.CORS_ORIGIN[0] ?? 'http://localhost:5173',
  });
  app.use('/api/v1', v1);
  // TikTok's three addresses are also reachable without the version: /api/tiktok/callback is
  // the redirect address registered on the TikTok developer app, and must not change with
  // the API's version. They are the same routes as /api/v1/tiktok/*, with the same checks.
  app.use('/api/tiktok', (req, res, next) => {
    req.url = `/tiktok${req.url}`;
    v1(req, res, next);
  });

  // Meta's addresses as first specified, without the version: /api/integrations/meta/* and
  // /api/meta/*. The same routes as /api/v1/integrations/meta/* and /api/v1/meta/*. Stripe's
  // are under /api/integrations/stripe/* the same way.
  app.use('/api/integrations', (req, res, next) => {
    req.url = `/integrations${req.url}`;
    v1(req, res, next);
  });
  app.use('/api/meta', (req, res, next) => {
    req.url = `/meta${req.url}`;
    v1(req, res, next);
  });

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
