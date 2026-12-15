import type { CompetitiveMap } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { buildCompetitiveMap } from '../metrics/competitiveMap';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import type { AuditService } from './auditService';

/**
 * The Competitive Map (`metrics/competitiveMap.ts`): read only from AdNest's copies and the
 * newest Niche Intelligence snapshot. Changes nothing, calls no vendor. Any member.
 */
export function createCompetitiveMapService(
  repos: Pick<Repositories, 'marketResearch'>,
  services: { audit: AuditService },
) {
  return {
    async competitiveMap(user: AuthUser): Promise<CompetitiveMap> {
      const organizationId = requireOrganizationId(user);
      const [audit, research] = await Promise.all([
        services.audit.inputFor(organizationId),
        repos.marketResearch.latest(organizationId),
      ]);
      return buildCompetitiveMap({ audit, research });
    },
  };
}

export type CompetitiveMapService = ReturnType<typeof createCompetitiveMapService>;
