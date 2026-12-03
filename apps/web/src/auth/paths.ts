import type { Role } from '@adnest/shared';

/** Where each role lands after signing in. */
export function homePathFor(role: Role): string {
  return role === 'admin' ? '/admin' : '/app';
}

/** The consent page a tool connecting with OAuth (Zapier) sends the browser to. */
export const OAUTH_AUTHORIZE_PATH = '/oauth/authorize';
