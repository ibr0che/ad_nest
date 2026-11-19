import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';
import { ERROR_CODES } from '@adnest/shared';

export type RateLimitOptions = { windowMs?: number; limit?: number };

export function createRateLimiter(options: RateLimitOptions = {}): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs ?? 15 * 60 * 1000,
    limit: options.limit ?? 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: { code: ERROR_CODES.rateLimited, message: 'Too many requests. Try again later.' },
      });
    },
  });
}
