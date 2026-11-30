import type {
  AiUsage,
  AuditLogEntry,
  CreateOrganizationInput,
  NewAuditLogEntry,
  Organization,
  PaginationQuery,
  Profile,
  ShopifyStoreLogEntry,
  UpdateUserInput,
} from '@adnest/shared';
import { conflict, notFound } from '../lib/errors';
import { summarizeAiUsage } from '../metrics/aiUsage';
import type { Page, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { changeOrgRole } from './ownership';

const DAY_MS = 24 * 60 * 60 * 1000;

export function createAdminService(
  repos: Repositories,
  { now = Date.now }: { now?: () => number } = {},
) {
  return {
    /**
     * Every organization's use of the AI over the last `days` days: runs, failures,
     * tokens, response times, and what owners did with the AI's and the rules' proposals.
     * Read from AdNest's own records. Admins only (the route checks).
     */
    async aiUsage(days: number): Promise<AiUsage> {
      const to = now();
      const from = new Date(to - days * DAY_MS).toISOString();
      const [runs, proposals, organizations] = await Promise.all([
        repos.aiRuns.listSince(from),
        repos.approvals.listMachineProposalsSince(from),
        // Names only; an organization past the first 100 is shown by its id.
        repos.organizations.list({ limit: 100, offset: 0 }),
      ]);
      return summarizeAiUsage({
        runs,
        proposals,
        period: { from: from.slice(0, 10), to: new Date(to).toISOString().slice(0, 10), days },
        organizationNames: new Map(organizations.data.map((o) => [o.id, o.name])),
      });
    },

    listOrganizations: (page: PaginationQuery): Promise<Page<Organization>> =>
      repos.organizations.list(page),

    async createOrganization(
      actor: AuthUser,
      input: CreateOrganizationInput,
    ): Promise<Organization> {
      const organization = await repos.organizations.create(input.name);
      await repos.auditLog.insert({
        organization_id: organization.id,
        actor_id: actor.id,
        action: 'organization.created',
        target_type: 'organization',
        target_id: organization.id,
        metadata: { name: organization.name },
      });
      return organization;
    },

    /** Deletes an organization that has no users. Its audit history is kept. */
    async deleteOrganization(actor: AuthUser, organizationId: string): Promise<void> {
      const organization = await repos.organizations.findById(organizationId);
      if (!organization) throw notFound('Organization not found');

      const members = await repos.profiles.countByOrganization(organizationId);
      if (members > 0) {
        throw conflict(
          `This organization still has ${members} user${members === 1 ? '' : 's'} and cannot be deleted`,
        );
      }

      await repos.organizations.delete(organizationId);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'organization.deleted',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { name: organization.name },
      });
    },

    listUsers: (page: PaginationQuery): Promise<Page<Profile>> => repos.profiles.list(page),

    listAuditLog: (page: PaginationQuery): Promise<Page<AuditLogEntry>> =>
      repos.auditLog.list(page),

    /**
     * Every Shopify store address an organization has connected, kept after it is
     * disconnected, most recently connected first, with the organization's name and whether
     * the store is still connected there.
     */
    async listShopifyStores(page: PaginationQuery): Promise<Page<ShopifyStoreLogEntry>> {
      const [log, connections] = await Promise.all([
        repos.shopifyStores.list(page),
        repos.connections.listByProvider('shopify'),
      ]);
      const ids = [...new Set(log.data.map((row) => row.organization_id))];
      const organizations = await Promise.all(ids.map((id) => repos.organizations.findById(id)));
      const names = new Map(ids.map((id, i) => [id, organizations[i]?.name ?? null]));
      return {
        total: log.total,
        data: log.data.map((row) => {
          const connection = connections.find(
            (c) =>
              c.organization_id === row.organization_id &&
              c.external_account_id?.toLowerCase() === row.shop,
          );
          return {
            ...row,
            organization_name: names.get(row.organization_id) ?? null,
            status: connection ? connection.status : 'disconnected',
          };
        }),
      };
    },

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

      // Validates (has an organization, not the last owner) before anything else is changed.
      const afterOrgRole =
        input.org_role !== undefined
          ? await changeOrgRole(repos, actor, target, input.org_role)
          : target;
      if (!roleChanged && !accessChanged) return afterOrgRole;

      const patch: Parameters<Repositories['profiles']['update']>[1] = {};
      if (roleChanged) patch.role = input.role;
      // An admin belongs to no organization, so promotion takes the user out of theirs.
      const leavesOrganization =
        roleChanged && input.role === 'admin' && afterOrgRole.organization_id !== null;
      if (leavesOrganization) {
        if (
          afterOrgRole.org_role === 'owner' &&
          !afterOrgRole.disabled_at &&
          (await repos.profiles.countOwners(afterOrgRole.organization_id!)) <= 1
        ) {
          throw conflict(
            'This user is the only owner of their organization. Make someone else an owner first.',
          );
        }
        patch.organization_id = null;
        patch.org_role = 'member';
      }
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
        if (leavesOrganization) {
          await repos.auditLog.insert({
            ...base,
            action: 'user.removed_from_org',
            metadata: { email: target.email },
          });
        }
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
