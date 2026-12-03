import type {
  StoredAccountStatus,
  StoredCampaignState,
  StoredConversionAction,
  StoredRecommendation,
} from '../repositories/types';

/*
 * Reading what Google Ads says about an account beyond its figures: each campaign's type,
 * bidding strategy and serving status, the conversion actions, and Google's open
 * recommendations. Queries and parsing are pure; the sync service does the I/O.
 *
 * Fields checked against Google's v26 reference on 2026-11-28: Campaign (primary_status,
 * primary_status_reasons, advertising_channel_type, bidding_strategy_type);
 * CampaignPrimaryStatusReason (BUDGET_CONSTRAINED); ConversionAction (status, type, category,
 * primary_for_goal, include_in_conversions_metric); Metrics (conversion_last_conversion_date,
 * conversion_last_received_request_date_time, both in the account's time zone, format not
 * stated, so only a leading yyyy-mm-dd is read); Recommendation (resource_name, type, campaign,
 * campaigns, dismissed, campaign_budget_recommendation with current_budget_amount_micros and
 * recommended_budget_amount_micros).
 */

export const CAMPAIGN_STATES_QUERY = `
  SELECT campaign.id, campaign.advertising_channel_type, campaign.bidding_strategy_type,
         campaign.primary_status, campaign.primary_status_reasons
  FROM campaign
  WHERE campaign.status != 'REMOVED'`;

export const CONVERSION_ACTIONS_QUERY = `
  SELECT conversion_action.id, conversion_action.name, conversion_action.status,
         conversion_action.type, conversion_action.category,
         conversion_action.primary_for_goal, conversion_action.include_in_conversions_metric,
         metrics.conversion_last_conversion_date,
         metrics.conversion_last_received_request_date_time
  FROM conversion_action
  WHERE conversion_action.status != 'REMOVED'`;

/*
 * The budget amounts of a budget recommendation (campaign_budget_recommendation.*) are listed
 * in the reference but Google refuses them in a query ("Unrecognized fields", seen on the
 * owner's account 2026-11-28), so they are not asked for: budget amounts stay unknown.
 */
export const RECOMMENDATIONS_QUERY = `
  SELECT recommendation.resource_name, recommendation.type, recommendation.campaign,
         recommendation.campaigns
  FROM recommendation
  WHERE recommendation.dismissed = FALSE`;

/*
 * Whether Google lets the account show ads at all, and its account budget. Checked against
 * Google's v26 reference and Google Ads Help on 2026-12-03:
 * - CustomerStatus: ENABLED, SUSPENDED ("unable to serve ads. May only be activated by Google
 *   support"), CANCELED ("Can be reactivated by an admin user"), CLOSED (permanent; test
 *   accounts are CLOSED too).
 * - An account budget is a spend cap across all campaigns: when costs reach it "all ads in
 *   the account will stop running". Google's billing guide ties account budgets to monthly
 *   invoicing; whether the query answers with no rows or an error on other accounts is not
 *   stated, so a refusal is treated as "no budget".
 * - Google reports no prepaid balance anywhere in the API, and no status reason about
 *   payments: those accounts are covered by the figures instead (metrics/funds.ts).
 */
export const ACCOUNT_STATUS_QUERY = `
  SELECT customer.id, customer.status
  FROM customer
  LIMIT 1`;

export const ACCOUNT_BUDGET_QUERY = `
  SELECT account_budget.id, account_budget.status,
         account_budget.approved_spending_limit_micros,
         account_budget.approved_spending_limit_type,
         account_budget.adjusted_spending_limit_micros,
         account_budget.adjusted_spending_limit_type,
         account_budget.amount_served_micros,
         account_budget.approved_start_date_time, account_budget.approved_end_date_time
  FROM account_budget
  WHERE account_budget.status = 'APPROVED'`;

/** The most conversion actions and recommendations kept for one account. */
export const MAX_CONVERSION_ACTIONS = 500;
export const MAX_RECOMMENDATIONS = 500;

type Row = Record<string, Record<string, unknown> | undefined>;

const digits = (value: unknown): string | null =>
  (typeof value === 'string' || typeof value === 'number') && /^\d{1,20}$/.test(String(value))
    ? String(value)
    : null;
const enumName = (value: unknown, max = 60): string | null =>
  typeof value === 'string' &&
  new RegExp(`^[A-Z_0-9]{1,${max}}$`).test(value) &&
  value !== 'UNSPECIFIED' &&
  value !== 'UNKNOWN'
    ? value
    : null;
const toNumber = (value: unknown): number | null => {
  const number = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
};
/**
 * The yyyy-mm-dd a date starts with. Google sends a placeholder near 1970 for something that
 * never happened (seen 2026-11-28: a tag that never fired), so dates before 2000 are unknown.
 */
const leadingDate = (value: unknown): string | null =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}/.test(value) &&
  value.slice(0, 10) >= '2000-01-01'
    ? value.slice(0, 10)
    : null;
/** The campaign id at the end of "customers/1/campaigns/2". */
const campaignIdOf = (resource: unknown): string | null =>
  typeof resource === 'string' ? (/\/campaigns\/(\d{1,20})$/.exec(resource)?.[1] ?? null) : null;

/** Google's campaign id → AdNest's campaign id. */
export type CampaignIds = ReadonlyMap<string, string>;

