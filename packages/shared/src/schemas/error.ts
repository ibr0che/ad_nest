import { z } from 'zod';

/** Every API error response has this shape. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

export const ERROR_CODES = {
  unauthorized: 'unauthorized',
  forbidden: 'forbidden',
  accountDisabled: 'account_disabled',
  notFound: 'not_found',
  validation: 'validation_error',
  conflict: 'conflict',
  rateLimited: 'rate_limited',
  // The organization's plan does not include this, or a plan limit is used up.
  notEntitled: 'not_entitled',
  limitReached: 'limit_reached',
  // Meta's Marketing API refused or failed; each says what to do.
  metaPermissionMissing: 'meta_permission_missing',
  metaTokenExpired: 'meta_token_expired',
  metaAccountUnavailable: 'meta_account_unavailable',
  metaApiFailed: 'meta_api_failed',
  notImplemented: 'not_implemented',
  internal: 'internal_error',
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
