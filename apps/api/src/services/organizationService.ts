import type { Organization } from '@adnest/shared';
import { notFound } from '../lib/errors';
import { assertOrgAccess, requireOrganizationId } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

export function createOrganizationService(repos: Pick<Repositories, 'organizations'>) {
  async function getOrganizationById(
    user: AuthUser,
    organizationId: string,
  ): Promise<Organization> {
    assertOrgAccess(user, organizationId);
    const organization = await repos.organizations.findById(organizationId);
    if (!organization) throw notFound('Organization not found');
    return organization;
  }

  return {
    /** Reads one organization, enforcing that the caller is allowed to see it. */
    getOrganizationById,

    /** The caller's own organization. The id comes from their profile, never from the request. */
    getCurrentOrganization(user: AuthUser): Promise<Organization> {
      return getOrganizationById(user, requireOrganizationId(user));
    },
  };
}

export type OrganizationService = ReturnType<typeof createOrganizationService>;
