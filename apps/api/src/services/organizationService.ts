import type {
  AuditLogEntry,
  Organization,
  OrgRole,
  PaginationQuery,
  Profile,
} from '@adnest/shared';
import { conflict, notFound } from '../lib/errors';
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

    /** Renames the caller's own organization. Only owners may do this. */
    async renameOrganization(actor: AuthUser, name: string): Promise<Organization> {
      const organizationId = requireOrgOwner(actor);
      const organization = await repos.organizations.findById(organizationId);
      if (!organization) throw notFound('Organization not found');
      if (organization.name === name) return organization;

      const renamed = await repos.organizations.rename(organizationId, name);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'organization.renamed',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { name, from: organization.name, to: name },
      });
      return renamed;
    },

    /** Marks business setup finished. Idempotent: a second call changes and logs nothing. */
    async completeBusinessSetup(actor: AuthUser): Promise<Organization> {
      const organizationId = requireOrgOwner(actor);
      const organization = await repos.organizations.findById(organizationId);
      if (!organization) throw notFound('Organization not found');
      if (organization.business_setup_completed_at) return organization;

      const { organization: done, changed } =
        await repos.organizations.markBusinessSetupComplete(organizationId);
      // A request that lost the race changed nothing, so it logs nothing.
      if (!changed) return done;
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'organization.business_setup_completed',
        target_type: 'organization',
        target_id: organizationId,
        metadata: {},
      });
      return done;
    },

    /**
     * Takes a colleague out of the organization. Only owners may do this. The person
     * keeps their account but no longer sees anything of this organization.
     */
    async removeMember(actor: AuthUser, memberId: string): Promise<void> {
      const organizationId = requireOrgOwner(actor);
      const target = await repos.profiles.findById(memberId);
      if (!target || target.organization_id !== organizationId) {
        throw notFound('Team member not found');
      }
      // Also guarantees the organization keeps an owner: the caller is one and stays.
      if (target.id === actor.id) {
        throw conflict('You cannot remove yourself from your organization');
      }

      await repos.profiles.update(target.id, { organization_id: null, org_role: 'member' });
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'user.removed_from_org',
        target_type: 'user',
        target_id: target.id,
        metadata: { email: target.email },
      });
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
    /**
     * The organization's history. An entry whose actor is not on the team now says whether
     * that was AdNest staff (an admin) or a former member, and nothing more about them.
     */
    async listActivity(user: AuthUser, page: PaginationQuery): Promise<Page<AuditLogEntry>> {
      const organizationId = requireOrganizationId(user);
      const result = await repos.auditLog.listByOrganization(organizationId, page);
      const actors = [
        ...new Set(result.data.map((entry) => entry.actor_id).filter((id) => id !== null)),
      ];
      const kinds = new Map<string, AuditLogEntry['actor_kind']>(
        await Promise.all(
          actors.map(async (id) => {
            const actor = await repos.profiles.findById(id);
            const kind: AuditLogEntry['actor_kind'] =
              actor?.organization_id === organizationId
                ? null
                : actor?.role === 'admin'
                  ? 'admin'
                  : 'former_member';
            return [id, kind] as const;
          }),
        ),
      );
      return {
        ...result,
        data: result.data.map((entry) => ({
          ...entry,
          actor_kind: entry.actor_id ? (kinds.get(entry.actor_id) ?? null) : null,
        })),
      };
    },
  };
}

export type OrganizationService = ReturnType<typeof createOrganizationService>;
