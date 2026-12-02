import type { Campaign, CampaignPerformance, PerformancePeriod } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { groupPerformance, performanceStart } from '../metrics/performance';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type PerformanceRepos = Pick<Repositories, 'campaigns' | 'metricsDaily'>;

/**
 * Day-by-day, week-by-week and month-by-month campaign figures for the Overview. Read only
 * from AdNest's synced copy, never live from Google, so the page never waits on it. Any
 * member may read it; the organization comes from the caller's profile.
 */
export function createPerformanceService(
  repos: PerformanceRepos,
  { now = Date.now }: { now?: () => number } = {},
) {
  async function googleCampaigns(organizationId: string): Promise<Campaign[]> {
    const found: Campaign[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await repos.campaigns.listByOrganization(organizationId, {
        limit: 100,
        offset,
      });
      // Removed campaigns stay: their past days still count.
      found.push(...page.data.filter((c) => c.source === 'google_ads'));
      if (page.data.length < 100 || offset + 100 >= page.total) return found;
    }
  }

  return {
    async performance(user: AuthUser, period: PerformancePeriod): Promise<CampaignPerformance> {
      const organizationId = requireOrganizationId(user);
      const today = isoDate(now());
      const campaigns = await googleCampaigns(organizationId);
      if (campaigns.length === 0) {
        return {
          period,
          has_google_ads: false,
          currency: null,
          data_from: null,
          synced_at: null,
          campaigns: [],
          buckets: [],
        };
      }
      const ids = new Set(campaigns.map((c) => c.id));
      const rows = (
        await repos.metricsDaily.listSince(organizationId, performanceStart(today, period))
      ).filter((row) => ids.has(row.campaign_id) && row.date <= today);
      const grouped = groupPerformance(rows, today, period);
      const syncedAt = campaigns.reduce<string | null>(
        (latest, c) => (latest === null || c.synced_at > latest ? c.synced_at : latest),
        null,
      );
      return {
        period,
        has_google_ads: true,
        currency: campaigns[0]!.currency,
        data_from: grouped.data_from,
        synced_at: syncedAt,
        campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status })),
        buckets: grouped.buckets,
      };
    },
  };
}

export type PerformanceService = ReturnType<typeof createPerformanceService>;
