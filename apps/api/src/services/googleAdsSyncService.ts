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
import { keywordId, type AdGroupState, type ExistingAd, type KeywordContext } from '../ai/keywords';
import { AppError, conflict } from '../lib/errors';
import {
  GoogleAdsError,
  isDeadGoogleGrant,
  type GoogleAdsClient,
  type GoogleAdsTarget,
} from '../lib/googleAds';
import { requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import { normalizeItemId, type ProductDay } from '../metrics/productMapping';
import type {
  DailyMetrics,
  LandingPageRow,
  NewCampaign,
  Repositories,
} from '../repositories/types';
import type { AuthUser } from '../types/auth';
import type { PushOutcome } from './approvalService';
import { refreshProductMappingsQuietly, type ProductMappingRepos } from './productMappingService';
import { proposeFromRulesQuietly, type RuleProposalRepos } from './ruleProposalService';
import { checkAdSpendThreshold } from '../billing/adSpend';
import { withSyncRun } from './syncHistory';
import {
  AD_GROUPS_QUERY,
  CAMPAIGN_NEGATIVES_QUERY,
  KEYWORDS_SNAPSHOT_QUERY,
  KEYWORD_INITIAL_DAYS,
  KEYWORD_KEEP_DAYS,
  isFresh,
  keywordDaysQuery,
  parseAdGroups,
  parseKeywordDays,
  parseKeywords,
  parseSearchTermDays,
  searchTermDaysQuery,
  storedKeywordContext,
} from './googleAdsKeywordData';
import {
  ACCOUNT_BUDGET_QUERY,
  ACCOUNT_STATUS_QUERY,
  AD_STRENGTH_QUERY,
  CAMPAIGN_STATES_QUERY,
  IMPRESSION_SHARE_QUERY,
  CONVERSION_ACTIONS_QUERY,
  RECOMMENDATIONS_QUERY,
  parseAccountStatus,
  parseCampaignStates,
  parseConversionActions,
  parseRecommendations,
} from './googleAdsAccountSignals';
import {
  CAMPAIGN_NAMES_QUERY,
  campaignAdGroupsQuery,
  campaignAdsQuery,
  campaignByIdQuery,
  campaignCreateOperations,
  campaignKeywordsQuery,
  createdCampaignName,
} from './googleAdsCampaignCreate';

/** An amount for a message: "50.00 EUR", or "no amount". */
const money = (micros: number | null, currency: string): string =>
  micros === null ? 'no amount' : `${(micros / 1_000_000).toFixed(2)} ${currency}`;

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

/*
 * What an approved change is checked against just before, and confirmed against just after,
 * it is sent. Field names were checked against Google's v26 field reference (campaign,
 * campaign_budget, ad_group_criterion, campaign_criterion) on 2026-11-27. Every id is digits:
 * the push functions refuse anything else before building a query. Keyword text is never put
 * into a query; it is compared in code.
 */
const liveCampaignQuery = (campaignId: string) => `
  SELECT campaign.resource_name, campaign.status, campaign.campaign_budget,
         campaign_budget.amount_micros, campaign_budget.explicitly_shared,
         campaign_budget.reference_count
  FROM campaign
  WHERE campaign.id = ${campaignId}`;

const liveKeywordQuery = (adGroupId: string, criterionId: string) => `
  SELECT ad_group_criterion.status, ad_group_criterion.cpc_bid_micros,
         ad_group_criterion.effective_cpc_bid_micros, campaign.bidding_strategy_type
  FROM ad_group_criterion
  WHERE ad_group.id = ${adGroupId} AND ad_group_criterion.criterion_id = ${criterionId}`;

/*
 * Existing responsive search ads, for the AI to judge and for pausing or resuming one.
 * Fields from Google's v26 ad_group_ad reference (ad.id, status, ad_strength,
 * ad.responsive_search_ad.headlines; campaign and ad_group attributed), checked 2026-12-14.
 * Ids are digits, checked before a query is built.
 */
const EXISTING_ADS_QUERY = `
  SELECT ad_group_ad.ad.id, ad_group_ad.status, ad_group_ad.ad_strength,
         ad_group_ad.ad.responsive_search_ad.headlines,
         ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.ad.final_urls,
         ad_group.id, ad_group.name, campaign.id
  FROM ad_group_ad
  WHERE ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD' AND ad_group_ad.status != 'REMOVED'
    AND ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'`;

const EXISTING_AD_METRICS_QUERY = `
  SELECT ad_group_ad.ad.id, ad_group.id, metrics.impressions, metrics.clicks,
         metrics.cost_micros, metrics.conversions
  FROM ad_group_ad
  WHERE ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD' AND ad_group_ad.status != 'REMOVED'
    AND segments.date DURING LAST_30_DAYS`;

/** Ad groups with their status, then their last 30 days (only those with activity answer). */
const AD_GROUP_STATES_QUERY = `
  SELECT ad_group.id, ad_group.name, ad_group.status, campaign.id
  FROM ad_group
  WHERE ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'`;

const AD_GROUP_METRICS_QUERY = `
  SELECT ad_group.id, metrics.impressions, metrics.clicks, metrics.cost_micros,
         metrics.conversions
  FROM ad_group
  WHERE ad_group.status != 'REMOVED' AND segments.date DURING LAST_30_DAYS`;

const liveAdGroupQuery = (adGroupId: string) => `
  SELECT ad_group.status, campaign.id
  FROM ad_group
  WHERE ad_group.id = ${adGroupId}`;

const liveAdQuery = (adGroupId: string, adId: string) => `
  SELECT ad_group_ad.status, campaign.id
  FROM ad_group_ad
  WHERE ad_group.id = ${adGroupId} AND ad_group_ad.ad.id = ${adId}`;

/** The most existing ads the AI is given; the costliest are kept. */
const MAX_EXISTING_ADS = 200;

const adGroupKeywordsQuery = (adGroupId: string) => `
  SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type,
         ad_group_criterion.status
  FROM ad_group_criterion
  WHERE ad_group.id = ${adGroupId} AND ad_group_criterion.type = 'KEYWORD'
    AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status != 'REMOVED'`;

const campaignNegativesQuery = (campaignId: string) => `
  SELECT campaign_criterion.keyword.text, campaign_criterion.keyword.match_type
  FROM campaign_criterion
  WHERE campaign.id = ${campaignId} AND campaign_criterion.type = 'KEYWORD'
    AND campaign_criterion.negative = TRUE`;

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

/**
 * Each campaign's figures per day. The fields are the ones `dailyQuery` uses (checked
 * against the v26 field reference on 2026-11-27). Dates are yyyy-mm-dd, built by
 * `isoDate`, never from input. Asked with a date range, so a day without activity has no
 * row: that is stored as no row, meaning zero.
 */
const dailyMetricsQuery = (from: string, to: string) => `
  SELECT campaign.id, segments.date, metrics.impressions, metrics.clicks,
         metrics.cost_micros, metrics.conversions, metrics.conversions_value
  FROM campaign
  WHERE segments.date BETWEEN '${from}' AND '${to}'`;

/*
 * Creating an approved responsive search ad. Field names from Google's v26 reference
 * (AdGroupAd, ResponsiveSearchAdInfo, AdTextAsset; the ad_group_ad field reference), checked
 * 2026-11-28. Ids are digits, checked before a query is built; ad text is never put into a
 * query, it is compared in code.
 */
const adGroupOwnerQuery = (adGroupId: string) => `
  SELECT ad_group.id, ad_group.status, campaign.id
  FROM ad_group
  WHERE ad_group.id = ${adGroupId}`;

const searchAdsQuery = (adGroupId: string) => `
  SELECT ad_group_ad.resource_name, ad_group_ad.status, ad_group_ad.ad.final_urls,
         ad_group_ad.ad.responsive_search_ad.headlines,
         ad_group_ad.ad.responsive_search_ad.descriptions
  FROM ad_group_ad
  WHERE ad_group.id = ${adGroupId} AND ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD'
    AND ad_group_ad.status != 'REMOVED'`;

/** The texts of a list of AdTextAssets as Google returns them ({ text }). */
const assetTexts = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((asset) => {
        const text = (asset as { text?: unknown } | null)?.text;
        return typeof text === 'string' ? [text] : [];
      })
    : [];

const sameLines = (a: string[], b: string[]) => {
  const norm = (lines: string[]) =>
    [...lines]
      .map((l) => l.trim())
      .sort()
      .join('\n');
  return a.length === b.length && norm(a) === norm(b);
};

/**
 * Google's figures per product id, for Shopping and Performance Max campaigns: what
 * product mapping matches on and where a product's own ad spend comes from. Fields checked
 * against the v26 field reference for shopping_performance_view on 2026-11-28 (segments
 * product_item_id and date, the metrics). `campaign.id` is selectable because campaign is
 * one of its segmenting resources; not yet seen answered by Google with real data. A
 * Search-only account simply has no rows. Dates are built by `isoDate`, never from input.
 */
const productMetricsQuery = (from: string, to: string) => `
  SELECT campaign.id, segments.product_item_id, segments.date, metrics.impressions,
         metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value
  FROM shopping_performance_view
  WHERE segments.date BETWEEN '${from}' AND '${to}'`;

/**
 * The pages each campaign's ads lead to (ad_group_ad.ad.final_urls, v26 field reference,
 * checked 2026-11-28). Performance Max asset groups are not read yet.
 */
const LANDING_PAGES_QUERY = `
  SELECT campaign.id, ad_group_ad.ad.final_urls
  FROM ad_group_ad
  WHERE ad_group_ad.status != 'REMOVED' AND ad_group.status != 'REMOVED'
    AND campaign.status != 'REMOVED'`;

/** The most landing pages kept for one account. */
const MAX_LANDING_PAGES = 5000;

/** Days of daily figures read the first time an account syncs. */
export const INITIAL_DAYS = 90;
/** Days re-read on every later sync: Google still adds late conversions to these. */
export const RECENT_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How long approvals share one access token. Google's last an hour. */
const TOKEN_REUSE_MS = 5 * 60 * 1000;
/** yyyy-mm-dd in UTC. */
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Why a sync failed, in a sentence safe to show the customer and store. The technical
 * detail goes to the log only.
 */
export function syncErrorMessage(error: unknown): string {
  let message: string;
  if (error instanceof AppError) message = error.message;
  else if (error instanceof GoogleAdsError) {
    message = error.detail
      ? `Google Ads refused the request: ${error.detail}`
      : 'Google Ads refused the request.';
  } else if (error instanceof TypeError && error.message === 'fetch failed') {
    message = 'Google Ads could not be reached.';
  } else message = 'Something went wrong while syncing. The details are in the server log.';
  return message.slice(0, 500);
}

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
  /** After AdNest's rules proposed changes: Autopilot applies what it may. Never throws. */
  afterRules?: (organizationId: string) => Promise<unknown>;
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
  repos: Pick<
    Repositories,
    | 'connections'
    | 'campaigns'
    | 'auditLog'
    | 'syncRuns'
    | 'metricsDaily'
    | 'keywordData'
    | 'accountSignals'
    | 'subscriptions'
    | 'limitEvents'
  > &
    ProductMappingRepos &
    RuleProposalRepos,
  { client, box, logger, now = Date.now, afterRules }: GoogleAdsSyncDeps,
) {
  /** The organization's Google Ads connection, once an account has been chosen. */
  async function connectionFor(organizationId: string) {
    const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
    if (!connection) throw conflict('Google Ads is not connected');
    if (!connection.external_account_id) {
      throw conflict('Choose which Google Ads account to use on the Connections page first');
    }
    return { ...connection, external_account_id: connection.external_account_id };
  }

  /** Everything needed to call Google for one organization's chosen account. */
  async function sessionFor(organizationId: string) {
    const connection = await connectionFor(organizationId);
    return { connection, target: await targetFor(connection) };
  }

  /** The last access token of each connection, with the stored sign-in it came from. */
  const recentTokens = new Map<string, { stored: string; accessToken: string; until: number }>();

  /**
   * For applying approved changes: a run of approvals shares one access token for a few
   * minutes instead of asking Google for one each time. The stored sign-in is still read
   * every time, so disconnecting or reconnecting ends the sharing at once.
   */
  async function applySessionFor(organizationId: string) {
    const connection = await connectionFor(organizationId);
    return { target: await targetFor(connection, true) };
  }

  /** An access token for the connection's chosen account: fresh, unless `reuse` allows a recent one. */
  async function targetFor(
    connection: Connection & { external_account_id: string },
    reuse = false,
  ): Promise<GoogleAdsTarget> {
    const stored = await repos.connections.getCredentials(connection.id);
    if (!stored) throw conflict('Google Ads needs to be connected again');
    const account = {
      customerId: connection.external_account_id,
      loginCustomerId: connection.login_account_id,
    };
    const recent = recentTokens.get(connection.id);
    if (reuse && recent?.stored === stored && now() < recent.until) {
      return { accessToken: recent.accessToken, ...account };
    }
    const { refresh_token } = JSON.parse(box.decrypt(stored)) as { refresh_token?: string };
    if (!refresh_token) throw conflict('Google Ads needs to be connected again');

    let accessToken: string;
    try {
      accessToken = await client.refreshAccessToken(refresh_token);
    } catch (error) {
      // invalid_grant: the grant was withdrawn (in the Google account, or by disconnecting
      // with the same Google user anywhere: revoking ends every token of that grant), it
      // expired (a Cloud project in "Testing" gives 7-day tokens), or it was pushed out by
      // newer ones. Only connecting again helps.
      if (isDeadGoogleGrant(error)) {
        logger.warn(
          { organizationId: connection.organization_id, reason: error.detail },
          'Google no longer accepts the stored Google Ads sign-in; it must be connected again',
        );
        await repos.connections.setStatus(connection.id, 'error');
        throw conflict('Google Ads access has expired or was removed. Connect it again.');
      }
      // Any other refusal (invalid_client: AdNest's own client id or secret) is not the
      // customer's: the connection stays as it is and the next sync tries again.
      if (error instanceof GoogleAdsError) {
        logger.warn(
          { organizationId: connection.organization_id, oauthError: error.oauthError },
          'Google refused to refresh the Google Ads sign-in; check GOOGLE_ADS_CLIENT_ID and _SECRET',
        );
      }
      throw error;
    }
    recentTokens.set(connection.id, { stored, accessToken, until: now() + TOKEN_REUSE_MS });
    return { accessToken, ...account };
  }

  /**
   * Copies the account's daily figures for every campaign AdNest has from it. The first
   * time, the last INITIAL_DAYS days; after that the last RECENT_DAYS, because Google
   * keeps adding conversions to recent days for a while. Returns how many rows it stored.
   */
  async function syncDailyMetrics(organizationId: string, target: GoogleAdsTarget) {
    const days = (await repos.metricsDaily.hasAny(organizationId)) ? RECENT_DAYS : INITIAL_DAYS;
    const today = now();
    const to = isoDate(today);
    const from = isoDate(today - (days - 1) * DAY_MS);
    const rows = (await client.search(target, dailyMetricsQuery(from, to))) as Row[];

    const ids = new Map(
      (await repos.campaigns.listExternalIds(organizationId, PROVIDER)).map((c) => [
        c.external_id,
        c.id,
      ]),
    );
    const byDay = new Map<string, DailyMetrics>();
    for (const row of rows) {
      const campaignId = ids.get(String(row.campaign?.id ?? ''));
      const date = row.segments?.date;
      // A campaign AdNest does not have (removed since), or a row without a day: skipped.
      if (!campaignId || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const key = `${campaignId}|${date}`;
      const day = byDay.get(key) ?? {
        campaign_id: campaignId,
        date,
        impressions: 0,
        clicks: 0,
        cost_micros: 0,
        conversions: 0,
        conversion_value_micros: 0,
      };
      day.impressions += round(row.metrics?.impressions);
      day.clicks += round(row.metrics?.clicks);
      day.cost_micros += round(row.metrics?.costMicros);
      day.conversions = round(day.conversions + (toNumber(row.metrics?.conversions) ?? 0), 2);
      // Google gives conversion value in the account's currency, not in micros.
      day.conversion_value_micros += Math.round(
        (toNumber(row.metrics?.conversionsValue) ?? 0) * 1_000_000,
      );
      byDay.set(key, day);
    }
    const daily = [...byDay.values()];
    await repos.metricsDaily.replaceRange(
      organizationId,
      from,
      to,
      daily,
      new Date(today).toISOString(),
    );
    return daily.length;
  }

  /**
   * Google's figures per product id, per campaign and day, and the pages each campaign's
   * ads lead to: the evidence product mapping works from. The figures are re-read like the
   * daily figures (INITIAL_DAYS the first time, then RECENT_DAYS). Returns rows stored.
   */
  async function syncProductEvidence(organizationId: string, target: GoogleAdsTarget) {
    const days = (await repos.productMetricsDaily.hasAny(organizationId))
      ? RECENT_DAYS
      : INITIAL_DAYS;
    const today = now();
    const to = isoDate(today);
    const from = isoDate(today - (days - 1) * DAY_MS);
    const [productRows, pageRows] = await Promise.all([
      client.search(target, productMetricsQuery(from, to)) as Promise<Row[]>,
      client.search(target, LANDING_PAGES_QUERY) as Promise<Row[]>,
    ]);
    const ids = new Map(
      (await repos.campaigns.listExternalIds(organizationId, PROVIDER)).map((c) => [
        c.external_id,
        c.id,
      ]),
    );

    const byKey = new Map<string, ProductDay>();
    for (const row of productRows) {
      const campaignId = ids.get(String(row.campaign?.id ?? ''));
      const date = row.segments?.date;
      const rawItem = row.segments?.productItemId;
      if (!campaignId || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      if (typeof rawItem !== 'string') continue;
      const itemId = normalizeItemId(rawItem);
      if (itemId === '' || itemId.length > 200) continue;
      const key = `${campaignId}|${itemId}|${date}`;
      const day = byKey.get(key) ?? {
        campaign_id: campaignId,
        item_id: itemId,
        date,
        impressions: 0,
        clicks: 0,
        cost_micros: 0,
        conversions: 0,
        conversion_value_micros: 0,
      };
      day.impressions += round(row.metrics?.impressions);
      day.clicks += round(row.metrics?.clicks);
      day.cost_micros += round(row.metrics?.costMicros);
      day.conversions = round(day.conversions + (toNumber(row.metrics?.conversions) ?? 0), 2);
      day.conversion_value_micros += Math.round(
        (toNumber(row.metrics?.conversionsValue) ?? 0) * 1_000_000,
      );
      byKey.set(key, day);
    }

    const pages = new Map<string, LandingPageRow>();
    for (const row of pageRows) {
      const campaignId = ids.get(String(row.campaign?.id ?? ''));
      const ad = (row.adGroupAd as { ad?: { finalUrls?: unknown } } | undefined)?.ad;
      if (!campaignId || !Array.isArray(ad?.finalUrls)) continue;
      for (const url of ad.finalUrls) {
        if (typeof url !== 'string' || url.length > 2048 || !/^https?:\/\//i.test(url)) continue;
        if (pages.size >= MAX_LANDING_PAGES) break;
        pages.set(`${campaignId}|${url}`, { campaign_id: campaignId, url });
      }
    }

    const syncedAt = new Date(today).toISOString();
    const productDays = [...byKey.values()];
    await repos.productMetricsDaily.replaceRange(organizationId, from, to, productDays, syncedAt);
    await repos.campaignLandingPages.replaceAll(organizationId, [...pages.values()], syncedAt);
    return productDays.length + pages.size;
  }

  /**
   * The account's ad groups, keywords and negative keywords as they are now, and each
   * keyword's and search term's figures per day (KEYWORD_INITIAL_DAYS the first time, then
   * RECENT_DAYS; older than KEYWORD_KEEP_DAYS removed). Returns rows stored.
   */
  async function syncKeywordData(organizationId: string, target: GoogleAdsTarget) {
    const [hasKeywordDays, hasTermDays] = await Promise.all([
      repos.keywordData.hasKeywordDays(organizationId),
      repos.keywordData.hasSearchTermDays(organizationId),
    ]);
    const today = now();
    const to = isoDate(today);
    const fromFor = (has: boolean) =>
      isoDate(today - ((has ? RECENT_DAYS : KEYWORD_INITIAL_DAYS) - 1) * DAY_MS);
    const keywordFrom = fromFor(hasKeywordDays);
    const termFrom = fromFor(hasTermDays);
    const [groupRows, keywordRows, negativeRows, keywordDayRows, termRows] = (await Promise.all([
      client.search(target, AD_GROUPS_QUERY),
      client.search(target, KEYWORDS_SNAPSHOT_QUERY),
      client.search(target, CAMPAIGN_NEGATIVES_QUERY),
      client.search(target, keywordDaysQuery(keywordFrom, to)),
      client.search(target, searchTermDaysQuery(termFrom, to)),
    ])) as Row[][];

    const campaigns = new Map(
      (await repos.campaigns.listExternalIds(organizationId, PROVIDER)).map((c) => [
        c.external_id,
        c.id,
      ]),
    );
    const adGroups = parseAdGroups(groupRows!, campaigns);
    const keywords = parseKeywords(keywordRows!, negativeRows!, campaigns);
    const keywordDays = parseKeywordDays(keywordDayRows!, campaigns);
    const termDays = parseSearchTermDays(termRows!, campaigns);

    const syncedAt = new Date(today).toISOString();
    const keepFrom = isoDate(today - (KEYWORD_KEEP_DAYS - 1) * DAY_MS);
    await repos.keywordData.replaceSnapshot(organizationId, { adGroups, keywords }, syncedAt);
    await repos.keywordData.replaceKeywordDays(
      organizationId,
      { from: keywordFrom, to, keepFrom },
      keywordDays,
      syncedAt,
    );
    await repos.keywordData.replaceSearchTermDays(
      organizationId,
      { from: termFrom, to, keepFrom },
      termDays,
      syncedAt,
    );
    return adGroups.length + keywords.length + keywordDays.length + termDays.length;
  }

  /**
   * Each campaign's type, bidding strategy and serving status, the conversion actions, and
   * Google's open recommendations. Each is read on its own: one Google refuses is kept as it
   * was and named in the returned `failed` list; the others are still stored.
   */
  async function syncAccountSignals(connection: Connection, target: GoogleAdsTarget) {
    const organizationId = connection.organization_id;
    /** Google's reason for each refused query, for the sync history. */
    const reasons = new Map<string, string>();
    const ask = async (what: string, query: string): Promise<Row[] | null> => {
      try {
        return (await client.search(target, query)) as Row[];
      } catch (error) {
        logger.warn({ err: error, organizationId }, `Google Ads refused the ${what} query`);
        reasons.set(what, syncErrorMessage(error));
        return null;
      }
    };
    /**
     * The account's own status and budget. An account without an account budget may be
     * refused the budget query, so neither is ever a failed sync: what was not read is
     * stored as unknown.
     */
    const askQuietly = async (what: string, query: string): Promise<Row[]> => {
      try {
        return (await client.search(target, query)) as Row[];
      } catch (error) {
        logger.warn({ err: error, organizationId }, `Google Ads did not answer the ${what} query`);
        return [];
      }
    };
    const [
      stateRows,
      actionRows,
      recommendationRows,
      customerRows,
      budgetRows,
      shareRows,
      strengthRows,
    ] = await Promise.all([
      ask('campaign status', CAMPAIGN_STATES_QUERY),
      ask('conversion actions', CONVERSION_ACTIONS_QUERY),
      ask('recommendations', RECOMMENDATIONS_QUERY),
      askQuietly('account status', ACCOUNT_STATUS_QUERY),
      askQuietly('account budget', ACCOUNT_BUDGET_QUERY),
      // Extra detail for the AI: refused, it is stored as unknown, never a failed sync.
      askQuietly('impression share', IMPRESSION_SHARE_QUERY),
      askQuietly('ad strength', AD_STRENGTH_QUERY),
    ]);
    const campaigns = new Map(
      (await repos.campaigns.listExternalIds(organizationId, PROVIDER)).map((c) => [
        c.external_id,
        c.id,
      ]),
    );
    const syncedAt = new Date(now()).toISOString();
    const failed: string[] = [];
    let rows = 0;
    try {
      await repos.accountSignals.saveAccountStatus(
        organizationId,
        connection.id,
        parseAccountStatus(customerRows, budgetRows, isoDate(now())),
        syncedAt,
      );
    } catch (error) {
      // Never a reason to fail the sync (for one, the table may not be migrated yet).
      logger.warn({ err: error, organizationId }, 'The Google Ads account status was not saved');
    }
    if (stateRows) {
      const states = parseCampaignStates(stateRows, campaigns, shareRows, strengthRows);
      await repos.accountSignals.replaceCampaignStates(organizationId, states, syncedAt);
      rows += states.length;
    } else failed.push(`campaign statuses (${reasons.get('campaign status')})`);
    if (actionRows) {
      const actions = parseConversionActions(actionRows);
      await repos.accountSignals.replaceConversionActions(
        organizationId,
        connection.id,
        actions,
        syncedAt,
      );
      rows += actions.length;
    } else failed.push(`conversion actions (${reasons.get('conversion actions')})`);
    if (recommendationRows) {
      const recommendations = parseRecommendations(recommendationRows, campaigns);
      await repos.accountSignals.replaceRecommendations(
        organizationId,
        connection.id,
        recommendations,
        syncedAt,
      );
      rows += recommendations.length;
    } else failed.push(`Google's recommendations (${reasons.get('recommendations')})`);
    return { rows, failed };
  }

  /**
   * What the AI is shown about keywords from AdNest's own copy, or null when there is no
   * copy recent enough (then Google is asked directly).
   */
  async function storedContext(organizationId: string): Promise<KeywordContext | null> {
    const snapshot = await repos.keywordData.snapshot(organizationId);
    const today = now();
    if (!isFresh(snapshot.syncedAt, today)) return null;
    // From the first of last month: enough for this month's keyword figures and 30 days of
    // search terms.
    const date = new Date(today);
    const since = isoDate(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1));
    const [keywordDays, searchTermDays, campaigns] = await Promise.all([
      repos.keywordData.listKeywordDaysSince(organizationId, since),
      repos.keywordData.listSearchTermDaysSince(organizationId, since),
      repos.campaigns.listExternalIds(organizationId, PROVIDER),
    ]);
    return storedKeywordContext({
      adGroups: snapshot.adGroups,
      keywords: snapshot.keywords,
      keywordDays,
      searchTermDays,
      externalIds: new Map(campaigns.map((c) => [c.id, c.external_id])),
      now: today,
    });
  }

  /**
   * One sync, recorded in the sync history: campaigns, then daily figures, then the
   * product evidence. If the campaigns were copied but a later part was not, the run is
   * recorded as failed with that said, and `partialError` carries it; what was copied stays.
   * Afterwards the product links are worked out again.
   */
  async function recordedSync(
    organizationId: string,
    automatic: boolean,
  ): Promise<{ connection: Connection; count: number; partialError: string | null }> {
    const connection = await connectionFor(organizationId);
    return withSyncRun(
      { syncRuns: repos.syncRuns, logger, now },
      {
        organization_id: organizationId,
        connection_id: connection.id,
        provider: PROVIDER,
        automatic,
      },
      syncErrorMessage,
      async () => {
        const target = await targetFor(connection);
        const count = await syncConnection(connection, target);
        let dailyError: string | null = null;
        let dailyRows = 0;
        try {
          dailyRows = await syncDailyMetrics(organizationId, target);
        } catch (error) {
          logger.warn(
            { err: error, organizationId },
            'Google Ads daily figures could not be copied',
          );
          dailyError = `The campaigns were updated, but the daily figures were not. ${syncErrorMessage(error)}`;
        }
        let productError: string | null = null;
        let productRows = 0;
        try {
          productRows = await syncProductEvidence(organizationId, target);
        } catch (error) {
          logger.warn(
            { err: error, organizationId },
            'Google Ads product figures could not be copied',
          );
          productError = `The campaigns were updated, but the product figures and ad pages were not. ${syncErrorMessage(error)}`;
        }
        let keywordError: string | null = null;
        let keywordRows = 0;
        try {
          keywordRows = await syncKeywordData(organizationId, target);
        } catch (error) {
          logger.warn(
            { err: error, organizationId },
            'Google Ads keywords and search terms could not be copied',
          );
          keywordError = `The campaigns were updated, but the keywords and search terms were not. ${syncErrorMessage(error)}`;
        }
        let signalError: string | null = null;
        let signalRows = 0;
        try {
          const signals = await syncAccountSignals(connection, target);
          signalRows = signals.rows;
          if (signals.failed.length > 0) {
            signalError = `The campaigns were updated, but these could not be read from Google Ads: ${signals.failed.join(', ')}.`;
          }
        } catch (error) {
          logger.warn(
            { err: error, organizationId },
            'Google Ads campaign statuses, conversion actions and recommendations could not be copied',
          );
          signalError = `The campaigns were updated, but the campaign statuses, conversion actions and recommendations were not. ${syncErrorMessage(error)}`;
        }
        await refreshProductMappingsQuietly(repos, organizationId, logger, now);
        const partialError = dailyError ?? productError ?? keywordError ?? signalError;
        return {
          result: { connection, count, partialError },
          records: count + dailyRows + productRows + keywordRows + signalRows,
          partialError,
        };
      },
    );
  }

  async function syncConnection(connection: Connection, target: GoogleAdsTarget) {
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

  /**
   * What the owner is told when an approved change could not be applied in Google Ads:
   * Google's own reason when it gave one. The whole answer goes to the log. Anything else
   * (including an answer already written for the owner) is passed on as it is.
   *
   * `stage` says how far the change got, because what is true differs:
   * - `checking`: only reads and the dry run had been sent. Nothing was changed.
   * - `applying`: the real change was sent. A refusal from Google means nothing changed
   *   (each call is all-or-nothing); no answer at all means nobody knows.
   * - `confirming`: Google accepted the change; reading it back failed.
   * In the last two cases approving again is safe: the push reads Google first and records
   * a change that is already there without sending it twice.
   */
  function pushFailure(
    error: unknown,
    stage: 'checking' | 'applying' | 'confirming',
    context: Record<string, unknown>,
  ): unknown {
    // What `fetch` throws when the request never got an answer. Only that: any other
    // TypeError is a mistake in our code and must not be reported as a network problem.
    const unreachable = error instanceof TypeError && error.message === 'fetch failed';
    // A refused token is not used again: the next try signs in afresh, and says so if it cannot.
    if (error instanceof GoogleAdsError && error.status === 401) recentTokens.clear();
    if (!(error instanceof GoogleAdsError) && !unreachable) return error;

    if (stage === 'confirming') {
      logger.warn({ err: error, ...context }, 'A Google Ads change could not be read back');
      return conflict(
        'Google Ads accepted this change, but AdNest could not read it back to confirm it, so it is still waiting. Approve it again in a moment: AdNest checks Google first and will not make the change twice.',
      );
    }
    if (unreachable) {
      logger.warn(
        { err: error, stage, ...context },
        'Google Ads could not be reached for a change',
      );
      return conflict(
        stage === 'checking'
          ? 'Google Ads could not be reached, so nothing was changed. Try again in a moment.'
          : 'Google Ads did not answer, so AdNest cannot tell whether the change was made. It is still waiting. Approve it again in a moment: AdNest checks Google first and will not make the change twice.',
      );
    }
    const refusal = error as GoogleAdsError;
    logger.warn({ err: refusal, stage, ...context }, 'Google Ads refused a change');
    const said = refusal.detail
      ? ` Google says: ${/[.!?]$/.test(refusal.detail) ? refusal.detail : `${refusal.detail}.`}`
      : '';
    return conflict(`Google Ads did not accept this change.${said} Nothing was changed.`);
  }

  /**
   * Sends one change: first as a dry run (Google checks it and changes nothing), then for
   * real. `onSent` marks the moment the real call leaves (for `pushFailure`'s stages) and
   * hands over what is sent, to be recorded.
   */
  async function applyChecked(
    target: GoogleAdsTarget,
    resource: Parameters<GoogleAdsClient['mutate']>[1],
    operations: unknown[],
    onSent: (operations: unknown[]) => void,
  ): Promise<void> {
    await client.mutate(target, resource, operations, { validateOnly: true });
    onSent(operations);
    await client.mutate(target, resource, operations);
  }

  /** The value in Google is no longer the one the proposal was made from. Nothing is sent. */
  function changedSince(what: string, then: string, now: string, context: object) {
    logger.warn({ ...context, then, now }, 'A change was refused: Google Ads changed since');
    return conflict(
      `The ${what} was changed in Google Ads after this was proposed (it was ${then}, it is now ${now}). Nothing was changed. Reject this request and ask for a new one if it is still needed.`,
    );
  }

  /** Google accepted a change, but reading it back does not show it. */
  function notConfirmed(context: object) {
    logger.warn(context, 'A Google Ads change was accepted but does not show when read back');
    return conflict(
      'Google Ads accepted this change, but reading it back does not show it yet, so it is still waiting. Sync campaigns to see the current values, then approve it again or reject it: AdNest checks Google first and will not make the change twice.',
    );
  }

  /**
   * The account's keywords, ad groups, negative keywords and recent search terms, as
   * Google reports them now, for the AI to judge and the policy to check against.
   * Null when the keywords cannot be read: keyword changes are then not proposed at all.
   */
  async function keywordsFor(organizationId: string): Promise<KeywordContext | null> {
    // AdNest's own copy when the last sync is recent; Google directly otherwise.
    try {
      const stored = await storedContext(organizationId);
      if (stored) return stored;
    } catch (error) {
      logger.warn({ err: error }, 'Could not read the stored keywords; asking Google');
    }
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
            row.adGroupCriterion?.status === 'ENABLED' ? ('enabled' as const) : ('paused' as const),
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
  }

  /**
   * The account's responsive search ads and ad groups with their status and last 30 days,
   * read from Google when the AI is asked. Each list is empty when Google cannot be asked:
   * changes to those are then not proposed.
   * shortcut: read live on every AI request, not stored by the sync; store them if the
   * extra four queries per request become slow or hit Google's limits.
   */
  async function liveAdData(
    organizationId: string,
  ): Promise<{ ads: ExistingAd[]; adGroupStates: AdGroupState[] }> {
    try {
      const { target } = await sessionFor(organizationId);
      const ask = (what: string, query: string) =>
        client.search(target, query).then(
          (rows) => rows as Row[],
          (error: unknown) => {
            logger.warn({ err: error, organizationId }, `Could not read the ${what}`);
            return null;
          },
        );
      const [adRows, metricRows, groupRows, groupMetricRows] = await Promise.all([
        ask('ads', EXISTING_ADS_QUERY),
        ask('ad figures', EXISTING_AD_METRICS_QUERY),
        ask('ad groups', AD_GROUP_STATES_QUERY),
        ask('ad group figures', AD_GROUP_METRICS_QUERY),
      ]);
      const digits = (value: unknown) =>
        (typeof value === 'string' || typeof value === 'number') && /^\d{1,20}$/.test(String(value))
          ? String(value)
          : null;
      const activity = new Map<string, Activity>();
      for (const row of metricRows ?? []) {
        const ad = row.adGroupAd as { ad?: { id?: unknown } } | undefined;
        const id = `${digits(row.adGroup?.id)}~${digits(ad?.ad?.id)}`;
        activity.set(id, addActivity(activity.get(id) ?? noActivity(), row.metrics));
      }
      const ads = (adRows ?? []).flatMap((row): ExistingAd[] => {
        const groupAd = row.adGroupAd as
          | {
              status?: unknown;
              adStrength?: unknown;
              ad?: {
                id?: unknown;
                finalUrls?: unknown;
                responsiveSearchAd?: { headlines?: unknown; descriptions?: unknown };
              };
            }
          | undefined;
        const adGroupId = digits(row.adGroup?.id);
        const adId = digits(groupAd?.ad?.id);
        const campaignId = digits(row.campaign?.id);
        const status = groupAd?.status;
        if (!adGroupId || !adId || !campaignId || (status !== 'ENABLED' && status !== 'PAUSED')) {
          return [];
        }
        const id = `${adGroupId}~${adId}`;
        const strength = groupAd?.adStrength;
        return [
          {
            id,
            campaign_external_id: campaignId,
            ad_group_id: adGroupId,
            ad_group_name:
              typeof row.adGroup?.name === 'string' ? row.adGroup.name : 'Unnamed ad group',
            ad_id: adId,
            status: status === 'ENABLED' ? 'enabled' : 'paused',
            ad_strength:
              typeof strength === 'string' &&
              /^(POOR|AVERAGE|GOOD|EXCELLENT|PENDING)$/.test(strength)
                ? strength
                : null,
            headlines: assetTexts(groupAd?.ad?.responsiveSearchAd?.headlines).slice(0, 15),
            descriptions: assetTexts(groupAd?.ad?.responsiveSearchAd?.descriptions).slice(0, 4),
            final_url: (() => {
              const url: unknown = Array.isArray(groupAd?.ad?.finalUrls)
                ? groupAd.ad.finalUrls[0]
                : null;
              return typeof url === 'string' && /^https?:\/\//.test(url) ? url : null;
            })(),
            ...(activity.get(id) ?? noActivity()),
          },
        ];
      });
      const groupActivity = new Map<string, Activity>();
      for (const row of groupMetricRows ?? []) {
        const id = digits(row.adGroup?.id) ?? '';
        groupActivity.set(id, addActivity(groupActivity.get(id) ?? noActivity(), row.metrics));
      }
      // Without the figures, a group's activity would read as none: then none are listed.
      const adGroupStates = groupMetricRows
        ? (groupRows ?? []).flatMap((row): AdGroupState[] => {
            const id = digits(row.adGroup?.id);
            const campaignId = digits(row.campaign?.id);
            const status = row.adGroup?.status;
            if (!id || !campaignId || (status !== 'ENABLED' && status !== 'PAUSED')) return [];
            return [
              {
                id,
                name: typeof row.adGroup?.name === 'string' ? row.adGroup.name : 'Unnamed ad group',
                campaign_external_id: campaignId,
                status: status === 'ENABLED' ? 'enabled' : 'paused',
                ...(groupActivity.get(id) ?? noActivity()),
              },
            ];
          })
        : [];
      return {
        ads: ads.sort((a, b) => b.cost_micros - a.cost_micros).slice(0, MAX_EXISTING_ADS),
        adGroupStates,
      };
    } catch (error) {
      logger.warn({ err: error, organizationId }, 'Could not read the ads from Google Ads');
      return { ads: [], adGroupStates: [] };
    }
  }

  /**
   * Pauses or resumes an approved ad group, as `pushAdStatus` does an ad: read first (already
   * there: recorded; gone from the campaign or changed since: refused), dry run, sent, read back.
   */
  async function pushAdGroupStatus(
    campaign: Campaign,
    request: ApprovalRequest,
  ): Promise<PushOutcome> {
    const group = request.proposed.ad_group;
    const status = request.proposed.status;
    const isId = (value: string | undefined): value is string =>
      value !== undefined && /^\d{1,20}$/.test(value);
    if (
      request.kind !== 'ad_group.set_status' ||
      !group ||
      !status ||
      campaign.source !== PROVIDER ||
      !isId(campaign.external_id) ||
      !isId(group.ad_group_id)
    ) {
      throw conflict('This ad group change cannot be applied to this campaign.');
    }
    const context = { campaign: campaign.external_id, kind: request.kind, approval: request.id };
    let stage: 'checking' | 'applying' | 'confirming' = 'checking';
    let before: Record<string, unknown> | null = null;
    let sentOperations: unknown[] | null = null;
    const done = (alreadyApplied: boolean): PushOutcome => ({
      already_applied: alreadyApplied,
      previous_state: before,
      request: alreadyApplied ? null : sentOperations,
    });

    try {
      const { target } = await applySessionFor(campaign.organization_id);
      const readGroup = async () => {
        const [row] = (await client.search(target, liveAdGroupQuery(group.ad_group_id))) as Row[];
        if (String(row?.campaign?.id ?? '') !== campaign.external_id) return null;
        const live = row?.adGroup?.status;
        return live === 'ENABLED' ? 'enabled' : live === 'PAUSED' ? 'paused' : null;
      };
      const live = await readGroup();
      if (!live) {
        throw conflict(
          'This ad group no longer exists in this campaign in Google Ads. Nothing was changed. Reject this request.',
        );
      }
      before = { status: live };
      if (live === status) return done(true);
      const then = request.previous.ad_group_status;
      if (then !== undefined && live !== then) {
        throw changedSince('ad group', then, live, context);
      }
      await applyChecked(
        target,
        'adGroups',
        [
          {
            update: {
              resourceName: `customers/${target.customerId}/adGroups/${group.ad_group_id}`,
              status: status.toUpperCase(),
            },
            updateMask: 'status',
          },
        ],
        (sent) => {
          stage = 'applying';
          sentOperations = sent;
        },
      );
      stage = 'confirming';
      if ((await readGroup()) !== status) throw notConfirmed(context);
      return done(false);
    } catch (error) {
      throw pushFailure(error, stage, context);
    }
  }

  /**
   * Pauses or resumes an approved existing ad. The ad is read first: already in the proposed
   * status, recorded and nothing sent; no longer in this campaign, or its status changed since
   * the proposal, refused. Then a dry run, the real call, and a read-back.
   */
  async function pushAdStatus(campaign: Campaign, request: ApprovalRequest): Promise<PushOutcome> {
    const existing = request.proposed.existing_ad;
    const status = request.proposed.status;
    const isId = (value: string | undefined): value is string =>
      value !== undefined && /^\d{1,20}$/.test(value);
    if (
      request.kind !== 'ad.set_status' ||
      !existing ||
      !status ||
      campaign.source !== PROVIDER ||
      !isId(campaign.external_id) ||
      !isId(existing.ad_group_id) ||
      !isId(existing.ad_id)
    ) {
      throw conflict('This ad change cannot be applied to this campaign.');
    }
    const context = { campaign: campaign.external_id, kind: request.kind, approval: request.id };
    let stage: 'checking' | 'applying' | 'confirming' = 'checking';
    let before: Record<string, unknown> | null = null;
    let sentOperations: unknown[] | null = null;
    const done = (alreadyApplied: boolean): PushOutcome => ({
      already_applied: alreadyApplied,
      previous_state: before,
      request: alreadyApplied ? null : sentOperations,
    });

    try {
      const { target } = await applySessionFor(campaign.organization_id);
      const readAd = async () => {
        const [row] = (await client.search(
          target,
          liveAdQuery(existing.ad_group_id, existing.ad_id),
        )) as Row[];
        const live = row?.adGroupAd?.status;
        if (String(row?.campaign?.id ?? '') !== campaign.external_id) return null;
        return live === 'ENABLED' ? 'enabled' : live === 'PAUSED' ? 'paused' : null;
      };
      const live = await readAd();
      if (!live) {
        throw conflict(
          'This ad no longer exists in this campaign in Google Ads. Nothing was changed. Reject this request.',
        );
      }
      before = { status: live };
      if (live === status) return done(true);
      const then = request.previous.ad_status;
      if (then !== undefined && live !== then) {
        throw changedSince('ad', then, live, context);
      }
      const resourceName = `customers/${target.customerId}/adGroupAds/${existing.ad_group_id}~${existing.ad_id}`;
      await applyChecked(
        target,
        'adGroupAds',
        [{ update: { resourceName, status: status.toUpperCase() }, updateMask: 'status' }],
        (sent) => {
          stage = 'applying';
          sentOperations = sent;
        },
      );
      stage = 'confirming';
      if ((await readAd()) !== status) throw notConfirmed(context);
      return done(false);
    } catch (error) {
      throw pushFailure(error, stage, context);
    }
  }

  return {
    /**
     * The account's keywords, ad groups, negative keywords and recent search terms, plus its
     * responsive search ads, for the AI to judge and the policy to check against. Null when
     * the keywords cannot be read: keyword and ad changes are then not proposed at all.
     */
    async keywordContext(organizationId: string): Promise<KeywordContext | null> {
      const [context, live] = await Promise.all([
        keywordsFor(organizationId),
        liveAdData(organizationId),
      ]);
      return context && { ...context, ...live };
    },

    /** Copies the account's campaigns into AdNest. Owners only; nothing is written to Google. */
    async syncCampaigns(actor: AuthUser): Promise<{ count: number }> {
      const organizationId = requireOrgOwner(actor);
      // A daily-figures failure is in the sync history (shown on the Connections page);
      // the campaigns themselves were copied, so the button reports success.
      const { connection, count } = await recordedSync(organizationId, false);
      // After the sync is recorded, so the figures the rules read count as current.
      await proposeFromRulesQuietly(repos, organizationId, logger, now);
      await checkAdSpendThreshold(repos, organizationId, logger, now);
      await afterRules?.(organizationId);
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
     * The worker's sync: the same as the button, with no person behind it, so it is
     * recorded in the sync history and the log, not the audit log. Throws when the sync
     * failed; a failure of a later part comes back as `partialError` so the job can retry.
     */
    async syncAutomatically(
      organizationId: string,
    ): Promise<{ count: number; partialError: string | null }> {
      const { count, partialError } = await recordedSync(organizationId, true);
      await proposeFromRulesQuietly(repos, organizationId, logger, now);
      // Ad spend over the plan is noted; nothing in Google Ads is ever paused for it.
      await checkAdSpendThreshold(repos, organizationId, logger, now);
      await afterRules?.(organizationId);
      return { count, partialError };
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
     * Applies an approved keyword change in Google Ads: pause or resume a keyword, change
     * its bid, add a keyword to an ad group, or add a negative keyword to the campaign.
     *
     * Before sending, the keyword is read from Google: if it already has the proposed value
     * the change is recorded without sending anything (a retry never applies it twice); if
     * it has changed since the proposal, nothing is sent. The change is then dry-run, sent,
     * and read back to confirm it took effect.
     */
    async pushKeywordChange(campaign: Campaign, request: ApprovalRequest): Promise<PushOutcome> {
      const keyword = request.proposed.keyword;
      const isId = (value: string | null): value is string => value !== null && /^\d+$/.test(value);
      // Every id goes into a resource name or a query, so each must be exactly what Google issues.
      if (!keyword || campaign.source !== PROVIDER || !isId(campaign.external_id)) {
        throw conflict('This keyword change cannot be applied to this campaign.');
      }
      const campaignId = campaign.external_id;
      const matchType = keyword.match_type.toUpperCase();
      const sameKeyword = (row: Record<string, unknown> | undefined) => {
        const found = row?.keyword as { text?: unknown; matchType?: unknown } | undefined;
        return (
          typeof found?.text === 'string' &&
          found.text.trim().toLowerCase() === keyword.text.trim().toLowerCase() &&
          found.matchType === matchType
        );
      };
      const context = { campaign: campaignId, kind: request.kind, approval: request.id };
      let stage: 'checking' | 'applying' | 'confirming' = 'checking';
      let before: Record<string, unknown> | null = null;
      let sentOperations: unknown[] | null = null;
      const sent = (operations: unknown[]) => {
        stage = 'applying';
        sentOperations = operations;
      };
      const done = (alreadyApplied: boolean): PushOutcome => ({
        already_applied: alreadyApplied,
        previous_state: before,
        request: alreadyApplied ? null : sentOperations,
      });

      try {
        const { target } = await applySessionFor(campaign.organization_id);
        const customer = `customers/${target.customerId}`;

        if (request.kind === 'keyword.add_negative') {
          const negativeExists = async () =>
            ((await client.search(target, campaignNegativesQuery(campaignId))) as Row[]).some(
              (row) => sameKeyword(row.campaignCriterion),
            );
          const exists = await negativeExists();
          before = { negative_keyword_exists: exists };
          if (exists) return done(true);
          await applyChecked(
            target,
            'campaignCriteria',
            [
              {
                create: {
                  campaign: `${customer}/campaigns/${campaignId}`,
                  negative: true,
                  keyword: { text: keyword.text, matchType },
                },
              },
            ],
            sent,
          );
          stage = 'confirming';
          if (!(await negativeExists())) throw notConfirmed(context);
          return done(false);
        }

        if (!isId(keyword.ad_group_id)) {
          throw conflict('This keyword change does not say which ad group it is for.');
        }
        const adGroupId = keyword.ad_group_id;

        if (request.kind === 'keyword.add') {
          const findKeyword = async () =>
            ((await client.search(target, adGroupKeywordsQuery(adGroupId))) as Row[]).find((row) =>
              sameKeyword(row.adGroupCriterion),
            );
          const existing = await findKeyword();
          before = {
            keyword_exists: existing !== undefined,
            ...(existing ? { status: existing.adGroupCriterion?.status ?? null } : {}),
          };
          if (existing) {
            if (existing.adGroupCriterion?.status === 'ENABLED') return done(true);
            throw conflict(
              'This keyword is already in the ad group, but paused. Nothing was changed. Reject this request and resume the keyword instead.',
            );
          }
          await applyChecked(
            target,
            'adGroupCriteria',
            [
              {
                create: {
                  adGroup: `${customer}/adGroups/${adGroupId}`,
                  status: 'ENABLED',
                  keyword: { text: keyword.text, matchType },
                },
              },
            ],
            sent,
          );
          stage = 'confirming';
          if (!(await findKeyword())) throw notConfirmed(context);
          return done(false);
        }

        if (!isId(keyword.criterion_id)) {
          throw conflict('This keyword change does not say which keyword it is for.');
        }
        const criterionId = keyword.criterion_id;
        const readKeyword = async () => {
          const [row] = (await client.search(
            target,
            liveKeywordQuery(adGroupId, criterionId),
          )) as Row[];
          const criterion = row?.adGroupCriterion;
          if (!criterion || criterion.status === 'REMOVED') return null;
          return {
            status: criterion.status === 'ENABLED' ? 'enabled' : 'paused',
            bid: toNumber(criterion.cpcBidMicros),
            effectiveBid: toNumber(criterion.effectiveCpcBidMicros),
            bidding: row?.campaign?.biddingStrategyType,
          };
        };
        const live = await readKeyword();
        if (live) {
          before = {
            status: live.status,
            cpc_bid_micros: live.bid,
            effective_cpc_bid_micros: live.effectiveBid,
          };
        }
        if (!live) {
          throw conflict(
            'This keyword no longer exists in Google Ads. Nothing was changed. Reject this request.',
          );
        }
        const resourceName = `${customer}/adGroupCriteria/${adGroupId}~${criterionId}`;

        if (request.kind === 'keyword.set_bid' && request.proposed.cpc_bid_micros !== undefined) {
          const bid = request.proposed.cpc_bid_micros;
          // The rule the proposal passed, asked again: a keyword's own bid only counts
          // under manual bidding, and the campaign's strategy may have changed since. A
          // strategy Google did not report counts as not manual.
          if (!MANUAL_BIDDING.has(String(live.bidding))) {
            throw conflict(
              'This campaign no longer uses manual bidding, so a keyword bid would have no effect. Nothing was changed. Reject this request.',
            );
          }
          if (live.bid === bid) return done(true);
          const before = request.previous.cpc_bid_micros;
          if (before !== undefined && before !== null && live.effectiveBid !== before) {
            throw changedSince(
              'bid on this keyword',
              money(before, request.previous.currency),
              money(live.effectiveBid, request.previous.currency),
              context,
            );
          }
          await applyChecked(
            target,
            'adGroupCriteria',
            [{ update: { resourceName, cpcBidMicros: String(bid) }, updateMask: 'cpc_bid_micros' }],
            sent,
          );
          stage = 'confirming';
          if ((await readKeyword())?.bid !== bid) throw notConfirmed(context);
          return done(false);
        }

        if (request.kind === 'keyword.set_status' && request.proposed.status !== undefined) {
          const status = request.proposed.status;
          if (live.status === status) return done(true);
          const before = request.previous.keyword_status;
          if (before !== undefined && live.status !== before) {
            throw changedSince('keyword', before, live.status, context);
          }
          await applyChecked(
            target,
            'adGroupCriteria',
            [{ update: { resourceName, status: status.toUpperCase() }, updateMask: 'status' }],
            sent,
          );
          stage = 'confirming';
          if ((await readKeyword())?.status !== status) throw notConfirmed(context);
          return done(false);
        }
        throw conflict('This keyword change is not one AdNest can apply.');
      } catch (error) {
        throw pushFailure(error, stage, context);
      }
    },

    /**
     * Applies an approved change to the real campaign in Google Ads. Called before AdNest's
     * own record is changed, so a refusal by Google leaves both untouched.
     *
     * The campaign is read from Google first: if it already has the proposed value the
     * change is recorded without sending anything (a retry never applies it twice); if its
     * value is no longer the one the proposal was made from, nothing is sent. A budget shared
     * with other campaigns is never changed. The change is dry-run, sent, and read back.
     */
    /**
     * Creates an approved responsive search ad in Google Ads, **paused**, so nothing new
     * shows until the owner turns it on in Google Ads. Checked first: the ad group still
     * exists in this campaign, and an ad with exactly these lines and page is not already
     * there (then it is recorded and nothing is sent, so a retry never creates two). Then a
     * dry run, the real call, and a read-back that must find the ad, paused.
     */
    /**
     * Google's own location for each place name, for a campaign about to be proposed. Read
     * only. Each name gets Google's first suggestion that is enabled; a name with none is
     * returned in `unknown`. The full names go into the request so the owner sees exactly
     * which places they approve.
     */
    async resolveLocations(
      organizationId: string,
      names: string[],
    ): Promise<{ found: Array<{ resource_name: string; name: string }>; unknown: string[] }> {
      const { target } = await sessionFor(organizationId);
      const suggestions = await client.suggestGeoTargets(target, names);
      const found: Array<{ resource_name: string; name: string }> = [];
      const unknown: string[] = [];
      for (const name of names) {
        const match = suggestions.find(
          (s) =>
            (s.searchTerm ?? '').trim().toLowerCase() === name.trim().toLowerCase() &&
            (s.status === null || s.status === 'ENABLED'),
        );
        if (!match) unknown.push(name);
        else if (!found.some((f) => f.resource_name === match.resourceName)) {
          found.push({ resource_name: match.resourceName, name: match.canonicalName ?? name });
        }
      }
      return { found, unknown };
    },

    /**
     * Creates an approved Search campaign in Google Ads, paused, in one all-or-nothing request:
     * a campaign with the same name already there is checked (the same ad groups and budget,
     * paused: recorded, nothing sent; anything else: refused), then the request is dry-run,
     * sent, and read back (paused, Search, the budget, every ad group, keyword and ad).
     */
    async pushCampaignCreate(
      organizationId: string,
      request: ApprovalRequest,
    ): Promise<PushOutcome> {
      const plan = request.proposed.campaign;
      if (request.kind !== 'campaign.create' || !plan) {
        throw conflict('This request does not create a campaign.');
      }
      const context = { kind: request.kind, approval: request.id };
      let stage: 'checking' | 'applying' | 'confirming' = 'checking';
      const keywordCount = plan.ad_groups.reduce((sum, g) => sum + g.keywords.length, 0);

      try {
        const { target } = await applySessionFor(organizationId);
        /** The campaign as Google has it: paused Search, the budget, every part counted. */
        const readBack = async (id: string) => {
          const [rows, groups, keywords, ads] = (await Promise.all([
            client.search(target, campaignByIdQuery(id)),
            client.search(target, campaignAdGroupsQuery(id)),
            client.search(target, campaignKeywordsQuery(id)),
            client.search(target, campaignAdsQuery(id)),
          ])) as [Row[], Row[], Row[], Row[]];
          const row = rows[0];
          const groupNames = new Set(
            groups.map((g) =>
              String(g.adGroup?.name ?? '')
                .trim()
                .toLowerCase(),
            ),
          );
          return {
            matches:
              row?.campaign?.status === 'PAUSED' &&
              row.campaign.advertisingChannelType === 'SEARCH' &&
              toNumber(row.campaignBudget?.amountMicros) === plan.daily_budget_micros &&
              groups.length === plan.ad_groups.length &&
              plan.ad_groups.every((g) => groupNames.has(g.name.trim().toLowerCase())),
            complete: keywords.length === keywordCount && ads.length === plan.ad_groups.length,
            state: {
              status: row?.campaign?.status ?? null,
              ad_groups: groups.length,
              keywords: keywords.length,
              ads: ads.length,
            },
          };
        };

        // Google refuses two campaigns with one name: one already there is either this
        // request's (an answer lost on the way back) or someone else's.
        const existing = ((await client.search(target, CAMPAIGN_NAMES_QUERY)) as Row[]).find(
          (row) =>
            String(row.campaign?.name ?? '')
              .trim()
              .toLowerCase() === plan.name.trim().toLowerCase(),
        );
        if (existing) {
          const id = String(existing.campaign?.id ?? '');
          if (/^\d{1,20}$/.test(id)) {
            const found = await readBack(id);
            if (found.matches && found.complete) {
              return {
                already_applied: true,
                created: `customers/${target.customerId}/campaigns/${id}`,
                previous_state: found.state,
                request: null,
              };
            }
          }
          throw conflict(
            `A campaign called "${plan.name}" already exists in Google Ads, so nothing was created. Reject this request, rename the plan and propose it again.`,
          );
        }

        const operations = campaignCreateOperations(target.customerId, plan);
        await client.mutateAll(target, operations, { validateOnly: true });
        stage = 'applying';
        const results = await client.mutateAll(target, operations);
        stage = 'confirming';
        const created = createdCampaignName(results);
        const id = created?.split('/').at(-1);
        if (!created || !id) throw notConfirmed(context);
        const found = await readBack(id);
        if (!found.matches || !found.complete) throw notConfirmed({ ...context, ...found.state });
        return { already_applied: false, created, previous_state: null, request: operations };
      } catch (error) {
        throw pushFailure(error, stage, context);
      }
    },

    /**
     * The approval service's one entry for ad and ad group changes: creating an ad, or pausing
     * or resuming an ad or an ad group.
     */
    async pushAdCreate(campaign: Campaign, request: ApprovalRequest): Promise<PushOutcome> {
      if (request.kind === 'ad.set_status') return pushAdStatus(campaign, request);
      if (request.kind === 'ad_group.set_status') return pushAdGroupStatus(campaign, request);
      const ad = request.proposed.ad;
      if (
        request.kind !== 'ad.create_rsa' ||
        !ad ||
        campaign.source !== PROVIDER ||
        !/^\d+$/.test(campaign.external_id) ||
        !/^\d+$/.test(ad.ad_group_id)
      ) {
        throw conflict('This ad cannot be created for this campaign.');
      }
      const context = { campaign: campaign.external_id, kind: request.kind, approval: request.id };
      let stage: 'checking' | 'applying' | 'confirming' = 'checking';
      let sentOperations: unknown[] | null = null;
      let before: Record<string, unknown> | null = null;

      try {
        const { target } = await applySessionFor(campaign.organization_id);
        const [group] = (await client.search(target, adGroupOwnerQuery(ad.ad_group_id))) as Row[];
        if (
          !group ||
          String(group.campaign?.id ?? '') !== campaign.external_id ||
          group.adGroup?.status === 'REMOVED'
        ) {
          throw conflict(
            'This ad group no longer exists in this campaign in Google Ads. Reject this request and write new ideas.',
          );
        }
        /** The ad group's existing ad with exactly these lines and page, if any. */
        const findSame = async () => {
          const rows = (await client.search(target, searchAdsQuery(ad.ad_group_id))) as Row[];
          before = { responsive_search_ads_in_ad_group: rows.length };
          for (const row of rows) {
            const live = row.adGroupAd as
              | {
                  resourceName?: unknown;
                  status?: unknown;
                  ad?: {
                    finalUrls?: unknown;
                    responsiveSearchAd?: { headlines?: unknown; descriptions?: unknown };
                  };
                }
              | undefined;
            const urls = Array.isArray(live?.ad?.finalUrls) ? live.ad.finalUrls : [];
            if (
              typeof live?.resourceName === 'string' &&
              urls.includes(ad.final_url) &&
              sameLines(assetTexts(live.ad?.responsiveSearchAd?.headlines), ad.headlines) &&
              sameLines(assetTexts(live.ad?.responsiveSearchAd?.descriptions), ad.descriptions)
            ) {
              return { resourceName: live.resourceName, status: String(live.status ?? '') };
            }
          }
          return null;
        };

        const existing = await findSame();
        if (existing) {
          return {
            already_applied: true,
            created: existing.resourceName,
            previous_state: before,
            request: null,
          };
        }

        const operations = [
          {
            create: {
              adGroup: `customers/${target.customerId}/adGroups/${ad.ad_group_id}`,
              status: 'PAUSED',
              ad: {
                finalUrls: [ad.final_url],
                responsiveSearchAd: {
                  headlines: ad.headlines.map((text) => ({ text })),
                  descriptions: ad.descriptions.map((text) => ({ text })),
                  ...(ad.path1 ? { path1: ad.path1 } : {}),
                  ...(ad.path1 && ad.path2 ? { path2: ad.path2 } : {}),
                },
              },
            },
          },
        ];
        await applyChecked(target, 'adGroupAds', operations, (sent) => {
          stage = 'applying';
          sentOperations = sent;
        });
        stage = 'confirming';
        const created = await findSame();
        if (!created || created.status !== 'PAUSED') throw notConfirmed(context);
        return {
          already_applied: false,
          created: created.resourceName,
          previous_state: before,
          request: sentOperations,
        };
      } catch (error) {
        throw pushFailure(error, stage, context);
      }
    },

    async pushCampaignChange(campaign: Campaign, request: ApprovalRequest): Promise<PushOutcome> {
      if (campaign.source !== PROVIDER || !/^\d+$/.test(campaign.external_id)) {
        throw conflict('This change cannot be applied to this campaign.');
      }
      const campaignId = campaign.external_id;
      const { proposed, previous } = request;
      const context = { campaign: campaignId, kind: request.kind, approval: request.id };
      let stage: 'checking' | 'applying' | 'confirming' = 'checking';
      let before: Record<string, unknown> | null = null;
      let sentOperations: unknown[] | null = null;
      const sent = (operations: unknown[]) => {
        stage = 'applying';
        sentOperations = operations;
      };
      const done = (alreadyApplied: boolean): PushOutcome => ({
        already_applied: alreadyApplied,
        previous_state: before,
        request: alreadyApplied ? null : sentOperations,
      });

      try {
        const { target } = await applySessionFor(campaign.organization_id);
        const readCampaign = async () => {
          const [row] = (await client.search(target, liveCampaignQuery(campaignId))) as Row[];
          const resourceName = row?.campaign?.resourceName;
          if (typeof resourceName !== 'string') return null;
          const budget = row?.campaign?.campaignBudget;
          return {
            resourceName,
            status: toStatus(row?.campaign?.status),
            budgetResource: typeof budget === 'string' ? budget : null,
            budget: toNumber(row?.campaignBudget?.amountMicros),
            shared:
              row?.campaignBudget?.explicitlyShared === true ||
              (toNumber(row?.campaignBudget?.referenceCount) ?? 0) > 1,
          };
        };
        const live = await readCampaign();
        if (live) {
          before = {
            status: live.status,
            daily_budget_micros: live.budget,
            budget_shared: live.shared,
          };
        }
        if (request.kind === 'campaign.remove') {
          if (proposed.remove !== true) throw conflict('This change is not one AdNest can apply.');
          // Already gone (a retry after an unanswered call, or deleted in Google Ads itself).
          if (live?.status === 'removed') return done(true);
          if (!live) {
            throw conflict('This campaign could not be found in Google Ads. Sync and try again.');
          }
          // Permanent: Google never switches a removed campaign back on.
          await applyChecked(target, 'campaigns', [{ remove: live.resourceName }], sent);
          stage = 'confirming';
          if ((await readCampaign())?.status !== 'removed') throw notConfirmed(context);
          return done(false);
        }
        if (!live || live.status === 'removed') {
          throw conflict('This campaign no longer exists in Google Ads. Sync and try again.');
        }

        if (request.kind === 'campaign.set_status' && proposed.status !== undefined) {
          const status = proposed.status;
          if (live.status === status) return done(true);
          if (live.status !== previous.status) {
            throw changedSince('campaign', previous.status, live.status, context);
          }
          await applyChecked(
            target,
            'campaigns',
            [
              {
                update: { resourceName: live.resourceName, status: status.toUpperCase() },
                updateMask: 'status',
              },
            ],
            sent,
          );
          stage = 'confirming';
          if ((await readCampaign())?.status !== status) throw notConfirmed(context);
          return done(false);
        }

        if (
          request.kind === 'campaign.set_daily_budget' &&
          proposed.daily_budget_micros !== undefined
        ) {
          const amount = proposed.daily_budget_micros;
          if (!live.budgetResource) {
            throw conflict('This campaign has no budget in Google Ads that can be changed.');
          }
          if (live.budget === amount) return done(true);
          if (live.budget !== previous.daily_budget_micros) {
            throw changedSince(
              'daily budget',
              money(previous.daily_budget_micros, previous.currency),
              money(live.budget, previous.currency),
              context,
            );
          }
          if (live.shared) {
            throw conflict(
              'This campaign shares its budget with other campaigns in Google Ads, so changing it would change theirs too. AdNest does not change shared budgets. Nothing was changed.',
            );
          }
          await applyChecked(
            target,
            'campaignBudgets',
            [
              {
                update: { resourceName: live.budgetResource, amountMicros: String(amount) },
                updateMask: 'amount_micros',
              },
            ],
            sent,
          );
          stage = 'confirming';
          if ((await readCampaign())?.budget !== amount) throw notConfirmed(context);
          return done(false);
        }
        throw conflict('This change is not one AdNest can apply.');
      } catch (error) {
        throw pushFailure(error, stage, context);
      }
    },
  };
}

export type GoogleAdsSyncService = ReturnType<typeof createGoogleAdsSyncService>;
