import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Env } from './config/env';
import type { GoogleAdsConnectDeps } from './services/googleAdsConnectService';
import type { ShopifyDeps } from './services/shopifyService';
import { createRequestLogger } from './lib/logger';
import type { TokenVerifier } from './lib/tokenVerifier';
import { createAuthMiddleware } from './middleware/auth';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler';
import { createRateLimiter, type RateLimitOptions } from './middleware/rateLimit';
import type { Repositories } from './repositories/types';
import { createV1Router } from './routes';

export type AppDeps = {
  env: Pick<Env, 'NODE_ENV' | 'CORS_ORIGIN'>;
  logger: Logger;
  repos: Repositories;
  verifyToken: TokenVerifier;
  rateLimit?: RateLimitOptions;
  /** Present only when the server is configured to link Google Ads accounts. */
  googleAds?: Omit<GoogleAdsConnectDeps, 'logger'>;
  /** Present only when the server is configured to link Shopify stores. */
  shopify?: Omit<ShopifyDeps, 'logger'>;
};

/** Builds the Express app. All I/O dependencies are injected so tests can replace them. */
export function createApp({
  env,
  logger,
  repos,
  verifyToken,
  rateLimit,
  googleAds,
  shopify,
}: AppDeps): Express {
  const app = express();

  app.use(helmet());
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

  const authenticate = createAuthMiddleware({ verifyToken, profiles: repos.profiles });
  app.use(
    '/api/v1',
    createV1Router({
      repos,
      authenticate,
      googleAds: googleAds ? { ...googleAds, logger } : undefined,
      shopify: shopify ? { ...shopify, logger } : undefined,
      // Invitation links point at the web app, which is the first allowed origin.
      webOrigin: env.CORS_ORIGIN[0] ?? 'http://localhost:5173',
    }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
