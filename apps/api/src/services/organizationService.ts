import type {
  AuditLogEntry,
  Organization,
  OrgRole,
  PaginationQuery,
  Profile,
} from '@adnest/shared';
import { notFound } from '../lib/errors';
import { assertOrgAccess, requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { Page, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { changeOrgRole } from './ownership';

export function createOrganizationService(
  repos: Pick<Repositories, 'organizations' | 'profiles' | 'auditLog'>,
) {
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

    /** Everyone in the caller's own organization. */
    listMembers(user: AuthUser, page: PaginationQuery): Promise<Page<Profile>> {
      return repos.profiles.listByOrganization(requireOrganizationId(user), page);
    },

    /** Makes a colleague an owner or a member. Only owners may do this. */
    async updateMemberRole(actor: AuthUser, memberId: string, orgRole: OrgRole): Promise<Profile> {
      const organizationId = requireOrgOwner(actor);
      const target = await repos.profiles.findById(memberId);
      // Someone in another organization is reported exactly like someone who does not exist.
      if (!target || target.organization_id !== organizationId) {
        throw notFound('Team member not found');
      }
      return changeOrgRole(repos, actor, target, orgRole);
    },

    /** The audit history of the caller's own organization. */
    listActivity(user: AuthUser, page: PaginationQuery): Promise<Page<AuditLogEntry>> {
      return repos.auditLog.listByOrganization(requireOrganizationId(user), page);
    },
  };
}

export type OrganizationService = ReturnType<typeof createOrganizationService>;
