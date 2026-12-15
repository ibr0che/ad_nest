import type { Opportunities } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { findOpportunities } from '../metrics/opportunities';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import type { AttentionService } from './attentionService';
import type { AuditService } from './auditService';

/** Pending changes read for the action state; an organization rarely has more waiting. */
const PENDING_READ = 100;

/**
 * The Opportunity Radar (`metrics/opportunities.ts`): read only from AdNest's copies, through
 * the services the Overview already uses. Changes nothing. Any member.
 */
export function createOpportunityService(
  repos: Pick<Repositories, 'approvals'>,
  services: { attention: AttentionService; audit: AuditService },
) {
  return {
    async opportunities(user: AuthUser): Promise<Opportunities> {
      const organizationId = requireOrganizationId(user);
      const [audit, attention, pending] = await Promise.all([
        services.audit.inputFor(organizationId),
        services.attention.attention(user),
        repos.approvals.listByOrganization(organizationId, {
          state: 'pending',
          limit: PENDING_READ,
          offset: 0,
        }),
      ]);
      return findOpportunities({ audit, attention: attention.items, pending: pending.data });
    },
  };
}

export type OpportunityService = ReturnType<typeof createOpportunityService>;
