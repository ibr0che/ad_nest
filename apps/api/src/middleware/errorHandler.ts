import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { ERROR_CODES, type ApiErrorBody } from '@adnest/shared';
import { AppError, notFound } from '../lib/errors';

export const notFoundHandler: RequestHandler = (req) => {
  throw notFound(`No route for ${req.method} ${req.path}`);
};

function body(code: string, message: string): ApiErrorBody {
  return { error: { code, message } };
}

function clientStatusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

/**
 * The single place errors become responses. Always `{ error: { code, message } }`.
 * Unexpected errors are logged in full and returned as a generic 500 with no detail,
 * so stack traces and internal messages never reach clients.
 */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  // Express identifies error handlers by their four-argument signature.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  return (error: unknown, req, res, _next) => {
    if (error instanceof AppError) {
      res.status(error.status).json(body(error.code, error.message));
      return;
    }

    if (error instanceof ZodError) {
      const message = error.issues
        .map((issue) =>
          issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
        )
        .join('; ');
      res.status(400).json(body(ERROR_CODES.validation, message));
      return;
    }

    // Errors raised by Express/body-parser for bad client input (malformed JSON, too large).
    const clientStatus = clientStatusOf(error);
    if (clientStatus) {
      res
        .status(clientStatus)
        .json(body(ERROR_CODES.validation, 'The request could not be processed'));
      return;
    }

    logger.error({ err: error, method: req.method, path: req.path }, 'Unhandled error');
    res.status(500).json(body(ERROR_CODES.internal, 'Something went wrong'));
  };
}
