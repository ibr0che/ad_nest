import type { Profile } from '@adnest/shared';
import { badRequest, conflict, forbidden, notFound, rateLimited } from '../lib/errors';
import { assertOrgAccess } from '../lib/orgScope';
import {
  EmailAlreadyRegisteredError,
  InviteEmailRateLimitedError,
  InviteEmailRejectedError,
  type Repositories,
} from '../repositories/types';
import type { AuthUser } from '../types/auth';

type InviteInput = { email: string; full_name?: string };

export function createInviteService(
  repos: Pick<Repositories, 'profiles' | 'organizations' | 'auditLog' | 'authAdmin'>,
  options: { webOrigin: string },
) {
  return {
    /**
     * Invites a new person into an existing organization. They receive an email
     * with a link to choose a password. Only an owner may invite into their own
     * organization; admins may invite into any. The first person invited into an
     * organization that has no owner becomes its owner.
     */
    async inviteToOrganization(
      actor: AuthUser,
      organizationId: string,
      input: InviteInput,
    ): Promise<Profile> {
      assertOrgAccess(actor, organizationId);
      if (actor.role !== 'admin' && actor.orgRole !== 'owner') {
        throw forbidden('Only an owner of this organization can invite people');
      }

      const organization = await repos.organizations.findById(organizationId);
      if (!organization) throw notFound('Organization not found');

      let userId: string;
      try {
        userId = await repos.authAdmin.inviteUser({
          email: input.email,
          fullName: input.full_name,
          redirectTo: `${options.webOrigin}/reset-password`,
        });
      } catch (error) {
        if (error instanceof EmailAlreadyRegisteredError) {
          throw conflict('That email address already has an account');
        }
        if (error instanceof InviteEmailRejectedError) {
          throw badRequest(
            error.reason === 'invalid'
              ? 'That email address cannot receive mail. Check it for typos.'
              : 'Invitations cannot be emailed to that address yet. Until a custom email (SMTP) provider is set up in Supabase, only your own Supabase team can receive them.',
          );
        }
        if (error instanceof InviteEmailRateLimitedError) {
          throw rateLimited('Too many invitation emails were sent recently. Try again later.');
        }
        throw error;
      }

      const owners = await repos.profiles.countOwners(organization.id);
      const orgRole = owners === 0 ? 'owner' : 'member';

      // The sign-up trigger created the profile with no organization; place it now.
      const profile = await repos.profiles.update(userId, {
        organization_id: organization.id,
        org_role: orgRole,
      });

      await repos.auditLog.insert({
        organization_id: organization.id,
        actor_id: actor.id,
        action: 'user.invited',
        target_type: 'user',
        target_id: userId,
        metadata: { email: input.email, org_role: orgRole },
      });

      return profile;
    },
  };
}

export type InviteService = ReturnType<typeof createInviteService>;
