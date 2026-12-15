import type {
  ApprovalEvidenceItem,
  ApprovalRequest,
  BudgetSettings,
  Campaign,
} from '@adnest/shared';
import {
  normalizeKeywordText,
  type AdGroupState,
  type AdKeyword,
  type ExistingAd,
  type SearchTerm,
} from './keywords';
import { label } from '../metrics/accountSignals';

/**
 * The arithmetic behind a review, done in code so the model never has to calculate:
 * small models get sums and ratios wrong. Pure. Money stays in micros until it is
 * turned into a number for the prompt or a formatted amount for a person.
 */

const MICROS = 1_000_000;

/** Micros → currency units, rounded to cents, for the prompt. */
const units = (micros: number) => Math.round(micros / 10_000) / 100;
const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/** "$1,234.50". Falls back to a plain number if the currency code is not one Intl knows. */
export function formatAmount(micros: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(micros / MICROS);
  } catch {
    return `${(micros / MICROS).toFixed(2)} ${currency}`;
  }
}

/** Where `today` falls in its calendar month (UTC, the day boundary synced data uses). */
export function monthProgress(today: Date): { daysElapsed: number; daysInMonth: number } {
  const daysInMonth = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return { daysElapsed: today.getUTCDate(), daysInMonth };
}

export type CampaignFigures = {
  cost_per_conversion: number | null;
  cost_per_click: number | null;
  conversion_rate_pct: number | null;
  share_of_account_spend_pct: number | null;
  average_daily_spend: number;
  /** Average daily spend as a share of the daily budget. Null without a budget. */
  daily_budget_used_pct: number | null;
};

export function campaignFigures(
  campaign: Campaign,
  accountSpendMicros: number,
  daysElapsed: number,
): CampaignFigures {
  const {
    spend_month_micros: spend,
    clicks_month: clicks,
    conversions_month: conversions,
  } = campaign;
  const averageDaily = spend / daysElapsed;
  return {
    cost_per_conversion: conversions > 0 ? units(spend / conversions) : null,
    cost_per_click: clicks > 0 ? units(spend / clicks) : null,
    conversion_rate_pct: clicks > 0 ? oneDecimal((conversions / clicks) * 100) : null,
    share_of_account_spend_pct:
      accountSpendMicros > 0 ? oneDecimal((spend / accountSpendMicros) * 100) : null,
    average_daily_spend: units(averageDaily),
    daily_budget_used_pct:
      campaign.daily_budget_micros !== null
        ? oneDecimal((averageDaily / campaign.daily_budget_micros) * 100)
        : null,
  };
}

export type AccountFigures = {
  days_elapsed_in_month: number;
  days_in_month: number;
  spend_this_month: number;
  conversions_this_month: number;
  cost_per_conversion: number | null;
  /** Spend so far, continued at the same daily rate to the end of the month. */
  projected_month_end_spend: number;
  enabled_daily_budgets_total: number;
  monthly_budget: number | null;
  projected_share_of_monthly_budget_pct: number | null;
  daily_cap: number | null;
};

/**
 * Totals across the campaigns that share `currency`. Campaigns in another currency are
 * left out rather than added to a sum that would mean nothing.
 */
export function accountFigures(
  campaigns: Campaign[],
  budget: BudgetSettings | null,
  currency: string,
  today: Date,
): AccountFigures {
  const { daysElapsed, daysInMonth } = monthProgress(today);
  const sameCurrency = campaigns.filter((campaign) => campaign.currency === currency);
  const spend = sameCurrency.reduce((sum, campaign) => sum + campaign.spend_month_micros, 0);
  const conversions = sameCurrency.reduce((sum, campaign) => sum + campaign.conversions_month, 0);
  const projected = (spend / daysElapsed) * daysInMonth;
  const limits = budget && budget.currency === currency ? budget : null;
  return {
    days_elapsed_in_month: daysElapsed,
    days_in_month: daysInMonth,
    spend_this_month: units(spend),
    conversions_this_month: conversions,
    cost_per_conversion: conversions > 0 ? units(spend / conversions) : null,
    projected_month_end_spend: units(projected),
    enabled_daily_budgets_total: units(
      sameCurrency
        .filter((campaign) => campaign.status === 'enabled')
        .reduce((sum, campaign) => sum + (campaign.daily_budget_micros ?? 0), 0),
    ),
    monthly_budget: limits?.monthly_budget_micros ? units(limits.monthly_budget_micros) : null,
    projected_share_of_monthly_budget_pct: limits?.monthly_budget_micros
      ? oneDecimal((projected / limits.monthly_budget_micros) * 100)
      : null,
    daily_cap: limits?.daily_cap_micros ? units(limits.daily_cap_micros) : null,
  };
}

/**
 * The numbers shown beside a keyword suggestion, from what Google Ads reports: the keyword's
 * own month for an existing keyword, or the matching search over the last 30 days for a new
 * or negative one.
 */
