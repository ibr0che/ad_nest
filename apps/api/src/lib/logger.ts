import type { IncomingMessage, ServerResponse } from 'node:http';
import pino, { type DestinationStream, type Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Env } from '../config/env';

/**
 * In development the default is `info`: start-up lines, warnings and errors, but not
 * a line for every successful request. Set LOG_LEVEL=debug to see those too.
 */
export function createLogger(
  env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>,
  destination?: DestinationStream,
): Logger {
  const options: pino.LoggerOptions = {
    level: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
    // Never write credentials to logs.
    redact: ['req.headers.authorization', 'req.headers.cookie'],
    ...(env.NODE_ENV === 'development' && !destination
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              // One short line per entry: no process id, host name or date.
              singleLine: true,
              translateTime: 'HH:MM:ss',
              ignore: 'pid,hostname',
            },
          },
        }
      : {}),
  };
  return destination ? pino(options, destination) : pino(options);
}

/** The path without its query string: redirects from Google and Shopify carry secrets there. */
const pathOf = (req: IncomingMessage) =>
  // originalUrl is the full path; inside a mounted router, url has lost its prefix.
  ((req as IncomingMessage & { originalUrl?: string }).originalUrl ?? req.url ?? '').split('?')[0];

/**
 * One line per request, at a level that matches how it went:
 * - success and browser preflights: `debug` (hidden unless LOG_LEVEL=debug)
 * - a refused request (4xx): `warn`
 * - a server error (5xx): nothing here, because the error handler logs it in full.
 */
export function createRequestLogger(logger: Logger) {
  const line = (req: IncomingMessage, res: ServerResponse, ms?: number) =>
    `${req.method} ${pathOf(req)} ${res.statusCode}${ms === undefined ? '' : ` ${ms}ms`}`;

  return pinoHttp({
    logger,
    customLogLevel: (_req, res) => {
      if (res.statusCode >= 500) return 'silent';
      if (res.statusCode >= 400) return 'warn';
      return 'debug';
    },
    customSuccessMessage: (req, res, responseTime) => line(req, res, Math.round(responseTime)),
    customErrorMessage: (req, res) => line(req, res),
    // The message says it all; the full request and response objects were most of the noise.
    serializers: { req: () => undefined, res: () => undefined, responseTime: () => undefined },
  });
}
