import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { Logger } from 'pino';
import { ERROR_CODES, ZAPIER_SCOPES, type ZapierScope } from '@adnest/shared';
import { forbidden, unauthorized } from '../lib/errors';
import type { OAuthGrantRepository, OAuthTokenRepository } from '../repositories/types';
import { hashSecret, looksLikeAccessToken } from './tokens';

/**
 * Who is calling `/zapier/*`: an organization, through a connection one of its owners
 * allowed (an OAuth grant). Nothing past the middleware below sees the token.
 */
export type ApiPrincipal = {
  organizationId: string;
  grantId: string;
  scopes: ZapierScope[];
};

/** Requests one connection may make a minute unless the server sets another number. */
export const DEFAULT_ZAPIER_RATE_LIMIT_PER_MINUTE = 120;
/** Refused calls with the same wrong credential one address may send a minute. */
const FAILED_PER_CREDENTIAL_PER_MINUTE = 60;
/** Refused calls of any kind one address may send a minute (Zapier's addresses are shared). */
const FAILED_PER_ADDRESS_PER_MINUTE = 1000;
/** Calls with a wrong client id or secret one address may send a minute. */
const WRONG_CLIENT_PER_ADDRESS_PER_MINUTE = 60;
/** `last_used_at` is written at most this often per connection. */
const TOUCH_EVERY_MS = 60_000;

function readBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token, ...rest] = header.trim().split(/\s+/);
  if (scheme?.toLowerCase() !== 'bearer' || !token || rest.length > 0) return null;
  return token;
}

const isScope = (value: string): value is ZapierScope =>
  (ZAPIER_SCOPES as readonly string[]).includes(value);

type Deps = {
  oauthTokens: Pick<OAuthTokenRepository, 'findByHash'>;
  oauthGrants: Pick<OAuthGrantRepository, 'findById' | 'touch'>;
  logger: Pick<Logger, 'warn'>;
  now?: () => number;
};

/**
 * Accepts only an AdNest access token (`Authorization: Bearer adn_at_…`), found by its
 * hash, not expired, of a connection that is not ended, and sets `req.apiPrincipal`. A
 * Supabase session token and a refresh token are refused here by their shape, and an
 * access token is refused everywhere else because it is not a session token. Every refusal
 * is a plain 401, which is what makes Zapier refresh and try again. The token and its hash
 * are never logged.
 */
export function createAccessTokenAuth({
  oauthTokens,
  oauthGrants,
  logger,
  now = Date.now,
}: Deps): RequestHandler {
  /** When each connection's last use was last written, by grant id. */
  const touched = new Map<string, number>();

  return async (req, _res, next) => {
    const sent = readBearerToken(req.headers.authorization);
    if (!sent) throw unauthorized('Missing access token');
    if (!looksLikeAccessToken(sent)) throw unauthorized('Invalid access token');

    const refused = () => unauthorized('Invalid or expired access token');
    const token = await oauthTokens.findByHash(hashSecret(sent));
    const nowMs = now();
    if (!token || token.kind !== 'access') throw refused();
    if (token.expires_at === null || Date.parse(token.expires_at) <= nowMs) throw refused();
    const grant = await oauthGrants.findById(token.grant_id);
    if (!grant || grant.revoked_at !== null) throw refused();

    req.apiPrincipal = {
      organizationId: grant.organization_id,
      grantId: grant.id,
      scopes: grant.scopes.filter(isScope),
    };

    // When it was last used: at most once a minute, and never a reason to fail the call.
    const last = Math.max(
      touched.get(grant.id) ?? 0,
      grant.last_used_at ? Date.parse(grant.last_used_at) || 0 : 0,
    );
    if (nowMs - last >= TOUCH_EVERY_MS) {
      touched.set(grant.id, nowMs);
      void oauthGrants.touch(grant.id, new Date(nowMs).toISOString()).catch((error: unknown) => {
        logger.warn(
          { err: error, grantId: grant.id },
          'Could not record when a Zapier connection was used',
        );
      });
    }
    next();
  };
}

/** Reads `req.apiPrincipal`, failing closed if a route is ever mounted without the check. */
export function currentPrincipal(req: Request): ApiPrincipal {
  if (!req.apiPrincipal) throw unauthorized('Missing access token');
  return req.apiPrincipal;
}

