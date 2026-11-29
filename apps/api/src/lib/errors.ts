import { ERROR_CODES, type ErrorCode } from '@adnest/shared';

/** An error that is safe to show to API clients. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string) => new AppError(400, ERROR_CODES.validation, message);
export const unauthorized = (message = 'Authentication required') =>
  new AppError(401, ERROR_CODES.unauthorized, message);
export const forbidden = (message = 'You do not have access to this resource') =>
  new AppError(403, ERROR_CODES.forbidden, message);
export const accountDisabled = () =>
  new AppError(403, ERROR_CODES.accountDisabled, 'This account has been disabled');
export const notFound = (message = 'Resource not found') =>
  new AppError(404, ERROR_CODES.notFound, message);
export const rateLimited = (message: string) => new AppError(429, ERROR_CODES.rateLimited, message);
export const conflict = (message: string) => new AppError(409, ERROR_CODES.conflict, message);
/** The organization's plan does not include this feature. */
export const notEntitled = (message: string) => new AppError(403, ERROR_CODES.notEntitled, message);
/** A limit of the organization's plan is used up for now. */
export const limitReached = (message: string) =>
  new AppError(403, ERROR_CODES.limitReached, message);
