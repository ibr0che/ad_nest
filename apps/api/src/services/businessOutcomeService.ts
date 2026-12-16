import type { BusinessOutcome, BusinessSummary, ExternalEventSummary } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { buildBusinessOutcome } from '../metrics/outcome';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { BUSINESS_PERIOD_DAYS } from './businessService';
import type { PerformanceService } from './performanceService';

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The Overview's business outcome and money flow: the services the Overview already uses,
 * put into the steps that matter to this kind of business by code (`metrics/outcome.ts`).
 * Read only from AdNest's copies; never stored. Any member. A source that cannot be read is
 * left out (unknown), so the rest still shows.
 */
export function createBusinessOutcomeService(
  repos: Pick<Repositories, 'businessProfiles'>,
  services: {
    performance: PerformanceService;
    business: (organizationId: string) => Promise<BusinessSummary>;
    events: (organizationId: string) => Promise<ExternalEventSummary>;
    /** Whether the plan includes the store's figures (the same check `/org/business` makes). */
    canReadStore: (organizationId: string) => Promise<boolean>;
  },
  { now = Date.now }: { now?: () => number } = {},
) {
  return {
    async outcome(user: AuthUser): Promise<BusinessOutcome> {
      const organizationId = requireOrganizationId(user);
      const unknown = () => null;
      const [profile, performance, business, events] = await Promise.all([
        repos.businessProfiles.findByOrganization(organizationId).catch(unknown),
        services.performance.performance(user, 'day').catch(unknown),
        services
          .canReadStore(organizationId)
          .then((can) => (can ? services.business(organizationId) : null))
          .catch(unknown),
        services.events(organizationId).catch(unknown),
      ]);
      // The store's period; Google's figures by day and Zapier's counts cover the same 30 days.
      const today = now();
      const period = {
        from: isoDate(today - (BUSINESS_PERIOD_DAYS - 1) * DAY_MS),
        to: isoDate(today),
        days: BUSINESS_PERIOD_DAYS,
      };
      return buildBusinessOutcome({ profile, performance, business, events, period });
    },
  };
}

export type BusinessOutcomeService = ReturnType<typeof createBusinessOutcomeService>;
