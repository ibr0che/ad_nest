import type { Attention, BusinessSummary } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { CONVERSION_TRACKING_DAYS, findAttention } from '../metrics/attention';
import { findCreativeSignals, RECENT_IDEAS_DAYS } from '../rules/creativeSignals';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const DAY_MS = 24 * 60 * 60 * 1000;

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * "N things need your attention" for the Overview: read only from AdNest's synced copies,
 * never live from Google or Shopify, so the page never waits on them. Any member may read
 * it; the organization comes from the caller's profile.
 */
export function createAttentionService(
  repos: Pick<
    Repositories,
    | 'connections'
    | 'syncRuns'
    | 'approvals'
    | 'campaigns'
    | 'metricsDaily'
    | 'adDrafts'
    | 'accountSignals'
  >,
  {
    business,
    now = Date.now,
  }: {
    business: (organizationId: string) => Promise<BusinessSummary>;
    now?: () => number;
  },
) {
  const service = {
    async attention(user: AuthUser): Promise<Attention> {
      return service.attentionFor(requireOrganizationId(user), user.orgRole === 'owner');
    },

    /**
     * The same for an organization already resolved (a Flight Plan being written), as an owner
     * or a member would see it.
     */
    async attentionFor(organizationId: string, isOwner: boolean): Promise<Attention> {
      const todayMs = now();
      const today = isoDate(todayMs);

      const [connections, waiting, campaigns, daily, summary, account] = await Promise.all([
        repos.connections.listByOrganization(organizationId),
        repos.approvals.listByOrganization(organizationId, {
          state: 'pending',
          limit: 1,
          offset: 0,
        }),
        googleCampaigns(organizationId),
        repos.metricsDaily.listSince(
          organizationId,
          isoDate(todayMs - CONVERSION_TRACKING_DAYS * DAY_MS),
        ),
        business(organizationId),
        // Missing or unreadable: the funds checks that need it are skipped.
        repos.accountSignals.accountStatus(organizationId).catch(() => null),
      ]);
      // Campaigns with ad ideas written recently: no need to suggest more yet.
      const recentFrom = new Date(todayMs - RECENT_IDEAS_DAYS * DAY_MS).toISOString();
      const drafts = await repos.adDrafts
        .listByOrganization(organizationId, { limit: 50 })
        .catch(() => []);
      const recentIdeas = new Set(
        drafts.filter((d) => d.created_at >= recentFrom).map((d) => d.campaign_id),
      );
      const creative = findCreativeSignals({
        campaigns,
        daily,
        today,
        links: summary.product_links,
        advertised: summary.advertised_products,
        recentIdeas,
      });
      const latestRuns =
        connections.length > 0
          ? await repos.syncRuns.latestByConnections(connections.map((c) => c.id))
          : [];

      const items = findAttention({
        isOwner,
        connections,
        latestRuns,
        waitingApprovals: waiting.total,
        stockAlerts: summary.stock_alerts,
        campaigns,
        daily,
        today,
        creative,
        account,
        figuresSyncedAt:
          campaigns
            .map((c) => c.synced_at)
            .sort()
            .at(-1) ?? null,
      });
      return { count: items.length, items };
    },
  };
  return service;

  async function googleCampaigns(organizationId: string) {
    const found: Array<{
      id: string;
      name: string;
      currency: string;
      status: string;
      synced_at: string;
    }> = [];
    for (let offset = 0; ; offset += 100) {
      const page = await repos.campaigns.listByOrganization(organizationId, {
        limit: 100,
        offset,
      });
      for (const c of page.data) {
        if (c.source === 'google_ads' && c.status !== 'removed') {
          found.push({
            id: c.id,
            name: c.name,
            currency: c.currency,
            status: c.status,
            synced_at: c.synced_at,
          });
        }
      }
      if (page.data.length < 100 || offset + 100 >= page.total) return found;
    }
  }
}

export type AttentionService = ReturnType<typeof createAttentionService>;
