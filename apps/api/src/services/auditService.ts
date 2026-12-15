import type { AccountAudit, BusinessSummary, Campaign } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import { AUDIT_DAYS, auditAccount, type AuditInput } from '../metrics/accountAudit';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type AuditRepos = Pick<
  Repositories,
  'campaigns' | 'metricsDaily' | 'keywordData' | 'accountSignals' | 'businessProfiles'
>;

/**
 * The account audit for the Overview and the AI: read only from AdNest's synced copies, never
 * live from Google or Shopify, so it is quick and never waits on them. Any member may read
 * it; the organization comes from the caller's profile.
 */
export function createAuditService(
  repos: AuditRepos,
  {
    business,
    now = Date.now,
  }: { business: (organizationId: string) => Promise<BusinessSummary>; now?: () => number },
) {
  async function googleCampaigns(organizationId: string): Promise<Campaign[]> {
    const found: Campaign[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await repos.campaigns.listByOrganization(organizationId, {
        limit: 100,
        offset,
      });
      found.push(...page.data.filter((c) => c.source === 'google_ads' && c.status !== 'removed'));
      if (page.data.length < 100 || offset + 100 >= page.total) return found;
    }
  }

  /** What the audit reads, for the Opportunity Engine, which works from the same copies. */
  async function inputFor(organizationId: string): Promise<AuditInput> {
    const nowMs = now();
    const today = isoDate(nowMs);
    const campaigns = await googleCampaigns(organizationId);
    if (campaigns.length === 0) {
      return {
        today,
        campaigns,
        daily: [],
        keywords: [],
        keywordDays: [],
        searchTermDays: [],
        campaignStates: [],
        conversionActions: [],
        conversionActionsSyncedAt: null,
        recommendations: [],
        business: null,
        profile: null,
        now: nowMs,
      };
    }
    const since = isoDate(nowMs - (AUDIT_DAYS + 1) * DAY_MS);
    const [daily, snapshot, keywordDays, searchTermDays, signals, summary, profile] =
      await Promise.all([
        repos.metricsDaily.listSince(organizationId, since),
        repos.keywordData.snapshot(organizationId),
        repos.keywordData.listKeywordDaysSince(organizationId, since),
        repos.keywordData.listSearchTermDaysSince(organizationId, since),
        repos.accountSignals.list(organizationId),
        // The store's side helps, but the audit stands without it.
        business(organizationId).catch(() => null),
        repos.businessProfiles.findByOrganization(organizationId),
      ]);
    return {
      today,
      campaigns,
      daily,
      keywords: snapshot.keywords,
      keywordDays,
      searchTermDays,
      campaignStates: signals.campaignStates,
      conversionActions: signals.conversionActions,
      conversionActionsSyncedAt: signals.conversionActionsSyncedAt,
      recommendations: signals.recommendations,
      business: summary,
      profile,
      now: nowMs,
    };
  }

  /** The audit of one organization. Exported for the AI, which works for the same one. */
  async function auditFor(organizationId: string): Promise<AccountAudit> {
    return auditAccount(await inputFor(organizationId));
  }

  return {
    auditFor,
    inputFor,
    audit(user: AuthUser): Promise<AccountAudit> {
      return auditFor(requireOrganizationId(user));
    },
  };
}

export type AuditService = ReturnType<typeof createAuditService>;