/** What is shown with a suggestion to pause or resume an ad: Google's own 30-day figures. */
export function buildAdEvidence(ad: ExistingAd, currency: string): ApprovalEvidenceItem[] {
  return [
    { label: 'Ad', value: ad.headlines[0] ?? ad.ad_id },
    { label: 'Ad group', value: ad.ad_group_name },
    ...(ad.ad_strength ? [{ label: 'Ad Strength', value: label(ad.ad_strength)! }] : []),
    { label: 'Spend, last 30 days', value: formatAmount(ad.cost_micros, currency) },
    { label: 'Clicks, last 30 days', value: ad.clicks.toLocaleString('en-US') },
    {
      label: 'Conversions, last 30 days',
      value: (Math.round(ad.conversions * 100) / 100).toLocaleString('en-US'),
    },
  ].map((item) => ({ ...item, value: item.value.slice(0, 120) }));
}

/** What is shown with a suggestion to pause or resume an ad group: Google's 30-day figures. */
export function buildAdGroupEvidence(
  group: AdGroupState,
  currency: string,
): ApprovalEvidenceItem[] {
  return [
    { label: 'Ad group', value: group.name.slice(0, 120) },
    { label: 'Spend, last 30 days', value: formatAmount(group.cost_micros, currency) },
    { label: 'Clicks, last 30 days', value: group.clicks.toLocaleString('en-US') },
    {
      label: 'Conversions, last 30 days',
      value: (Math.round(group.conversions * 100) / 100).toLocaleString('en-US'),
    },
  ];
}

export function buildKeywordEvidence(input: {
  kind: ApprovalRequest['kind'];
  proposed: ApprovalRequest['proposed'];
  /** The existing keyword, or null when the proposal adds one. */
  keyword: AdKeyword | null;
  currency: string;
  searchTerms: SearchTerm[];
  campaignExternalId: string;
}): ApprovalEvidenceItem[] {
  const { proposed, keyword, currency } = input;
  const money = (micros: number) => formatAmount(micros, currency);
  const count = (value: number) => value.toLocaleString('en-US');
  const target = proposed.keyword;
  if (!target) return [];
  const evidence: ApprovalEvidenceItem[] = [
    { label: 'Keyword', value: `${target.text} (${target.match_type} match)` },
  ];
  if (target.ad_group_name) evidence.push({ label: 'Ad group', value: target.ad_group_name });

  if (keyword) {
    if (proposed.cpc_bid_micros !== undefined && keyword.cpc_bid_micros) {
      const change =
        ((proposed.cpc_bid_micros - keyword.cpc_bid_micros) / keyword.cpc_bid_micros) * 100;
      evidence.push({
        label: 'Bid',
        value: `${money(keyword.cpc_bid_micros)} → ${money(proposed.cpc_bid_micros)} (${change > 0 ? '+' : ''}${oneDecimal(change)}%)`,
      });
    }
    evidence.push(
      { label: 'Spend this month', value: money(keyword.cost_micros) },
      { label: 'Clicks', value: count(keyword.clicks) },
      {
        label: 'Conversions',
        value: count(Math.round(keyword.conversions * 100) / 100),
      },
    );
    return evidence;
  }

  // A new or negative keyword: show the search it answers, if people searched exactly that.
  const wanted = normalizeKeywordText(target.text);
  const term = input.searchTerms.find(
    (search) =>
      search.campaign_external_id === input.campaignExternalId &&
      normalizeKeywordText(search.term) === wanted,
  );
  if (term) {
    evidence.push(
      { label: 'Searches cost (30 days)', value: money(term.cost_micros) },
      { label: 'Clicks (30 days)', value: count(term.clicks) },
      {
        label: 'Conversions (30 days)',
        value: count(Math.round(term.conversions * 100) / 100),
      },
    );
  }
  return evidence;
}

/**
 * The numbers shown beside a suggestion. Written here, from the stored figures, so they
 * are always the real ones: the model explains, it does not supply the evidence.
 */
export function buildEvidence(
  campaign: Campaign,
  proposed: ApprovalRequest['proposed'],
): ApprovalEvidenceItem[] {
  const { currency } = campaign;
  const money = (micros: number) => formatAmount(micros, currency);
  const evidence: ApprovalEvidenceItem[] = [];

  if (proposed.daily_budget_micros !== undefined && campaign.daily_budget_micros !== null) {
    const change =
      ((proposed.daily_budget_micros - campaign.daily_budget_micros) /
        campaign.daily_budget_micros) *
      100;
    evidence.push({
      label: 'Daily budget',
      value: `${money(campaign.daily_budget_micros)} → ${money(proposed.daily_budget_micros)} (${change > 0 ? '+' : ''}${oneDecimal(change)}%)`,
    });
  } else if (campaign.daily_budget_micros !== null) {
    evidence.push({ label: 'Daily budget', value: money(campaign.daily_budget_micros) });
  }
  evidence.push(
    { label: 'Spend this month', value: money(campaign.spend_month_micros) },
    { label: 'Clicks', value: campaign.clicks_month.toLocaleString('en-US') },
    { label: 'Conversions', value: campaign.conversions_month.toLocaleString('en-US') },
    {
      label: 'Cost per conversion',
      value:
        campaign.conversions_month > 0
          ? money(Math.round(campaign.spend_month_micros / campaign.conversions_month))
          : 'No conversions yet',
    },
  );
  return evidence;
}
