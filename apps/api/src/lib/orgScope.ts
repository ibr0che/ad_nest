import type { AuthUser } from '../types/auth';
import { forbidden } from './errors';

/**
 * Returns the organization a customer's queries must be scoped to.
 * Users with no organization have no organization data access at all.
 */
export function requireOrganizationId(user: AuthUser): string {
  // Platform staff act through the admin routes, never as a member of an organization,
  // even if their profile still names one.
  if (user.role === 'admin' || !user.organizationId) {
    throw forbidden('Your account is not linked to an organization');
  }
  return user.organizationId;
}

/**
 * For actions that manage an organization's people. Returns the organization id
 * of a caller who is an owner of it; everyone else is refused.
 */
export function requireOrgOwner(user: AuthUser): string {
  const organizationId = requireOrganizationId(user);
  if (user.orgRole !== 'owner') {
    throw forbidden('Only an owner of this organization can do that');
  }
  return organizationId;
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
