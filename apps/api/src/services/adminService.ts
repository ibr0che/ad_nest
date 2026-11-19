import type {
  AuditLogEntry,
  NewAuditLogEntry,
  Organization,
  PaginationQuery,
  Profile,
  UpdateUserInput,
} from '@adnest/shared';
import { conflict, notFound } from '../lib/errors';
import type { Page, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

export function createAdminService(repos: Repositories) {
  return {
    listOrganizations: (page: PaginationQuery): Promise<Page<Organization>> =>
      repos.organizations.list(page),

    listUsers: (page: PaginationQuery): Promise<Page<Profile>> => repos.profiles.list(page),

    listAuditLog: (page: PaginationQuery): Promise<Page<AuditLogEntry>> =>
      repos.auditLog.list(page),

    /** Changes a user's role and/or access. Every actual change is written to the audit log. */
    async updateUser(actor: AuthUser, targetId: string, input: UpdateUserInput): Promise<Profile> {
      const target = await repos.profiles.findById(targetId);
      if (!target) throw notFound('User not found');

      // Stops an admin from locking themselves (and possibly everyone) out.
      if (target.id === actor.id) {
        throw conflict('You cannot change your own role or access');
      }

      const wasDisabled = target.disabled_at !== null;
      const roleChanged = input.role !== undefined && input.role !== target.role;
      const accessChanged = input.disabled !== undefined && input.disabled !== wasDisabled;
      if (!roleChanged && !accessChanged) return target;

      const patch: Parameters<Repositories['profiles']['update']>[1] = {};
      if (roleChanged) patch.role = input.role;
      if (accessChanged) {
        patch.disabled_at = input.disabled ? new Date().toISOString() : null;
        // Revoke sign-in and refresh in Supabase Auth first; the profile flag
        // (checked on every request) then blocks any access token still in circulation.
        await repos.authAdmin.setBanned(target.id, input.disabled === true);
      }

      const updated = await repos.profiles.update(target.id, patch);

      const base: Omit<NewAuditLogEntry, 'action' | 'metadata'> = {
        organization_id: target.organization_id,
        actor_id: actor.id,
        target_type: 'user',
        target_id: target.id,
      };
      if (roleChanged) {
        await repos.auditLog.insert({
          ...base,
          action: 'user.role_changed',
          metadata: { from: target.role, to: updated.role },
        });
      }
      if (accessChanged) {
        await repos.auditLog.insert({
          ...base,
          action: input.disabled ? 'user.disabled' : 'user.enabled',
          metadata: {},
        });
      }

      return updated;
    },
  };
}

export type AdminService = ReturnType<typeof createAdminService>;
