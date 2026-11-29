import type {
  AdminEntitlements,
  CreateEntitlementOverrideInput,
  EntitlementOverride,
  UpdateSubscriptionInput,
} from '@adnest/shared';
import { badRequest, notFound } from '../lib/errors';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { recordPlanChange } from '../billing/planChanges';
import type { EntitlementService } from './service';

/**
 * Admins set an organization's plan and its exceptions. Billing will write the same
 * subscription fields later. Every change is audited and applies to the next request.
 * The route allows admins only.
 */
export function createEntitlementAdminService(
  repos: Pick<Repositories, 'subscriptions' | 'organizations' | 'auditLog' | 'subscriptionChanges'>,
  entitlements: EntitlementService,
  { now = Date.now }: { now?: () => number } = {},
) {
  async function requireOrganization(organizationId: string): Promise<void> {
    if (!(await repos.organizations.findById(organizationId))) {
      throw notFound('Organization not found');
    }
  }

  async function view(organizationId: string): Promise<AdminEntitlements> {
    const [subscription, overrides, described] = await Promise.all([
      repos.subscriptions.findByOrganization(organizationId),
      repos.subscriptions.listOverrides(organizationId),
      entitlements.describe(organizationId),
    ]);
    return { subscription, overrides, entitlements: described };
  }

  return {
    async get(organizationId: string): Promise<AdminEntitlements> {
      await requireOrganization(organizationId);
      return view(organizationId);
    },

    async setSubscription(
      actor: AuthUser,
      organizationId: string,
      input: UpdateSubscriptionInput,
    ): Promise<AdminEntitlements> {
      await requireOrganization(organizationId);
      const existing = await repos.subscriptions.findByOrganization(organizationId);
      const row = {
        plan_id: input.plan_id,
        status: input.status,
        current_period_start:
          input.current_period_start ??
          existing?.current_period_start ??
          new Date(now()).toISOString(),
        current_period_end:
          input.current_period_end !== undefined
            ? input.current_period_end
            : (existing?.current_period_end ?? null),
        scheduled_plan_id:
          input.scheduled_plan_id !== undefined
            ? input.scheduled_plan_id
            : (existing?.scheduled_plan_id ?? null),
        scheduled_change_at:
          input.scheduled_change_at !== undefined
            ? input.scheduled_change_at
            : (existing?.scheduled_change_at ?? null),
        updated_by: actor.id,
      };
      if ((row.scheduled_plan_id === null) !== (row.scheduled_change_at === null)) {
        throw badRequest('A scheduled plan needs a date, and a date needs a plan');
      }
      if (
        row.current_period_end !== null &&
        Date.parse(row.current_period_end) <= Date.parse(row.current_period_start)
      ) {
        throw badRequest('The period must end after it starts');
      }
      try {
        await repos.subscriptions.upsert(organizationId, row);
      } finally {
        entitlements.invalidate(organizationId);
      }
      await recordPlanChange(repos, organizationId, existing, row, {
        source: 'admin',
        changedBy: actor.id,
      });
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'subscription.updated',
        target_type: 'organization',
        target_id: organizationId,
        metadata: {
          from: existing ? { plan: existing.plan_id, status: existing.status } : null,
          to: { plan: row.plan_id, status: row.status },
          scheduled: row.scheduled_plan_id
            ? { plan: row.scheduled_plan_id, at: row.scheduled_change_at }
            : null,
        },
      });
      return view(organizationId);
    },

    async addOverride(
      actor: AuthUser,
      organizationId: string,
      input: CreateEntitlementOverrideInput,
    ): Promise<EntitlementOverride> {
      await requireOrganization(organizationId);
      const startsAt = input.starts_at ?? new Date(now()).toISOString();
      const endsAt = input.ends_at ?? null;
      if (endsAt !== null && Date.parse(endsAt) <= Date.parse(startsAt)) {
        throw badRequest('An override must end after it starts');
      }
      let created: EntitlementOverride;
      try {
        created = await repos.subscriptions.createOverride({
          organization_id: organizationId,
          kind: input.kind,
          capability: input.kind === 'set_limit' ? null : input.capability,
          limit_key: input.kind === 'set_limit' ? input.limit_key : null,
          limit_value: input.kind === 'set_limit' ? input.limit_value : null,
          starts_at: startsAt,
          ends_at: endsAt,
          reason: input.reason,
          created_by: actor.id,
        });
      } finally {
        entitlements.invalidate(organizationId);
      }
      // The reason may be an internal note: members can read the activity log, so it is
      // kept only on the override.
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'entitlement_override.added',
        target_type: 'entitlement_override',
        target_id: created.id,
        metadata: {
          kind: created.kind,
          capability: created.capability,
          limit_key: created.limit_key,
          limit_value: created.limit_value,
          starts_at: created.starts_at,
          ends_at: created.ends_at,
        },
      });
      return created;
    },

    async removeOverride(actor: AuthUser, organizationId: string, overrideId: string) {
      await requireOrganization(organizationId);
      let removed: boolean;
      try {
        removed = await repos.subscriptions.deleteOverride(organizationId, overrideId);
      } finally {
        entitlements.invalidate(organizationId);
      }
      if (!removed) throw notFound('Override not found');
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'entitlement_override.removed',
        target_type: 'entitlement_override',
        target_id: overrideId,
        metadata: {},
      });
    },
  };
}
