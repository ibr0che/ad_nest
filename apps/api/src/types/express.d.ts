import type { AuthUser } from './auth';
import type { ApiPrincipal } from '../zapier/auth';

declare global {
  namespace Express {
    interface Request {
      /** Set by the auth middleware on protected routes. */
      user?: AuthUser;
      /** Set by the access token check on `/zapier` routes only. */
      apiPrincipal?: ApiPrincipal;
    }
  }
}

export {};
