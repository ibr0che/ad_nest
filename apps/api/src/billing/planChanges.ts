import type { Subscription } from '@adnest/shared';
import type { Repositories, SubscriptionWrite } from '../repositories/types';
import { planRank } from '../entitlements/plans';

/**
 * Records a change of an organization's plan or status (from Stripe or an admin), with
 * whether it was an upgrade or a downgrade. Nothing is recorded when neither changed.
 */
export async function recordPlanChange(
  repos: Pick<Repositories, 'subscriptionChanges'>,
  organizationId: string,
  before: Pick<Subscription, 'plan_id' | 'status'> | null,
  after: Pick<SubscriptionWrite, 'plan_id' | 'status'>,
  source: { source: 'stripe' | 'admin'; billingEventId?: string | null; changedBy?: string | null },
): Promise<void> {
  const samePlan = before !== null && planRank(before.plan_id) === planRank(after.plan_id);
  if (before && samePlan && before.status === after.status) return;
  const direction = !before
    ? 'new'
    : planRank(after.plan_id) > planRank(before.plan_id)
      ? 'upgrade'
      : planRank(after.plan_id) < planRank(before.plan_id)
        ? 'downgrade'
        : 'status';
  await repos.subscriptionChanges.insert({
    organization_id: organizationId,
    source: source.source,
    from_plan: before?.plan_id ?? null,
    to_plan: after.plan_id,
    from_status: before?.status ?? null,
    to_status: after.status,
    direction,
    billing_event_id: source.billingEventId ?? null,
    changed_by: source.changedBy ?? null,
  });
}
