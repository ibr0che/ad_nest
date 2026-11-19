import type { AuthUser } from './auth';

declare global {
  namespace Express {
    interface Request {
      /** Set by the auth middleware on protected routes. */
      user?: AuthUser;
    }
  }
}

export {};
