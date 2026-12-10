import { AWARENESS_TARGET, type ApprovalCampaignCreate } from '@adnest/shared';

/*
 * Creating an approved Search campaign in Google Ads: the operations for one all-or-nothing
 * GoogleAdsService Mutate, and the queries that read it back. Pure; the sync service sends
 * them.
 *
 * Checked against Google's v26 reference on 2026-11-28: MutateOperation (campaign_budget,
 * campaign, campaign_criterion, ad_group, ad_group_criterion, ad_group_ad operations);
 * temporary resource names with negative ids, each operation after the one creating its
 * parent, unique within the request (mutating best practices); Campaign (name,
 * advertising_channel_type required on create; status defaults to ENABLED, so PAUSED is set;
 * network_settings; contains_eu_political_advertising; campaign_budget; target_spend and
 * maximize_conversions with target_cpa_micros); CampaignBudget (amount_micros,
 * delivery_method, explicitly_shared defaults to true and then needs a name); CampaignCriterion
 * (location.geo_target_constant, language.language_constant, negative, keyword);
 * KeywordInfo (text, match_type). TargetSpend's target_spend_micros is deprecated and unused.
 *
 * TargetImpressionShare (v26 reference read 2026-12-10): location (TOP_OF_PAGE: the top box of
 * ads), location_fraction_micros (1% = 10,000) and cpc_bid_ceiling_micros, which Google says
 * is required. Setting it straight on a new Search campaign (not as a portfolio strategy) is
 * unverified until a live creation.
 *
 * A campaign set up without conversion tracking bids with TargetSpend or TargetImpressionShare
 * only: nothing about conversions is sent (no conversion goals, actions or targets).
 *
 * The ad groups and ads are created enabled inside the paused campaign, so launching later is
 * one change (the campaign's status) and nothing can serve until then.
 */

const MATCH = { exact: 'EXACT', phrase: 'PHRASE' } as const;

export function campaignCreateOperations(
  customerId: string,
  campaign: ApprovalCampaignCreate,
): unknown[] {
  const customer = `customers/${customerId}`;
  const budget = `${customer}/campaignBudgets/-1`;
  const campaignName = `${customer}/campaigns/-2`;
  const groupName = (index: number) => `${customer}/adGroups/${-3 - index}`;
  const keyword = (k: { text: string; match_type: 'exact' | 'phrase' }) => ({
    text: k.text,
    matchType: MATCH[k.match_type],
  });
  const bidding = biddingFields(campaign.bidding);

  return [
    {
      campaignBudgetOperation: {
        create: {
          resourceName: budget,
          // A budget of its own, never shared with other campaigns.
          name: `${campaign.name} (AdNest ${campaign.plan_id.slice(0, 8)})`,
          amountMicros: String(campaign.daily_budget_micros),
          deliveryMethod: 'STANDARD',
          explicitlyShared: false,
        },
      },
    },
    {
      campaignOperation: {
        create: {
          resourceName: campaignName,
          name: campaign.name,
          advertisingChannelType: 'SEARCH',
          status: 'PAUSED',
          campaignBudget: budget,
          networkSettings: {
            targetGoogleSearch: true,
            targetSearchNetwork: false,
            targetContentNetwork: false,
            targetPartnerSearchNetwork: false,
          },
          containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
          ...bidding,
        },
      },
    },
    ...campaign.geo_targets.map((geo) => ({
      campaignCriterionOperation: {
        create: { campaign: campaignName, location: { geoTargetConstant: geo.resource_name } },
      },
    })),
    {
      campaignCriterionOperation: {
        create: {
          campaign: campaignName,
          language: { languageConstant: campaign.language.resource_name },
        },
      },
    },
    ...campaign.negative_keywords.map((negative) => ({
      campaignCriterionOperation: {
        create: { campaign: campaignName, negative: true, keyword: keyword(negative) },
      },
    })),
    ...campaign.ad_groups.map((group, index) => ({
      adGroupOperation: {
        create: {
          resourceName: groupName(index),
          campaign: campaignName,
          name: group.name,
          status: 'ENABLED',
          type: 'SEARCH_STANDARD',
        },
      },
    })),
    ...campaign.ad_groups.flatMap((group, index) => [
      ...group.keywords.map((k) => ({
        adGroupCriterionOperation: {
          create: { adGroup: groupName(index), status: 'ENABLED', keyword: keyword(k) },
        },
      })),
      ...group.negative_keywords.map((k) => ({
        adGroupCriterionOperation: {
          create: { adGroup: groupName(index), negative: true, keyword: keyword(k) },
        },
      })),
    ]),
    ...campaign.ad_groups.map((group, index) => ({
      adGroupAdOperation: {
        create: {
          adGroup: groupName(index),
          status: 'ENABLED',
          ad: {
            finalUrls: [campaign.final_url],
            responsiveSearchAd: {
              headlines: group.ad.headlines.map((text) => ({ text })),
              descriptions: group.ad.descriptions.map((text) => ({ text })),
              ...(group.ad.path1 ? { path1: group.ad.path1 } : {}),
              ...(group.ad.path1 && group.ad.path2 ? { path2: group.ad.path2 } : {}),
            },
          },
        },
      },
    })),
  ];
}

/** The campaign's bidding scheme, as Google's Campaign fields. */
function biddingFields(bidding: ApprovalCampaignCreate['bidding']): Record<string, unknown> {
  switch (bidding.strategy) {
    case 'maximize_clicks':
      return { targetSpend: {} };
    case 'target_impression_share':
      return {
        targetImpressionShare: {
          location: AWARENESS_TARGET.location,
          locationFractionMicros: String(AWARENESS_TARGET.fraction_micros),
          cpcBidCeilingMicros: String(bidding.cpc_bid_ceiling_micros),
        },
      };
    case 'maximize_conversions':
      return { maximizeConversions: {} };
    case 'target_cpa':
      return { maximizeConversions: { targetCpaMicros: String(bidding.target_cpa_micros) } };
  }
}

/** The created campaign's resource name from Google's per-operation results. */
export function createdCampaignName(results: unknown[]): string | null {
  for (const result of results) {
    const name = (result as { campaignResult?: { resourceName?: unknown } }).campaignResult
      ?.resourceName;
    if (typeof name === 'string' && /^customers\/\d+\/campaigns\/\d+$/.test(name)) return name;
  }
  return null;
}

/* Reading a campaign back. Ids are digits, checked before a query is built. */
export const campaignByIdQuery = (id: string) => `
  SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type,
         campaign_budget.amount_micros
  FROM campaign
  WHERE campaign.id = ${id}`;

export const campaignAdGroupsQuery = (id: string) => `
  SELECT ad_group.id, ad_group.name
  FROM ad_group
  WHERE campaign.id = ${id} AND ad_group.status != 'REMOVED'`;

export const campaignKeywordsQuery = (id: string) => `
  SELECT ad_group_criterion.criterion_id
  FROM ad_group_criterion
  WHERE campaign.id = ${id} AND ad_group_criterion.type = 'KEYWORD'
    AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status != 'REMOVED'`;

export const campaignAdsQuery = (id: string) => `
  SELECT ad_group_ad.resource_name
  FROM ad_group_ad
  WHERE campaign.id = ${id} AND ad_group_ad.status != 'REMOVED'`;

export const CAMPAIGN_NAMES_QUERY = `
  SELECT campaign.id, campaign.name
  FROM campaign
  WHERE campaign.status != 'REMOVED'`;
