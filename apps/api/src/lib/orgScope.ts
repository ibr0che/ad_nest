import type { AuthUser } from '../types/auth';
import { forbidden } from './errors';

/**
 * Returns the organization a customer's queries must be scoped to.
 * Users with no organization have no organization data access at all.
 */
export function requireOrganizationId(user: AuthUser): string {
  if (!user.organizationId) {
    throw forbidden('Your account is not linked to an organization');
  }
  return user.organizationId;
}

/**
 * Guard for any code path that receives an organization id from outside the token
 * (URL, body, related row). Admins may access any organization; customers only their own.
 */
export function assertOrgAccess(user: AuthUser, organizationId: string): void {
  if (user.role === 'admin') return;
  if (user.organizationId !== organizationId) {
    throw forbidden();
  }
}
