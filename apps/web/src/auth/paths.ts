import type { Role } from '@adnest/shared';

/** Where each role lands after signing in. */
export function homePathFor(role: Role): string {
  return role === 'admin' ? '/admin' : '/app';
}
