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
     * Invites a person into an existing organization. Someone new receives an email
     * with a link to choose a password. Someone who already has an account but belongs
     * to no organization (for example after being removed) is added straight away,
     * with no email, and signs in as before. Only an owner may invite into their own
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
      let rejoined = false;
      try {
        userId = await repos.authAdmin.inviteUser({
          email: input.email,
          fullName: input.full_name,
          redirectTo: `${options.webOrigin}/reset-password`,
        });
      } catch (error) {
        if (error instanceof EmailAlreadyRegisteredError) {
          const existing = await repos.profiles.findByEmail(input.email);
          // Only a customer who is in no organization can be added. Someone in another
          // organization, platform staff, or a disabled account stays where they are.
          if (
            !existing ||
            existing.role !== 'customer' ||
            existing.organization_id !== null ||
            existing.disabled_at !== null
          ) {
            throw conflict('That email address already has an account');
          }
          userId = existing.id;
          rejoined = true;
        } else if (error instanceof InviteEmailRejectedError) {
          throw badRequest(
            error.reason === 'invalid'
              ? 'That email address cannot receive mail. Check it for typos.'
              : 'Invitations cannot be emailed to that address yet. Until a custom email (SMTP) provider is set up in Supabase, only your own Supabase team can receive them.',
          );
        } else if (error instanceof InviteEmailRateLimitedError) {
          throw rateLimited('Too many invitation emails were sent recently. Try again later.');
        } else {
          throw error;
        }
      }

      const owners = await repos.profiles.countOwners(organization.id);
      const orgRole = owners === 0 ? 'owner' : 'member';

      // The profile has no organization yet (new: the sign-up trigger made it so); place it now.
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
        metadata: {
          email: input.email,
          org_role: orgRole,
          ...(rejoined ? { rejoined: true } : {}),
        },
      });

      return profile;
    },
  };
}

export type InviteService = ReturnType<typeof createInviteService>;
