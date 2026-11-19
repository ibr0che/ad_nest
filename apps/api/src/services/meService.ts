import type { MeResponse } from '@adnest/shared';
import { unauthorized } from '../lib/errors';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

export function createMeService(repos: Pick<Repositories, 'profiles' | 'organizations'>) {
  return {
    async getMe(user: AuthUser): Promise<MeResponse> {
      const profile = await repos.profiles.findById(user.id);
      if (!profile) throw unauthorized('No profile exists for this user');

      const organization = profile.organization_id
        ? await repos.organizations.findById(profile.organization_id)
        : null;
      return { user: profile, organization };
    },
  };
}

export type MeService = ReturnType<typeof createMeService>;