export function parseCampaignStates(rows: Row[], campaigns: CampaignIds): StoredCampaignState[] {
  return rows.flatMap((row) => {
    const campaignId = campaigns.get(digits(row.campaign?.id) ?? '');
    if (!campaignId) return [];
    const reasons = Array.isArray(row.campaign?.primaryStatusReasons)
      ? row.campaign.primaryStatusReasons.flatMap((reason) => enumName(reason) ?? [])
      : [];
    return [
      {
        campaign_id: campaignId,
        channel_type: enumName(row.campaign?.advertisingChannelType),
        bidding_strategy_type: enumName(row.campaign?.biddingStrategyType),
        primary_status: enumName(row.campaign?.primaryStatus),
        primary_status_reasons: [...new Set(reasons)].slice(0, 50),
      },
    ];
  });
}

/**
 * The account's status and its running account budget (started, not ended, the latest one
 * when Google sends several). `today` is yyyy-mm-dd. A budget without a limit is no budget
 * here: nothing can run out.
 */
export function parseAccountStatus(
  customerRows: Row[],
  budgetRows: Row[],
  today: string,
): Omit<StoredAccountStatus, 'synced_at'> {
  const amount = (value: unknown) => {
    const number = toNumber(value);
    return number !== null && number >= 0 ? Math.round(number) : null;
  };
  const running = budgetRows
    .flatMap((row) => {
      const budget = row.accountBudget;
      if (!budget || budget.status !== 'APPROVED') return [];
      const start = leadingDate(budget.approvedStartDateTime);
      const end = leadingDate(budget.approvedEndDateTime);
      if ((start !== null && start > today) || (end !== null && end < today)) return [];
      const limit =
        budget.adjustedSpendingLimitType === 'INFINITE'
          ? null
          : (amount(budget.adjustedSpendingLimitMicros) ??
            (budget.approvedSpendingLimitType === 'INFINITE'
              ? null
              : amount(budget.approvedSpendingLimitMicros)));
      return [{ start: start ?? '', limit, served: amount(budget.amountServedMicros) }];
    })
    .sort((a, b) => (a.start < b.start ? 1 : -1))[0];
  const known = running !== undefined && running.limit !== null && running.served !== null;
  return {
    account_status: enumName(customerRows[0]?.customer?.status),
    budget_limit_micros: known ? running.limit : null,
    budget_served_micros: known ? running.served : null,
  };
}

export function parseConversionActions(rows: Row[]): StoredConversionAction[] {
  const actions = new Map<string, StoredConversionAction>();
  for (const row of rows) {
    const action = row.conversionAction;
    const id = digits(action?.id);
    const name = typeof action?.name === 'string' ? action.name.slice(0, 1000) : null;
    const status = enumName(action?.status);
    if (!id || !name || !status) continue;
    actions.set(id, {
      external_id: id,
      name,
      status,
      type: enumName(action?.type, 80),
      category: enumName(action?.category, 80),
      // Google: "Defaults to true if not set"; the same is assumed for the metric flag.
      primary_for_goal: action?.primaryForGoal !== false,
      include_in_conversions: action?.includeInConversionsMetric !== false,
      last_conversion_date: leadingDate(row.metrics?.conversionLastConversionDate),
      last_tag_seen_date: leadingDate(row.metrics?.conversionLastReceivedRequestDateTime),
    });
  }
  return [...actions.values()].slice(0, MAX_CONVERSION_ACTIONS);
}

export function parseRecommendations(rows: Row[], campaigns: CampaignIds): StoredRecommendation[] {
  const recommendations = new Map<string, StoredRecommendation>();
  for (const row of rows) {
    const rec = row.recommendation as
      | {
          resourceName?: unknown;
          type?: unknown;
          campaign?: unknown;
          campaigns?: unknown;
          campaignBudgetRecommendation?: {
            currentBudgetAmountMicros?: unknown;
            recommendedBudgetAmountMicros?: unknown;
          };
        }
      | undefined;
    const resourceName = rec?.resourceName;
    const type = enumName(rec?.type, 80);
    if (
      typeof resourceName !== 'string' ||
      !/^customers\/\d{1,20}\/recommendations\/[^/\s]+$/.test(resourceName) ||
      resourceName.length > 400 ||
      !type
    ) {
      continue;
    }
    // One campaign named, either alone or as the only entry of the list: that campaign.
    const named = [
      campaignIdOf(rec?.campaign),
      ...(Array.isArray(rec?.campaigns) ? rec.campaigns.map(campaignIdOf) : []),
    ].filter((id): id is string => id !== null);
    const unique = [...new Set(named)];
    const campaignId = unique.length === 1 ? (campaigns.get(unique[0]!) ?? null) : null;
    const budget = rec?.campaignBudgetRecommendation;
    const current = toNumber(budget?.currentBudgetAmountMicros);
    const recommended = toNumber(budget?.recommendedBudgetAmountMicros);
    recommendations.set(resourceName, {
      resource_name: resourceName,
      type,
      campaign_id: campaignId,
      current_budget_micros: current !== null && current >= 0 ? Math.round(current) : null,
      recommended_budget_micros:
        recommended !== null && recommended >= 0 ? Math.round(recommended) : null,
    });
  }
  return [...recommendations.values()].slice(0, MAX_RECOMMENDATIONS);
}
