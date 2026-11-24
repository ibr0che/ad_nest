import type { MeResponse, Profile, UpdateProfileInput } from '@adnest/shared';
import { unauthorized } from '../lib/errors';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

export function createMeService(
  repos: Pick<Repositories, 'profiles' | 'organizations' | 'auditLog'>,
) {
  return {
    async getMe(user: AuthUser): Promise<MeResponse> {
      const profile = await repos.profiles.findById(user.id);
      if (!profile) throw unauthorized('No profile exists for this user');

      const organization = profile.organization_id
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
