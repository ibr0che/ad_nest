import type { KeywordMatchType } from '@adnest/shared';
import { keywordId, type AdKeyword, type KeywordContext } from '../ai/keywords';
import { CHANGE_LIMITS } from '../policy/changePolicy';
import type {
  KeywordDay,
  SearchTermDay,
  SearchTermStatus,
  StoredAdGroup,
  StoredKeyword,
} from '../repositories/types';

/*
 * Copying an account's keywords and search terms into AdNest, and building what the AI is
 * shown from that copy. Queries and row parsing are pure; the sync service does the I/O.
 *
 * Field names checked against Google's v26 field reference on 2026-11-27 (ad_group_criterion,
 * campaign_criterion, keyword_view, search_term_view) and 2026-11-28 (segments.date on
 * keyword_view and search_term_view; search_term_view.status and its values). Dates are built
 * by code (yyyy-mm-dd), never from input. Nothing is filtered on a metric in the query: that
 * was not confirmed in the reference, so rows without clicks are dropped in code.
 */

export const AD_GROUPS_QUERY = `
  SELECT ad_group.id, ad_group.name, campaign.id
  FROM ad_group
  WHERE ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'`;

export const KEYWORDS_SNAPSHOT_QUERY = `
  SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text,
         ad_group_criterion.keyword.match_type, ad_group_criterion.status,
         ad_group_criterion.negative, ad_group_criterion.effective_cpc_bid_micros,
         ad_group.id, campaign.id, campaign.bidding_strategy_type
  FROM ad_group_criterion
  WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED'
    AND ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'`;

export const CAMPAIGN_NEGATIVES_QUERY = `
  SELECT campaign.id, campaign_criterion.criterion_id, campaign_criterion.keyword.text,
         campaign_criterion.keyword.match_type
  FROM campaign_criterion
  WHERE campaign_criterion.type = 'KEYWORD' AND campaign_criterion.negative = TRUE
    AND campaign.status != 'REMOVED'`;

export const keywordDaysQuery = (from: string, to: string) => `
  SELECT ad_group_criterion.criterion_id, ad_group.id, campaign.id, segments.date,
         metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions,
         metrics.conversions_value
  FROM keyword_view
  WHERE segments.date BETWEEN '${from}' AND '${to}'`;

export const searchTermDaysQuery = (from: string, to: string) => `
  SELECT search_term_view.search_term, search_term_view.status, ad_group.id, campaign.id,
         segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros,
         metrics.conversions, metrics.conversions_value
  FROM search_term_view
  WHERE segments.date BETWEEN '${from}' AND '${to}'`;

/** Days of keyword and search-term figures read the first time; then RECENT_DAYS. */
export const KEYWORD_INITIAL_DAYS = 30;
/** Figures older than this are removed by the sync. */
export const KEYWORD_KEEP_DAYS = 90;
/** The most keywords (and negatives) copied for one account. */
export const MAX_STORED_KEYWORDS = 20_000;
/** The most search-term rows (term, ad group, day) stored per sync, costliest first. */
export const MAX_SEARCH_TERM_ROWS = 20_000;
/** What the AI is shown: as the live read always did. */
export const MAX_KEYWORDS_SHOWN = 1000;
export const MAX_SEARCH_TERMS_SHOWN = 50;
const SEARCH_TERM_DAYS_SHOWN = 30;

type Row = Record<string, Record<string, unknown> | undefined>;

const toNumber = (value: unknown): number | null => {
  const number = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
};
const round = (value: unknown, places = 0) => {
  const factor = 10 ** places;
  return Math.round((toNumber(value) ?? 0) * factor) / factor;
};
const digits = (value: unknown): string | null =>
  (typeof value === 'string' || typeof value === 'number') && /^\d{1,20}$/.test(String(value))
    ? String(value)
    : null;
const toMatchType = (value: unknown): KeywordMatchType | null =>
  value === 'EXACT' ? 'exact' : value === 'PHRASE' ? 'phrase' : value === 'BROAD' ? 'broad' : null;
const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.length <= 1000 ? value : null;

const MANUAL_BIDDING = new Set(['MANUAL_CPC']);

const SEARCH_TERM_STATUS: Record<string, SearchTermStatus> = {
  ADDED: 'added',
  EXCLUDED: 'excluded',
  ADDED_EXCLUDED: 'added_excluded',
};

const figures = (metrics: Record<string, unknown> | undefined) => ({
  impressions: round(metrics?.impressions),
  clicks: round(metrics?.clicks),
  cost_micros: round(metrics?.costMicros),
  conversions: round(metrics?.conversions, 2),
  // Google gives conversion value in the account's currency, not in micros.
  conversion_value_micros: Math.round((toNumber(metrics?.conversionsValue) ?? 0) * 1_000_000),
});

/** Google's campaign id → AdNest's campaign id. Rows for other campaigns are skipped. */
export type CampaignIds = ReadonlyMap<string, string>;

