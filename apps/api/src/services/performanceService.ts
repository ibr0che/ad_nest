import {
  SAMPLE_CAMPAIGN_SOURCE,
  type Campaign,
  type CampaignPerformance,
  type PerformancePeriod,
} from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { groupPerformance, performanceStart } from '../metrics/performance';
import { sampleDailyMetrics } from '../metrics/samplePerformance';
import { createdByAdNest } from '../policy/changePolicy';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type PerformanceRepos = Pick<Repositories, 'campaigns' | 'metricsDaily' | 'campaignPlans'>;

/**
 * Day-by-day, week-by-week and month-by-month campaign figures for the Overview. Read only
 * from AdNest's synced copy, never live from Google, so the page never waits on it. Sample
 * campaigns add made-up days (`metrics/samplePerformance.ts`), flagged `includes_samples`.
 * Any member may read it; the organization comes from the caller's profile.
 */
export function createPerformanceService(
  repos: PerformanceRepos,
  { now = Date.now }: { now?: () => number } = {},
) {
  /** The campaigns with figures by day: Google's (stored) and the samples (made up). */
  async function campaignsBySource(organizationId: string) {
    const google: Campaign[] = [];
    const samples: Campaign[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await repos.campaigns.listByOrganization(organizationId, {
        limit: 100,
        offset,
      });
      // Removed campaigns stay: their past days still count.
      google.push(...page.data.filter((c) => c.source === 'google_ads'));
      samples.push(...page.data.filter((c) => c.source === SAMPLE_CAMPAIGN_SOURCE));
      if (page.data.length < 100 || offset + 100 >= page.total) return { google, samples };
    }
  }

  return {
    async performance(user: AuthUser, period: PerformancePeriod): Promise<CampaignPerformance> {
      const organizationId = requireOrganizationId(user);
      const nowMs = now();
      const today = isoDate(nowMs);
      const start = performanceStart(today, period);
      const { google, samples } = await campaignsBySource(organizationId);

      // Made-up days for the sample campaigns, worked out here and stored nowhere, so
      // nothing else in AdNest can mistake them for real figures.
      const sampleRows = sampleDailyMetrics(samples, start, nowMs);
      const includesSamples = sampleRows.length > 0;
      const shown = [...google, ...(includesSamples ? samples : [])];
      if (shown.length === 0) {
        return {
          period,
          has_google_ads: false,
          includes_samples: false,
          currency: null,
          data_from: null,
          synced_at: null,
          campaigns: [],
          buckets: [],
        };
      }

      const ids = new Set(google.map((c) => c.id));
      const [metrics, plans] =
        google.length === 0
          ? [[], []]
          : await Promise.all([
              repos.metricsDaily.listSince(organizationId, start),
              // Which campaigns AdNest created itself, so the page can tell them apart.
              repos.campaignPlans.listByOrganization(organizationId, 100),
            ]);
      const stored = metrics.filter((row) => ids.has(row.campaign_id) && row.date <= today);
      const grouped = groupPerformance([...stored, ...sampleRows], today, period);
      const syncedAt = google.reduce<string | null>(
        (latest, c) => (latest === null || c.synced_at > latest ? c.synced_at : latest),
        null,
      );
      return {
        period,
        has_google_ads: google.length > 0,
        includes_samples: includesSamples,
        currency: shown[0]!.currency,
        data_from: grouped.data_from,
        synced_at: syncedAt,
        campaigns: shown.map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          created_by_adnest: createdByAdNest(c, plans),
        })),
        buckets: grouped.buckets,
      };
    },
  };
}

export type PerformanceService = ReturnType<typeof createPerformanceService>;
