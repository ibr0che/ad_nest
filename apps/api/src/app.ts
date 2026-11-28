import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Env } from './config/env';
import type { AiClient } from './lib/ai';
import type { GoogleAdsConnectDeps } from './services/googleAdsConnectService';
import type { ShopifyDeps } from './services/shopifyService';
import { createRequestLogger } from './lib/logger';
import { createProfileCache } from './lib/profileCache';
import type { TokenVerifier } from './lib/tokenVerifier';
import { createAuthMiddleware } from './middleware/auth';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler';
import { createRateLimiter, type RateLimitOptions } from './middleware/rateLimit';
import type { Repositories } from './repositories/types';
import { createV1Router } from './routes';
import { createShopifyWebhookHandler } from './services/shopifyWebhooks';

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
  /** The clock the profile cache uses; tests replace it. */
  now?: () => number;
  /** Present only when the server is configured to link Google Ads accounts. */
  googleAds?: Omit<GoogleAdsConnectDeps, 'logger'>;
  /** Present only when the server is configured to link Shopify stores. */
  shopify?: Omit<ShopifyDeps, 'logger'>;
  /** Present only when the server has an AI model configured. */
  ai?: { ai: AiClient; now?: () => Date };
};

/** Builds the Express app. All I/O dependencies are injected so tests can replace them. */
export function createApp({
  env,
  logger,
  repos: givenRepos,
  verifyToken,
  rateLimit,
  profileCacheMs = 0,
  now,
  googleAds,
  shopify,
  ai,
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
  // Shopify's webhooks: before the rate limiter (Shopify sends bursts from shared
  // addresses) and before the JSON parser (the signature covers the raw body).
  if (shopify) {
    app.post(
      '/api/v1/webhooks/shopify',
      express.raw({ type: () => true, limit: '1mb' }),
      createShopifyWebhookHandler(repos, { client: shopify.client, logger, now }),
    );
  }
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
    }),
  );
  app.use(createRateLimiter(rateLimit));
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: '100kb' }));

  // Only this check reads through the cache; services always read the database.
  const authenticate = createAuthMiddleware({
    verifyToken,
    profiles: profileCache ?? repos.profiles,
  });
  app.use(
    '/api/v1',
    createV1Router({
      repos,
      logger,
      authenticate,
      googleAds: googleAds ? { ...googleAds, logger } : undefined,
      shopify: shopify ? { ...shopify, logger } : undefined,
      ai: { ai: ai?.ai ?? null, now: ai?.now, logger },
      // Invitation links point at the web app, which is the first allowed origin.
      webOrigin: env.CORS_ORIGIN[0] ?? 'http://localhost:5173',
    }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
