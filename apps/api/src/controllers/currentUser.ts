import type { Request } from 'express';
import { unauthorized } from '../lib/errors';
import type { AuthUser } from '../types/auth';

/** Reads `req.user`, failing closed if a controller is ever mounted without the auth middleware. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