/** Refuses a connection that was not given this scope. */
export function requireScope(scope: ZapierScope): RequestHandler {
  return (req, _res, next) => {
    if (!currentPrincipal(req).scopes.includes(scope)) {
      throw forbidden(`This connection does not have the "${scope}" permission`);
    }
    next();
  };
}

type LimiterOptions = NonNullable<Parameters<typeof rateLimit>[0]>;

const tooMany = (
  body: object = {
    error: { code: ERROR_CODES.rateLimited, message: 'Too many requests. Try again later.' },
  },
): LimiterOptions => ({
  windowMs: 60_000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, res, _next, options) => {
    if (!res.getHeader('Retry-After')) {
      res.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
    }
    res.status(429).json(body);
  },
});

const address = (req: Request) => ipKeyGenerator(req.ip ?? '');

/** Counts only the calls whose answer has one of these statuses. */
const onlyWhen = (statuses: number[]): LimiterOptions => ({
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => !statuses.includes(res.statusCode),
});

const inOrder =
  (...limiters: RequestHandler[]): RequestHandler =>
  (req, res, next) => {
    const run = (index: number, error?: unknown): void => {
      const limiter = limiters[index];
      if (error || !limiter) return next(error);
      void limiter(req, res, (failure?: unknown) => run(index + 1, failure));
    };
    run(0);
  };

/**
 * The limit on calls made through one connection, counted in this process's memory per
 * grant (so two API processes each allow the full number). Mounted after the token check.
 */
export function createGrantRateLimiter(perMinute?: number): RequestHandler {
  return rateLimit({
    ...tooMany(),
    limit: perMinute ?? DEFAULT_ZAPIER_RATE_LIMIT_PER_MINUTE,
    keyGenerator: (req) => req.apiPrincipal?.grantId ?? 'no-grant',
  });
}

/**
 * Slows wrong access tokens. Only refused calls (401) count, and they are counted per
 * address AND per token sent: Zapier shares its addresses between all its users, so one
 * person's ended connection in a loop must never hold back another organization's working
 * token from the same address. A second, much higher count per address alone caps how many
 * unknown tokens an address can make AdNest look up. Mounted before the token check.
 */
export function createFailedTokenLimiter(): RequestHandler {
  return inOrder(
    rateLimit({
      ...tooMany(),
      ...onlyWhen([401]),
      limit: FAILED_PER_ADDRESS_PER_MINUTE,
      keyGenerator: address,
    }),
    rateLimit({
      ...tooMany(),
      ...onlyWhen([401]),
      limit: FAILED_PER_CREDENTIAL_PER_MINUTE,
      // The hash, never the token itself, so no token is held in the limiter's memory.
      keyGenerator: (req) => `${address(req)}|${hashSecret(req.headers.authorization ?? '')}`,
    }),
  );
}

/**
 * The limits of the public OAuth endpoints (/oauth/token, /oauth/revoke), which the general
 * limiter leaves alone because Zapier's servers call them for all its users from shared
 * addresses. Only refused calls count:
 * - a wrong client id or secret (401), per address: nobody but Zapier should ever call;
 * - a refused code or token (400), per address and per value sent, so one person's dead
 *   refresh token in a loop never holds back anyone else's refresh;
 * - every refusal, per address, at a much higher number.
 * Mounted after the body is read. Answers in OAuth's error shape.
 */
export function createOAuthEndpointLimiter(): RequestHandler {
  const options = tooMany({
    error: 'temporarily_unavailable',
    error_description: 'Too many requests. Try again later.',
  });
  const sent = (req: Request): string => {
    const body: unknown = req.body;
    if (typeof body !== 'object' || body === null) return '';
    const { code, refresh_token: refreshToken, token } = body as Record<string, unknown>;
    return [code, refreshToken, token].find((value) => typeof value === 'string') ?? '';
  };
  return inOrder(
    rateLimit({
      ...options,
      ...onlyWhen([400, 401]),
      limit: FAILED_PER_ADDRESS_PER_MINUTE,
      keyGenerator: address,
    }),
    rateLimit({
      ...options,
      ...onlyWhen([401]),
      limit: WRONG_CLIENT_PER_ADDRESS_PER_MINUTE,
      keyGenerator: address,
    }),
    rateLimit({
      ...options,
      ...onlyWhen([400]),
      limit: FAILED_PER_CREDENTIAL_PER_MINUTE,
      // The hash, never the value itself.
      keyGenerator: (req) => `${address(req)}|${hashSecret(sent(req))}`,
    }),
  );
}
