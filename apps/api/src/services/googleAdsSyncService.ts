import type { Logger } from 'pino';
import type {
  ApprovalRequest,
  Campaign,
  CampaignAdGroup,
  CampaignDay,
  CampaignStatus,
  Connection,
  GoogleCampaignDetails,
  KeywordMatchType,
} from '@adnest/shared';
import { keywordId, type KeywordContext } from '../ai/keywords';
import { AppError, conflict } from '../lib/errors';
import { GoogleAdsError, type GoogleAdsClient } from '../lib/googleAds';
import { requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import type { CampaignPatch, NewCampaign, Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const PROVIDER = 'google_ads';

/** Campaigns that still exist. Removed ones simply drop out of the sync. */
const CAMPAIGNS_QUERY = `
  SELECT campaign.id, campaign.name, campaign.status,
         campaign_budget.amount_micros, customer.currency_code
  FROM campaign
  WHERE campaign.status != 'REMOVED'`;

/**
 * This month's numbers. Asked separately: a query with a date range leaves out
 * campaigns that had no activity, and those must still be listed.
 */
const METRICS_QUERY = `
  SELECT campaign.id, metrics.cost_micros, metrics.clicks, metrics.conversions
  FROM campaign
  WHERE segments.date DURING THIS_MONTH`;

const budgetOfCampaignQuery = (campaignId: string) => `
  SELECT campaign.resource_name, campaign.campaign_budget
  FROM campaign
  WHERE campaign.id = ${campaignId}`;

/*
 * The four questions behind a campaign's details page. Field names were checked against
 * Google's v26 field reference (campaign, ad_group, metrics, segments) on 2026-11-27.
 * The id is always digits: `campaignDetails` refuses anything else before it gets here.
 */
const settingsQuery = (campaignId: string) => `
  SELECT campaign.advertising_channel_type, campaign.bidding_strategy_type,
         campaign.serving_status, campaign.primary_status,
         campaign.start_date_time, campaign.end_date_time
  FROM campaign
  WHERE campaign.id = ${campaignId}`;

const dailyQuery = (campaignId: string) => `
  SELECT segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros,
         metrics.conversions, metrics.conversions_value
  FROM campaign
  WHERE campaign.id = ${campaignId} AND segments.date DURING LAST_30_DAYS
  ORDER BY segments.date`;

/** Asked without a date range, so ad groups with no activity are still listed. */
const adGroupsQuery = (campaignId: string) => `
  SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.type
  FROM ad_group
  WHERE campaign.id = ${campaignId} AND ad_group.status != 'REMOVED'`;

const adGroupMetricsQuery = (campaignId: string) => `
  SELECT ad_group.id, metrics.impressions, metrics.clicks, metrics.cost_micros,
         metrics.conversions
  FROM ad_group
  WHERE campaign.id = ${campaignId} AND segments.date DURING LAST_30_DAYS`;

/*
 * What the AI is shown about keywords. Field names were checked against Google's v26 field
 * reference (ad_group_criterion, campaign_criterion, keyword_view, search_term_view) on
 * 2026-11-27. Each is asked on its own, so one refusal only loses that part.
 */
const KEYWORDS_QUERY = `
  SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text,
         ad_group_criterion.keyword.match_type, ad_group_criterion.status,
         ad_group_criterion.effective_cpc_bid_micros, ad_group.id, ad_group.name,
         campaign.id, campaign.bidding_strategy_type
  FROM ad_group_criterion
  WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE
    AND ad_group_criterion.status != 'REMOVED' AND ad_group.status != 'REMOVED'
    AND campaign.status != 'REMOVED'`;

const KEYWORD_METRICS_QUERY = `
  SELECT ad_group_criterion.criterion_id, ad_group.id, metrics.impressions, metrics.clicks,
         metrics.cost_micros, metrics.conversions
  FROM keyword_view
  WHERE segments.date DURING THIS_MONTH`;

const ALL_AD_GROUPS_QUERY = `
  SELECT ad_group.id, ad_group.name, campaign.id
  FROM ad_group
  WHERE ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'`;

const NEGATIVE_KEYWORDS_QUERY = `
  SELECT campaign.id, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type
  FROM campaign_criterion
  WHERE campaign_criterion.type = 'KEYWORD' AND campaign_criterion.negative = TRUE`;

const SEARCH_TERMS_QUERY = `
  SELECT search_term_view.search_term, campaign.id, metrics.clicks, metrics.cost_micros,
         metrics.conversions
  FROM search_term_view
  WHERE segments.date DURING LAST_30_DAYS
  ORDER BY metrics.cost_micros DESC
  LIMIT 50`;

/** The most keywords read for one account. */
const MAX_KEYWORDS = 1000;

/** Campaigns where a keyword's own bid is what Google uses. Automatic strategies ignore it. */
const MANUAL_BIDDING = new Set(['MANUAL_CPC']);

const toMatchType = (value: unknown): KeywordMatchType | null =>
  value === 'EXACT' ? 'exact' : value === 'PHRASE' ? 'phrase' : value === 'BROAD' ? 'broad' : null;

/** The most ad groups shown for one campaign. */
const MAX_AD_GROUPS = 50;

export type GoogleAdsSyncDeps = {
  client: GoogleAdsClient;
  box: SecretBox;
  logger: Pick<Logger, 'warn'>;
  now?: () => number;
};

type Row = Record<string, Record<string, unknown> | undefined>;

/** Google sends 64-bit numbers as text. */
const toNumber = (value: unknown): number | null => {
  const number = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
};

const toStatus = (value: unknown): CampaignStatus => {
  if (value === 'ENABLED') return 'enabled';
  if (value === 'REMOVED') return 'removed';
  // PAUSED, and anything Google adds later, is treated as not running.
  return 'paused';
};

/** Google's enum names in plain words: PERFORMANCE_MAX becomes "Performance max". */
const toLabel = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value || value === 'UNSPECIFIED' || value === 'UNKNOWN') {
    return null;
  }
  const words = value.toLowerCase().replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The date part of Google's "yyyy-MM-dd HH:mm:ss". */
const toDate = (value: unknown): string | null =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;

const round = (value: unknown, places = 0): number => {
  const factor = 10 ** places;
  return Math.round((toNumber(value) ?? 0) * factor) / factor;
};

type Activity = { impressions: number; clicks: number; cost_micros: number; conversions: number };
const noActivity = (): Activity => ({ impressions: 0, clicks: 0, cost_micros: 0, conversions: 0 });
const addActivity = (total: Activity, metrics: Record<string, unknown> | undefined): Activity => ({
  impressions: total.impressions + round(metrics?.impressions),
  clicks: total.clicks + round(metrics?.clicks),
  cost_micros: total.cost_micros + round(metrics?.costMicros),
  conversions: round(total.conversions + (toNumber(metrics?.conversions) ?? 0), 2),
});

/**
 * Reads campaigns from the connected Google Ads account into AdNest, and sends
 * approved changes back. The account, and the manager it is reached through, come
 * from the organization's own connection, never from a request.
 */
export function createGoogleAdsSyncService(
  repos: Pick<Repositories, 'connections' | 'campaigns' | 'auditLog'>,
  { client, box, logger, now = Date.now }: GoogleAdsSyncDeps,
) {
  /** Everything needed to call Google for one organization's chosen account. */
  async function sessionFor(organizationId: string) {
    const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
    if (!connection) throw conflict('Google Ads is not connected');
    if (!connection.external_account_id) {
      throw conflict('Choose which Google Ads account to use on the Connections page first');
    }
    const stored = await repos.connections.getCredentials(connection.id);
    if (!stored) throw conflict('Google Ads needs to be connected again');
    const { refresh_token } = JSON.parse(box.decrypt(stored)) as { refresh_token?: string };
    if (!refresh_token) throw conflict('Google Ads needs to be connected again');

    let accessToken: string;
    try {
      accessToken = await client.refreshAccessToken(refresh_token);
    } catch (error) {
      // 400/401: access was withdrawn, or the stored sign-in expired.
      if (error instanceof GoogleAdsError && (error.status === 400 || error.status === 401)) {
        await repos.connections.setStatus(connection.id, 'error');
        throw conflict('Google Ads access has expired or was removed. Connect it again.');
      }
      throw error;
    }
    return {
      connection,
      target: {
        accessToken,
        customerId: connection.external_account_id,
        loginCustomerId: connection.login_account_id,
      },
    };
  }

  async function syncConnection(
    connection: Connection,
    target: Parameters<GoogleAdsClient['search']>[0],
  ) {
    const [campaignRows, metricRows] = await Promise.all([
      client.search(target, CAMPAIGNS_QUERY) as Promise<Row[]>,
      client.search(target, METRICS_QUERY) as Promise<Row[]>,
    ]);

    // One row per campaign and day: add the days up.
    const metrics = new Map<string, { cost: number; clicks: number; conversions: number }>();
    for (const row of metricRows) {
      const id = String(row.campaign?.id ?? '');
      const total = metrics.get(id) ?? { cost: 0, clicks: 0, conversions: 0 };
      total.cost += toNumber(row.metrics?.costMicros) ?? 0;
      total.clicks += toNumber(row.metrics?.clicks) ?? 0;
      total.conversions += toNumber(row.metrics?.conversions) ?? 0;
      metrics.set(id, total);
    }

    const campaigns: NewCampaign[] = campaignRows.flatMap((row) => {
      const id = row.campaign?.id;
      const name = row.campaign?.name;
      if ((typeof id !== 'string' && typeof id !== 'number') || typeof name !== 'string') return [];
      const totals = metrics.get(String(id));
      const currency = row.customer?.currencyCode;
      return [
        {
          source: PROVIDER,
          external_id: String(id),
          name,
          status: toStatus(row.campaign?.status),
          currency: typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : 'USD',
          daily_budget_micros: toNumber(row.campaignBudget?.amountMicros) || null,
          spend_month_micros: Math.round(totals?.cost ?? 0),
          clicks_month: Math.round(totals?.clicks ?? 0),
          // Google reports fractional conversions; AdNest keeps whole ones.
          conversions_month: Math.round(totals?.conversions ?? 0),
        },
      ];
    });

    const startedAt = new Date(now()).toISOString();
    await repos.campaigns.upsertMany(connection.organization_id, campaigns, startedAt);
    await repos.campaigns.deleteStale(connection.organization_id, PROVIDER, startedAt);
    await repos.connections.markSynced(connection.id, startedAt);
    return campaigns.length;
  }

  return {
    /** Copies the account's campaigns into AdNest. Owners only; nothing is written to Google. */
    async syncCampaigns(actor: AuthUser): Promise<{ count: number }> {
      const organizationId = requireOrgOwner(actor);
      const { connection, target } = await sessionFor(organizationId);
      const count = await syncConnection(connection, target);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.synced',
        target_type: 'connection',
        target_id: connection.id,
        metadata: { provider: PROVIDER, campaigns: count },
      });
      return { count };
    },

    /**
     * What Google Ads says about one campaign right now: its settings, its last 30 days and
     * its ad groups. Read-only and not stored. The caller has already checked that the
     * campaign belongs to the person asking. A part Google refuses is left out (null) and
     * the rest still shows; `unavailable` says why when nothing could be read.
     */
    async campaignDetails(
      campaign: Campaign,
    ): Promise<{ google: GoogleCampaignDetails | null; unavailable: string | null }> {
      const id = campaign.external_id;
      // The id goes into the query text, so it must be exactly what Google issues: digits.
      if (campaign.source !== PROVIDER || !/^\d+$/.test(id)) {
        return {
          google: null,
          unavailable: 'More details are only available for campaigns synced from Google Ads.',
        };
      }

      let target;
      try {
        ({ target } = await sessionFor(campaign.organization_id));
      } catch (error) {
        // Not connected, no account chosen, or access expired: say so on the page.
        if (error instanceof AppError && error.status === 409) {
          return { google: null, unavailable: error.message };
        }
        if (error instanceof GoogleAdsError) {
          logger.warn({ err: error }, 'Google Ads sign-in could not be refreshed');
          return { google: null, unavailable: 'Google Ads did not answer. Try again in a moment.' };
        }
        throw error;
      }

      const ask = async (what: string, query: string): Promise<Row[] | null> => {
        try {
          return (await client.search(target, query)) as Row[];
        } catch (error) {
          if (!(error instanceof GoogleAdsError)) throw error;
          logger.warn({ err: error, campaign: id }, `Google Ads refused the ${what} query`);
          return null;
        }
      };
      const [settingsRows, dayRows, adGroupRows, adGroupMetricRows] = await Promise.all([
        ask('campaign settings', settingsQuery(id)),
        ask('daily metrics', dailyQuery(id)),
        ask('ad groups', adGroupsQuery(id)),
        ask('ad group metrics', adGroupMetricsQuery(id)),
      ]);
      if (!settingsRows && !dayRows && !adGroupRows) {
        return { google: null, unavailable: 'Google Ads did not answer. Try again in a moment.' };
      }

      const setting = settingsRows?.[0]?.campaign;
      const endDate = toDate(setting?.endDateTime);

      let last30: GoogleCampaignDetails['last_30_days'] = null;
      if (dayRows) {
        const byDate = new Map<string, Activity>();
        let valueMicros = 0;
        for (const row of dayRows) {
          const date = toDate(row.segments?.date);
          if (!date) continue;
          byDate.set(date, addActivity(byDate.get(date) ?? noActivity(), row.metrics));
          valueMicros += Math.round((toNumber(row.metrics?.conversionsValue) ?? 0) * 1_000_000);
        }
        const days: CampaignDay[] = [...byDate.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, activity]) => ({ date, ...activity }));
        const totals = days.reduce<Activity>(
          (sum, day) => ({
            impressions: sum.impressions + day.impressions,
            clicks: sum.clicks + day.clicks,
            cost_micros: sum.cost_micros + day.cost_micros,
            conversions: round(sum.conversions + day.conversions, 2),
          }),
          noActivity(),
        );
        last30 = { totals: { ...totals, conversions_value_micros: valueMicros }, days };
      }

      let adGroups: CampaignAdGroup[] | null = null;
      if (adGroupRows) {
        const activity = new Map<string, Activity>();
        for (const row of adGroupMetricRows ?? []) {
          const groupId = String(row.adGroup?.id ?? '');
          activity.set(groupId, addActivity(activity.get(groupId) ?? noActivity(), row.metrics));
        }
        adGroups = adGroupRows
          .flatMap((row): CampaignAdGroup[] => {
            const groupId = row.adGroup?.id;
            const name = row.adGroup?.name;
            if (typeof groupId !== 'string' && typeof groupId !== 'number') return [];
            return [
              {
                id: String(groupId),
                name: typeof name === 'string' ? name : 'Unnamed ad group',
                status: row.adGroup?.status === 'ENABLED' ? 'enabled' : 'paused',
                type: toLabel(row.adGroup?.type),
                ...(activity.get(String(groupId)) ?? noActivity()),
              },
            ];
          })
          .sort((a, b) => b.cost_micros - a.cost_micros || a.name.localeCompare(b.name))
          .slice(0, MAX_AD_GROUPS);
      }

      return {
        google: {
          settings:
            settingsRows && setting
              ? {
                  channel_type: toLabel(setting.advertisingChannelType),
                  bidding_strategy: toLabel(setting.biddingStrategyType),
                  serving_status: toLabel(setting.servingStatus),
                  primary_status: toLabel(setting.primaryStatus),
                  start_date: toDate(setting.startDateTime),
                  // Google writes "no end date" as a day in 2037.
                  end_date: endDate && endDate < '2037-01-01' ? endDate : null,
                }
              : null,
          last_30_days: last30,
          ad_groups: adGroups,
          fetched_at: new Date(now()).toISOString(),
        },
        unavailable: null,
      };
    },

    /**
     * The account's keywords, ad groups, negative keywords and recent search terms, as
     * Google reports them now, for the AI to judge and the policy to check against.
     * Null when the keywords cannot be read: keyword changes are then not proposed at all.
     */
    async keywordContext(organizationId: string): Promise<KeywordContext | null> {
      let target;
      try {
        ({ target } = await sessionFor(organizationId));
      } catch (error) {
        if (error instanceof AppError && error.status === 409) return null;
        if (error instanceof GoogleAdsError) {
          logger.warn({ err: error }, 'Google Ads sign-in could not be refreshed');
          return null;
        }
        throw error;
      }
      const ask = async (what: string, query: string): Promise<Row[] | null> => {
        try {
          return (await client.search(target, query)) as Row[];
        } catch (error) {
          if (!(error instanceof GoogleAdsError)) throw error;
          logger.warn({ err: error }, `Google Ads refused the ${what} query`);
          return null;
        }
      };
      const [keywordRows, metricRows, adGroupRows, negativeRows, searchRows] = await Promise.all([
        ask('keywords', KEYWORDS_QUERY),
        ask('keyword metrics', KEYWORD_METRICS_QUERY),
        ask('ad groups', ALL_AD_GROUPS_QUERY),
        ask('negative keywords', NEGATIVE_KEYWORDS_QUERY),
        ask('search terms', SEARCH_TERMS_QUERY),
      ]);
      // Without the keyword list nothing about keywords can be checked.
      if (!keywordRows) return null;

      const activity = new Map<string, Activity>();
      for (const row of metricRows ?? []) {
        const id = keywordId(
          String(row.adGroup?.id ?? ''),
          String(row.adGroupCriterion?.criterionId ?? ''),
        );
        activity.set(id, addActivity(activity.get(id) ?? noActivity(), row.metrics));
      }
      const digits = (value: unknown): string | null =>
        (typeof value === 'string' || typeof value === 'number') && /^\d+$/.test(String(value))
          ? String(value)
          : null;

      const keywords = keywordRows.slice(0, MAX_KEYWORDS).flatMap((row) => {
        const adGroupId = digits(row.adGroup?.id);
        const criterionId = digits(row.adGroupCriterion?.criterionId);
        const campaignId = digits(row.campaign?.id);
        const criterion = row.adGroupCriterion as
          { keyword?: { text?: unknown; matchType?: unknown } } | undefined;
        const text = criterion?.keyword?.text;
        const matchType = toMatchType(criterion?.keyword?.matchType);
        if (!adGroupId || !criterionId || !campaignId || typeof text !== 'string' || !matchType) {
          return [];
        }
        const id = keywordId(adGroupId, criterionId);
        const bid = toNumber(row.adGroupCriterion?.effectiveCpcBidMicros);
        return [
          {
            id,
            campaign_external_id: campaignId,
            ad_group_id: adGroupId,
            ad_group_name:
              typeof row.adGroup?.name === 'string' ? row.adGroup.name : 'Unnamed ad group',
            criterion_id: criterionId,
            text,
            match_type: matchType,
            status:
              row.adGroupCriterion?.status === 'ENABLED'
                ? ('enabled' as const)
                : ('paused' as const),
            cpc_bid_micros: bid !== null && bid > 0 ? Math.round(bid) : null,
            manual_bidding: MANUAL_BIDDING.has(String(row.campaign?.biddingStrategyType)),
            ...(activity.get(id) ?? noActivity()),
          },
        ];
      });

      // Ad groups come from their own list, so an empty one can still be given a keyword;
      // if that query was refused, the ad groups that have keywords are used.
      const adGroups = new Map<string, KeywordContext['adGroups'][number]>();
      for (const row of adGroupRows ?? []) {
        const id = digits(row.adGroup?.id);
        const campaignId = digits(row.campaign?.id);
        if (!id || !campaignId) continue;
        adGroups.set(id, {
          id,
          name: typeof row.adGroup?.name === 'string' ? row.adGroup.name : 'Unnamed ad group',
          campaign_external_id: campaignId,
        });
      }
      for (const keyword of keywords) {
        if (!adGroups.has(keyword.ad_group_id)) {
          adGroups.set(keyword.ad_group_id, {
            id: keyword.ad_group_id,
            name: keyword.ad_group_name,
            campaign_external_id: keyword.campaign_external_id,
          });
        }
      }

      return {
        keywords,
        adGroups: [...adGroups.values()],
        negatives: (negativeRows ?? []).flatMap((row) => {
          const campaignId = digits(row.campaign?.id);
          const criterion = row.campaignCriterion as
            { keyword?: { text?: unknown; matchType?: unknown } } | undefined;
          const text = criterion?.keyword?.text;
          const matchType = toMatchType(criterion?.keyword?.matchType);
          return campaignId && typeof text === 'string' && matchType
            ? [{ campaign_external_id: campaignId, text, match_type: matchType }]
            : [];
        }),
        searchTerms: (searchRows ?? []).flatMap((row) => {
          const campaignId = digits(row.campaign?.id);
          const term = row.searchTermView?.searchTerm;
          return campaignId && typeof term === 'string'
            ? [
                {
                  campaign_external_id: campaignId,
                  term,
                  clicks: round(row.metrics?.clicks),
                  cost_micros: round(row.metrics?.costMicros),
                  conversions: round(row.metrics?.conversions, 2),
                },
              ]
            : [];
        }),
      };
    },

    /**
     * Applies an approved keyword change in Google Ads: pause or resume a keyword, change
     * its bid, add a keyword to an ad group, or add a negative keyword to the campaign.
     * A refusal by Google throws, and the request stays waiting with nothing changed.
     */
    async pushKeywordChange(campaign: Campaign, request: ApprovalRequest): Promise<void> {
      const keyword = request.proposed.keyword;
      const isId = (value: string | null): value is string => value !== null && /^\d+$/.test(value);
      // Every id goes into a resource name, so each must be exactly what Google issues.
      if (!keyword || campaign.source !== PROVIDER || !isId(campaign.external_id)) {
        throw conflict('This keyword change cannot be applied to this campaign.');
      }
      const { target } = await sessionFor(campaign.organization_id);
      const customer = `customers/${target.customerId}`;
      const matchType = keyword.match_type.toUpperCase();

      try {
        if (request.kind === 'keyword.add_negative') {
          await client.mutate(target, 'campaignCriteria', [
            {
              create: {
                campaign: `${customer}/campaigns/${campaign.external_id}`,
                negative: true,
                keyword: { text: keyword.text, matchType },
              },
            },
          ]);
          return;
        }
        if (!isId(keyword.ad_group_id)) {
          throw conflict('This keyword change does not say which ad group it is for.');
        }
        if (request.kind === 'keyword.add') {
          await client.mutate(target, 'adGroupCriteria', [
            {
              create: {
                adGroup: `${customer}/adGroups/${keyword.ad_group_id}`,
                status: 'ENABLED',
                keyword: { text: keyword.text, matchType },
              },
            },
          ]);
          return;
        }
        if (!isId(keyword.criterion_id)) {
          throw conflict('This keyword change does not say which keyword it is for.');
        }
        const resourceName = `${customer}/adGroupCriteria/${keyword.ad_group_id}~${keyword.criterion_id}`;
        if (request.kind === 'keyword.set_bid' && request.proposed.cpc_bid_micros !== undefined) {
          await client.mutate(target, 'adGroupCriteria', [
            {
              update: { resourceName, cpcBidMicros: String(request.proposed.cpc_bid_micros) },
              updateMask: 'cpc_bid_micros',
            },
          ]);
          return;
        }
        if (request.kind === 'keyword.set_status' && request.proposed.status !== undefined) {
          await client.mutate(target, 'adGroupCriteria', [
            {
              update: { resourceName, status: request.proposed.status.toUpperCase() },
              updateMask: 'status',
            },
          ]);
          return;
        }
        throw conflict('This keyword change is not one AdNest can apply.');
      } catch (error) {
        if (error instanceof GoogleAdsError) {
          logger.warn(
            { err: error, campaign: campaign.external_id, kind: request.kind },
            'Google Ads refused a keyword change',
          );
          throw conflict('Google Ads did not accept this change. Nothing was changed.');
        }
        throw error;
      }
    },

    /**
     * Applies an approved change to the real campaign in Google Ads. Called before
     * AdNest's own record is changed, so a refusal by Google leaves both untouched.
     */
    async pushCampaignChange(campaign: Campaign, patch: CampaignPatch): Promise<void> {
      const { target } = await sessionFor(campaign.organization_id);
      try {
        const [row] = (await client.search(
          target,
          budgetOfCampaignQuery(campaign.external_id),
        )) as Row[];
        const campaignResource = row?.campaign?.resourceName;
        if (typeof campaignResource !== 'string') {
          throw conflict('This campaign no longer exists in Google Ads. Sync and try again.');
        }

        if (patch.status !== undefined) {
          await client.mutate(target, 'campaigns', [
            {
              update: { resourceName: campaignResource, status: patch.status.toUpperCase() },
              updateMask: 'status',
            },
          ]);
        }
        if (patch.daily_budget_micros !== undefined) {
          const budgetResource = row?.campaign?.campaignBudget;
          if (typeof budgetResource !== 'string') {
            throw conflict('This campaign has no budget in Google Ads that can be changed.');
          }
          await client.mutate(target, 'campaignBudgets', [
            {
              update: {
                resourceName: budgetResource,
                amountMicros: String(patch.daily_budget_micros),
              },
              updateMask: 'amount_micros',
            },
          ]);
        }
      } catch (error) {
        if (error instanceof GoogleAdsError) {
          logger.warn(
            { err: error, campaign: campaign.external_id },
            'Google Ads refused a change',
          );
          throw conflict('Google Ads did not accept this change. Nothing was changed.');
        }
        throw error;
      }
    },
  };
}

export type GoogleAdsSyncService = ReturnType<typeof createGoogleAdsSyncService>;
