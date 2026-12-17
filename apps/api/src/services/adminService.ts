import type {
  AiUsage,
  ApprovalRequest,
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
import type { createInviteService } from './inviteService';
import { changeOrgRole } from './ownership';

const DAY_MS = 24 * 60 * 60 * 1000;

export function createAdminService(
  repos: Repositories,
  {
    invites,
    now = Date.now,
  }: { invites: ReturnType<typeof createInviteService>; now?: () => number },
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

    /**
     * Creates an organization with its owner: the person named is invited into it and, as the
     * first person there, becomes its owner. If the invitation is refused (an address that
     * already has an account, an email that cannot be sent), the new, empty organization is
     * removed again and the refusal is passed on, so no organization is left without an owner.
     */
    async createOrganization(
      actor: AuthUser,
      input: CreateOrganizationInput,
    ): Promise<{ organization: Organization; owner: Profile }> {
      const organization = await repos.organizations.create(input.name);
      let owner: Profile;
      try {
        owner = await invites.inviteToOrganization(actor, organization.id, input.owner);
      } catch (error) {
        // Nobody was placed in it and nothing was recorded: undo the creation.
        await repos.organizations.delete(organization.id);
        throw error;
      }
      await repos.auditLog.insert({
        organization_id: organization.id,
        actor_id: actor.id,
        action: 'organization.created',
        target_type: 'organization',
        target_id: organization.id,
        metadata: { name: organization.name, owner_id: owner.id },
      });
      return { organization, owner };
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

    /**
     * Deletes a user's account for good: the Supabase sign-in, and with it the profile, then
     * their profile picture. What they did stays (audit log, approvals and the like keep their
     * id without a foreign key). Their organization stays too, with its data; an organization
     * left with nobody can then be deleted separately. Refused for the admin themselves and
     * for the only owner of an organization that still has other people in it.
     */
    async deleteUser(actor: AuthUser, targetId: string): Promise<void> {
      const target = await repos.profiles.findById(targetId);
      if (!target) throw notFound('User not found');
      if (target.id === actor.id) throw conflict('You cannot delete your own account');

      const organizationId = target.organization_id;
      if (organizationId && target.org_role === 'owner' && !target.disabled_at) {
        const [owners, members] = await Promise.all([
          repos.profiles.countOwners(organizationId),
          repos.profiles.countByOrganization(organizationId),
        ]);
        if (owners <= 1 && members > 1) {
          throw conflict(
            'This user is the only owner of their organization. Make someone else an owner first.',
          );
        }
      }

      await repos.authAdmin.deleteUser(target.id);
      if (target.avatar_path) {
        // The account is already gone; a picture left behind is not worth failing over.
        await repos.avatarFiles.remove(target.avatar_path).catch(() => {});
      }

      // No email or name: the person asked to be removed, and the id is enough for history.
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'user.deleted',
        target_type: 'user',
        target_id: target.id,
        metadata: { role: target.role },
      });
    },

    listUsers: (page: PaginationQuery): Promise<Page<Profile>> => repos.profiles.list(page),

    /**
     * The audit log, all of it or split by who acted: AdNest's admins, or customers (anyone
     * who is not an admin now). An admin since deleted counts as a customer here.
     */
    async listAuditLog(
      page: PaginationQuery,
      by?: 'admins' | 'customers',
    ): Promise<Page<AuditLogEntry>> {
      if (!by) return repos.auditLog.list(page);
      const adminIds = await repos.profiles.listAdminIds();
      return repos.auditLog.list(
        page,
        by === 'admins' ? { actorIn: adminIds } : { actorNotIn: adminIds },
      );
    },

    /**
     * What happened without a person: changes Autopilot, the AI on its own or AdNest's rules
     * proposed, and changes Autopilot applied. Automatic work is not in the audit log (the
     * request itself records it), so this is read from the requests.
     */
    listAutomaticChanges: (page: PaginationQuery): Promise<Page<ApprovalRequest>> =>
      repos.approvals.listAutomatic(page),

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
