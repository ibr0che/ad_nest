import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Env } from './config/env';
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
};

/** Builds the Express app. All I/O dependencies are injected so tests can replace them. */
export function createApp({ env, logger, repos, verifyToken, rateLimit }: AppDeps): Express {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      methods: ['GET', 'PATCH', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
    }),
  );
  app.use(createRateLimiter(rateLimit));
  app.use(pinoHttp({ logger }));
  app.use(express.json({ limit: '100kb' }));

  const authenticate = createAuthMiddleware({ verifyToken, profiles: repos.profiles });
  app.use('/api/v1', createV1Router({ repos, authenticate }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
