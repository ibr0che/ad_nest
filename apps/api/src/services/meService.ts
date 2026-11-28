import type { MeResponse, Profile, UpdateProfileInput } from '@adnest/shared';
import { unauthorized } from '../lib/errors';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

export function createMeService(
  repos: Pick<Repositories, 'profiles' | 'organizations' | 'auditLog'>,
) {
  return {
    async getMe(user: AuthUser): Promise<MeResponse> {
      // The whole web app waits for this answer, so the two reads go out together. The
      // sign-in check read the profile a moment ago and already knows its organization.
      const [profile, expected] = await Promise.all([
        repos.profiles.findById(user.id),
        user.organizationId ? repos.organizations.findById(user.organizationId) : null,
      ]);
      if (!profile) throw unauthorized('No profile exists for this user');

      // The profile read here is the one that counts: if it changed in between, ask again.
      const organization =
        profile.organization_id === user.organizationId
          ? expected
          : profile.organization_id
            ? await repos.organizations.findById(profile.organization_id)
            : null;
      return { user: profile, organization };
    },

    /** Changes the caller's own display name. Nothing else about a profile is self-service. */
    async updateProfile(user: AuthUser, input: UpdateProfileInput): Promise<Profile> {
      const profile = await repos.profiles.findById(user.id);
      if (!profile) throw unauthorized('No profile exists for this user');
      if (profile.full_name === input.full_name) return profile;

      const updated = await repos.profiles.update(user.id, { full_name: input.full_name });
      await repos.auditLog.insert({
        organization_id: profile.organization_id,
        actor_id: user.id,
        action: 'user.profile_updated',
        target_type: 'user',
        target_id: user.id,
        metadata: { email: profile.email, from: profile.full_name, to: input.full_name },
      });
      return updated;
    },
  };
}

export type MeService = ReturnType<typeof createMeService>;