export function parseAdGroups(rows: Row[], campaigns: CampaignIds): StoredAdGroup[] {
  return rows.flatMap((row) => {
    const campaignId = campaigns.get(digits(row.campaign?.id) ?? '');
    const id = digits(row.adGroup?.id);
    if (!campaignId || !id) return [];
    return [
      {
        campaign_id: campaignId,
        external_id: id,
        name: text(row.adGroup?.name) ?? 'Unnamed ad group',
      },
    ];
  });
}

export function parseKeywords(
  keywordRows: Row[],
  negativeRows: Row[],
  campaigns: CampaignIds,
): StoredKeyword[] {
  const fromAdGroups = keywordRows.flatMap((row): StoredKeyword[] => {
    const campaignId = campaigns.get(digits(row.campaign?.id) ?? '');
    const adGroupId = digits(row.adGroup?.id);
    const criterion = row.adGroupCriterion as
      | {
          criterionId?: unknown;
          keyword?: { text?: unknown; matchType?: unknown };
          status?: unknown;
          negative?: unknown;
          effectiveCpcBidMicros?: unknown;
        }
      | undefined;
    const criterionId = digits(criterion?.criterionId);
    const words = text(criterion?.keyword?.text);
    const matchType = toMatchType(criterion?.keyword?.matchType);
    if (!campaignId || !adGroupId || !criterionId || !words || !matchType) return [];
    const bid = toNumber(criterion?.effectiveCpcBidMicros);
    return [
      {
        campaign_id: campaignId,
        ad_group_external_id: adGroupId,
        criterion_id: criterionId,
        text: words,
        match_type: matchType,
        negative: criterion?.negative === true,
        status: criterion?.status === 'ENABLED' ? 'enabled' : 'paused',
        cpc_bid_micros: bid !== null && bid > 0 ? Math.round(bid) : null,
        manual_bidding: MANUAL_BIDDING.has(String(row.campaign?.biddingStrategyType)),
      },
    ];
  });
  const onCampaigns = negativeRows.flatMap((row): StoredKeyword[] => {
    const campaignId = campaigns.get(digits(row.campaign?.id) ?? '');
    const criterion = row.campaignCriterion as
      { criterionId?: unknown; keyword?: { text?: unknown; matchType?: unknown } } | undefined;
    const criterionId = digits(criterion?.criterionId);
    const words = text(criterion?.keyword?.text);
    const matchType = toMatchType(criterion?.keyword?.matchType);
    if (!campaignId || !criterionId || !words || !matchType) return [];
    return [
      {
        campaign_id: campaignId,
        ad_group_external_id: '',
        criterion_id: criterionId,
        text: words,
        match_type: matchType,
        negative: true,
        status: 'enabled',
        cpc_bid_micros: null,
        manual_bidding: false,
      },
    ];
  });
  // One row per key: Google never repeats one, but a duplicate would fail the whole write.
  const unique = new Map<string, StoredKeyword>();
  for (const keyword of [...fromAdGroups, ...onCampaigns]) {
    unique.set(
      `${keyword.campaign_id}|${keyword.ad_group_external_id}|${keyword.criterion_id}`,
      keyword,
    );
  }
  return [...unique.values()].slice(0, MAX_STORED_KEYWORDS);
}

export function parseKeywordDays(rows: Row[], campaigns: CampaignIds): KeywordDay[] {
  const days = new Map<string, KeywordDay>();
  for (const row of rows) {
    const campaignId = campaigns.get(digits(row.campaign?.id) ?? '');
    const adGroupId = digits(row.adGroup?.id);
    const criterionId = digits(row.adGroupCriterion?.criterionId);
    const date = row.segments?.date;
    if (!campaignId || !adGroupId || !criterionId || !isDay(date)) continue;
    const key = `${campaignId}|${adGroupId}|${criterionId}|${date}`;
    const add = figures(row.metrics);
    const day = days.get(key);
    days.set(
      key,
      day
        ? {
            ...day,
            impressions: day.impressions + add.impressions,
            clicks: day.clicks + add.clicks,
            cost_micros: day.cost_micros + add.cost_micros,
            conversions: round(day.conversions + add.conversions, 2),
            conversion_value_micros: day.conversion_value_micros + add.conversion_value_micros,
          }
        : {
            campaign_id: campaignId,
            ad_group_external_id: adGroupId,
            criterion_id: criterionId,
            date,
            ...add,
          },
    );
  }
  // Days without any activity carry nothing worth storing.
  return [...days.values()].filter((day) => day.impressions > 0 || day.cost_micros > 0);
}

/**
 * Search terms per ad group and day. Only rows with a click or a cost are kept (a search seen
 * but never clicked costs nothing), and at most MAX_SEARCH_TERM_ROWS, costliest first.
 */
