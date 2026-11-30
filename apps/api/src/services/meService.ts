import { randomUUID } from 'node:crypto';
import {
  AVATAR_MAX_BYTES,
  type MeResponse,
  type Profile,
  type UpdateProfileInput,
} from '@adnest/shared';
import { badRequest, unauthorized } from '../lib/errors';
import { IMAGE_EXTENSIONS, imageTypeOf } from '../lib/imageType';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

export function createMeService(
  repos: Pick<Repositories, 'profiles' | 'organizations' | 'auditLog' | 'avatarFiles'>,
) {
  async function ownProfile(user: AuthUser): Promise<Profile> {
    const profile = await repos.profiles.findById(user.id);
    if (!profile) throw unauthorized('No profile exists for this user');
    return profile;
  }

  /** The old file goes after the profile points elsewhere; one left behind harms nothing. */
  async function removeQuietly(path: string | null) {
    if (!path) return;
    try {
      await repos.avatarFiles.remove(path);
    } catch {
      // An unreferenced picture is only wasted space.
    }
  }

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

    /**
     * Replaces the caller's own profile picture. The type is read from the file itself; the
     * file gets a new random path every time, so an old address never shows a new picture.
     */
    async setAvatar(user: AuthUser, bytes: Uint8Array): Promise<Profile> {
      if (bytes.byteLength === 0) throw badRequest('Choose a picture to upload');
      if (bytes.byteLength > AVATAR_MAX_BYTES) throw badRequest('That picture is too large');
      const type = imageTypeOf(bytes);
      if (!type) throw badRequest('The picture must be a PNG, JPEG or WebP image');

      const profile = await ownProfile(user);
      const path = `${user.id}/${randomUUID()}.${IMAGE_EXTENSIONS[type]}`;
      await repos.avatarFiles.upload(path, bytes, type);
      let updated: Profile;
      try {
        updated = await repos.profiles.update(user.id, { avatar_path: path });
      } catch (error) {
        await removeQuietly(path);
        throw error;
      }
      await repos.auditLog.insert({
        organization_id: profile.organization_id,
        actor_id: user.id,
        action: 'user.avatar_updated',
        target_type: 'user',
        target_id: user.id,
        metadata: { email: profile.email },
      });
      await removeQuietly(profile.avatar_path);
      return updated;
    },

    /** Removes the caller's own profile picture. Nothing to remove is not an error. */
    async removeAvatar(user: AuthUser): Promise<Profile> {
      const profile = await ownProfile(user);
      if (!profile.avatar_path) return profile;
      const updated = await repos.profiles.update(user.id, { avatar_path: null });
      await repos.auditLog.insert({
        organization_id: profile.organization_id,
        actor_id: user.id,
        action: 'user.avatar_removed',
        target_type: 'user',
        target_id: user.id,
        metadata: { email: profile.email },
      });
      await removeQuietly(profile.avatar_path);
      return updated;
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
