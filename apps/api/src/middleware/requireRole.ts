import type { RequestHandler } from 'express';
import type { Role } from '@adnest/shared';
import { forbidden, unauthorized } from '../lib/errors';

/** Allows the request only if the authenticated user has one of the given roles. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) throw forbidden();
    next();
  };
}