export function parseSearchTermDays(rows: Row[], campaigns: CampaignIds): SearchTermDay[] {
  const days = new Map<string, SearchTermDay>();
  for (const row of rows) {
    const campaignId = campaigns.get(digits(row.campaign?.id) ?? '');
    const adGroupId = digits(row.adGroup?.id);
    const term = text(row.searchTermView?.searchTerm);
    const date = row.segments?.date;
    if (!campaignId || !adGroupId || !term || !isDay(date)) continue;
    const add = figures(row.metrics);
    if (add.clicks === 0 && add.cost_micros === 0) continue;
    const key = `${campaignId}|${adGroupId}|${term}|${date}`;
    const day = days.get(key);
    days.set(
      key,
      day
        ? {
            ...day,
            impressions: day.impressions + add.impressions,
            clicks: day.clicks + add.clicks,
            cost_micros: day.cost_micros + add.cost_micros,
            conversions: round(day.conversions + add.conversions, 2),
            conversion_value_micros: day.conversion_value_micros + add.conversion_value_micros,
          }
        : {
            campaign_id: campaignId,
            ad_group_external_id: adGroupId,
            search_term: term,
            date,
            status: SEARCH_TERM_STATUS[String(row.searchTermView?.status)] ?? 'none',
            ...add,
          },
    );
  }
  return [...days.values()]
    .sort((a, b) => b.cost_micros - a.cost_micros)
    .slice(0, MAX_SEARCH_TERM_ROWS);
}

/** Whether the stored copy is recent enough for the AI (the policy's own age limit). */
export function isFresh(syncedAt: string | null, now: number): boolean {
  return (
    syncedAt !== null && now - Date.parse(syncedAt) <= CHANGE_LIMITS.maxDataAgeHours * 3_600_000
  );
}

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * What the AI is shown about keywords, built from AdNest's copy: the same shape the live read
 * gives. Keyword figures are this month's (as before), search terms the last 30 days, summed
 * per campaign and term, costliest first. Pure.
 */
export function storedKeywordContext(input: {
  adGroups: StoredAdGroup[];
  keywords: StoredKeyword[];
  keywordDays: KeywordDay[];
  searchTermDays: SearchTermDay[];
  /** AdNest's campaign id → Google's. */
  externalIds: ReadonlyMap<string, string>;
  now: number;
}): KeywordContext {
  const today = new Date(input.now);
  const monthStart = isoDate(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const termsFrom = isoDate(input.now - (SEARCH_TERM_DAYS_SHOWN - 1) * 86_400_000);

  const groupNames = new Map(input.adGroups.map((group) => [group.external_id, group.name]));
  const activity = new Map<
    string,
    Pick<AdKeyword, 'impressions' | 'clicks' | 'cost_micros' | 'conversions'>
  >();
  for (const day of input.keywordDays) {
    if (day.date < monthStart) continue;
    const id = keywordId(day.ad_group_external_id, day.criterion_id);
    const total = activity.get(id) ?? { impressions: 0, clicks: 0, cost_micros: 0, conversions: 0 };
    activity.set(id, {
      impressions: total.impressions + day.impressions,
      clicks: total.clicks + day.clicks,
      cost_micros: total.cost_micros + day.cost_micros,
      conversions: round(total.conversions + day.conversions, 2),
    });
  }

  const keywords: AdKeyword[] = input.keywords
    .filter((keyword) => !keyword.negative && keyword.ad_group_external_id !== '')
    .flatMap((keyword) => {
      const external = input.externalIds.get(keyword.campaign_id);
      if (!external) return [];
      const id = keywordId(keyword.ad_group_external_id, keyword.criterion_id);
      return [
        {
          id,
          campaign_external_id: external,
          ad_group_id: keyword.ad_group_external_id,
          ad_group_name: groupNames.get(keyword.ad_group_external_id) ?? 'Unnamed ad group',
          criterion_id: keyword.criterion_id,
          text: keyword.text,
          match_type: keyword.match_type,
          status: keyword.status,
          cpc_bid_micros: keyword.cpc_bid_micros,
          manual_bidding: keyword.manual_bidding,
          ...(activity.get(id) ?? { impressions: 0, clicks: 0, cost_micros: 0, conversions: 0 }),
        },
      ];
    })
    .slice(0, MAX_KEYWORDS_SHOWN);

  const terms = new Map<string, KeywordContext['searchTerms'][number]>();
  for (const day of input.searchTermDays) {
    const external = input.externalIds.get(day.campaign_id);
    if (!external || day.date < termsFrom) continue;
    const key = `${external}|${day.search_term}`;
    const total = terms.get(key) ?? {
      campaign_external_id: external,
      term: day.search_term,
      clicks: 0,
      cost_micros: 0,
      conversions: 0,
    };
    terms.set(key, {
      ...total,
      clicks: total.clicks + day.clicks,
      cost_micros: total.cost_micros + day.cost_micros,
      conversions: round(total.conversions + day.conversions, 2),
    });
  }

  return {
    keywords,
    adGroups: input.adGroups.flatMap((group) => {
      const external = input.externalIds.get(group.campaign_id);
      return external
        ? [{ id: group.external_id, name: group.name, campaign_external_id: external }]
        : [];
    }),
    negatives: input.keywords.flatMap((keyword) => {
      const external = input.externalIds.get(keyword.campaign_id);
      return keyword.negative && keyword.ad_group_external_id === '' && external
        ? [{ campaign_external_id: external, text: keyword.text, match_type: keyword.match_type }]
        : [];
    }),
    searchTerms: [...terms.values()]
      .sort((a, b) => b.cost_micros - a.cost_micros)
      .slice(0, MAX_SEARCH_TERMS_SHOWN),
  };
}
