/**
 * Ads that stopped, or are about to stop, because the Google Ads account has no funds.
 * Pure: no I/O. Every sentence is written here from figures.
 *
 * What Google reports and what it does not (checked 2026-12-03, see
 * services/googleAdsAccountSignals.ts): an account's status, and an account budget for
 * accounts on monthly invoicing. It reports no prepaid balance and no declined payment. So:
 * - a suspended or cancelled account, and an account budget that is low or used up, are said
 *   as facts;
 * - for every other account the only sign is in the figures: campaigns that are switched on
 *   were being shown and then were not shown at all. That is said as what happened, with
 *   payments as the first thing to check, never as "you are out of funds".
 */
import type { AttentionItem } from '@adnest/shared';
import type { DailyMetrics, StoredAccountStatus } from '../repositories/types';

/** Complete days without a single view before "your ads stopped showing" is said. */
export const STOPPED_DAYS = 2;
/** The days before those that must show the ads were running. */
export const RUNNING_DAYS = 7;
/** ...with at least this many views in all, on at least this many of the days. */
export const MIN_VIEWS_WHILE_RUNNING = 100;
export const MIN_DAYS_WITH_VIEWS = 5;
/** An account budget is low when it covers this many days of recent spend or fewer... */
export const LOW_BUDGET_DAYS = 7;
/** ...or when this share of it or less is left. */
export const LOW_BUDGET_SHARE = 0.1;

export type FundsInput = {
  account: StoredAccountStatus | null;
  campaigns: Array<{ id: string; currency: string; status?: string }>;
  daily: DailyMetrics[];
  /** yyyy-mm-dd */
  today: string;
  /** When the campaigns' figures were last copied from Google Ads. */
  figuresSyncedAt: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const money = (micros: number, currency: string) => {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(
      micros / 1_000_000,
    );
  } catch {
    return `${(micros / 1_000_000).toFixed(2)} ${currency}`;
  }
};

export function findFundsItems(input: FundsInput): AttentionItem[] {
  const { today } = input;
  const item = (
    kind: AttentionItem['kind'],
    severity: AttentionItem['severity'],
    title: string,
    detail: string,
  ): AttentionItem => ({ kind, severity, title, detail, review: 'campaigns' });

  // What Google said at a sync a day or more ago may no longer be true.
  const account =
    input.account && input.account.synced_at.slice(0, 10) >= shift(today, -1)
      ? input.account
      : null;

  // CLOSED is left out: Google reports its test accounts as closed too.
  if (account?.account_status === 'SUSPENDED') {
    return [
      item(
        'google_account_stopped',
        'urgent',
        'Google has suspended your Google Ads account',
        'None of your ads are showing. Google says only its support team can switch a suspended account back on. Open Google Ads to see the reason; if it is about a payment, look under Billing.',
      ),
    ];
  }
  if (account?.account_status === 'CANCELED') {
    return [
      item(
        'google_account_stopped',
        'urgent',
        'Your Google Ads account is cancelled',
        'None of your ads are showing. An administrator of the account can reactivate it in Google Ads.',
      ),
    ];
  }

  const enabled = input.campaigns.filter((c) => (c.status ?? 'enabled') === 'enabled');
  const ids = new Set(enabled.map((c) => c.id));
  const currency = input.campaigns[0]?.currency;

  // An account budget: Google stops every ad in the account when it is reached.
  const limit = account?.budget_limit_micros ?? null;
  const served = account?.budget_served_micros ?? null;
  if (limit !== null && served !== null && limit > 0 && currency) {
    const left = limit - served;
    if (left <= 0) {
      return [
        item(
          'account_budget_used_up',
          'urgent',
          'Your Google Ads account budget is used up',
          `Google has served ${money(served, currency)} against an account budget of ${money(limit, currency)}, and stops every ad in the account when the budget is reached. Your ads start again when the budget is raised or a new one begins, under Billing in Google Ads.`,
        ),
      ];
    }
    const weekFrom = shift(today, -LOW_BUDGET_DAYS);
    const weekSpend = input.daily
      .filter((row) => row.date >= weekFrom && row.date < today)
      .reduce((total, row) => total + row.cost_micros, 0);
    const perDay = weekSpend / LOW_BUDGET_DAYS;
    const daysLeft = perDay > 0 ? left / perDay : null;
    if ((daysLeft !== null && daysLeft <= LOW_BUDGET_DAYS) || left <= limit * LOW_BUDGET_SHARE) {
      const lasts =
        daysLeft === null
          ? ''
          : ` At the last 7 days' spend (${money(Math.round(perDay), currency)} a day) that lasts about ${
              daysLeft < 1
                ? 'a day or less'
                : `${Math.floor(daysLeft)} ${Math.floor(daysLeft) === 1 ? 'day' : 'days'}`
            }.`;
      return [
        item(
          'account_budget_low',
          'warning',
          `${money(left, currency)} is left of your Google Ads account budget`,
          `Google has served ${money(served, currency)} of ${money(limit, currency)}.${lasts} Google stops every ad in the account when the budget is reached; it can be raised under Billing in Google Ads.`,
        ),
      ];
    }
  }

  // No balance to read: campaigns that are switched on were shown, then not at all.
  if (ids.size === 0 || input.figuresSyncedAt?.slice(0, 10) !== today) return [];
  const stoppedFrom = shift(today, -STOPPED_DAYS);
  const runningFrom = shift(stoppedFrom, -RUNNING_DAYS);
  let viewsSince = 0;
  let viewsBefore = 0;
  const daysWithViews = new Set<string>();
  for (const row of input.daily) {
    if (!ids.has(row.campaign_id) || row.date >= today || row.date < runningFrom) continue;
    if (row.date >= stoppedFrom) viewsSince += row.impressions;
    else if (row.impressions > 0) {
      viewsBefore += row.impressions;
      daysWithViews.add(row.date);
    }
  }
  if (
    viewsSince > 0 ||
    viewsBefore < MIN_VIEWS_WHILE_RUNNING ||
    daysWithViews.size < MIN_DAYS_WITH_VIEWS
  ) {
    return [];
  }
  const lastShown = [...daysWithViews].sort().at(-1)!;
  return [
    item(
      'ads_stopped_showing',
      'urgent',
      `Your ads have not been shown since ${lastShown}`,
      `Your switched-on campaigns were seen ${viewsBefore.toLocaleString('en-US')} times from ${runningFrom} to ${shift(stoppedFrom, -1)}, and not once on ${stoppedFrom} or ${shift(today, -1)}. Google can stop showing ads when a payment does not go through or the account has no funds left: check Billing in Google Ads first. Google does not tell AdNest your balance, so AdNest cannot see the reason itself.`,
    ),
  ];
}
