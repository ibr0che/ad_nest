import type { OrgRole, Profile } from '@adnest/shared';
import { conflict } from '../lib/errors';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

/**
 * Changes a user's role inside their organization and records it.
 * Refuses to demote the last active owner, so an organization can always be managed.
 * The caller is responsible for checking that `actor` may manage `target`.
 */
export async function changeOrgRole(
  repos: Pick<Repositories, 'profiles' | 'auditLog'>,
  actor: AuthUser,
  target: Profile,
  orgRole: OrgRole,
): Promise<Profile> {
  if (!target.organization_id) {
    throw conflict('This user does not belong to an organization');
  }
  if (target.org_role === orgRole) return target;

  if (target.org_role === 'owner') {
    const owners = await repos.profiles.countOwners(target.organization_id);
    if (owners <= 1) {
      throw conflict(
        'An organization must keep at least one owner. Make someone else an owner first.',
      );
    }
  }

  const updated = await repos.profiles.update(target.id, { org_role: orgRole });
  await repos.auditLog.insert({
    organization_id: target.organization_id,
    actor_id: actor.id,
    action: 'user.org_role_changed',
    target_type: 'user',
    target_id: target.id,
    metadata: { from: target.org_role, to: orgRole },
  });
  return updated;
}
