import type { Pulse } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { buildPulse } from '../metrics/pulse';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import type { AttentionService } from './attentionService';
import type { AuditService } from './auditService';
import type { PerformanceService } from './performanceService';

/**
 * The Overview's Pulse: the answers of the services the Overview already uses, put into six
 * plain answers by code (`metrics/pulse.ts`). Read only from AdNest's copies. Any member.
 */
export function createPulseService(
  repos: Pick<Repositories, 'approvals'>,
  services: { performance: PerformanceService; attention: AttentionService; audit: AuditService },
  { now = Date.now }: { now?: () => number } = {},
) {
  return {
    async pulse(user: AuthUser): Promise<Pulse> {
      const organizationId = requireOrganizationId(user);
      const [performance, attention, audit, waiting, decided] = await Promise.all([
        services.performance.performance(user, 'week'),
        services.attention.attention(user),
        services.audit.audit(user),
        repos.approvals.listByOrganization(organizationId, {
          state: 'pending',
          limit: 1,
          offset: 0,
        }),
        repos.approvals.listByOrganization(organizationId, {
          state: 'decided',
          limit: 10,
          offset: 0,
        }),
      ]);
      return buildPulse({
        now: now(),
        performance,
        attention,
        audit,
        approvalsWaiting: waiting.total,
        decided: decided.data,
      });
    },
  };
}

export type PulseService = ReturnType<typeof createPulseService>;
