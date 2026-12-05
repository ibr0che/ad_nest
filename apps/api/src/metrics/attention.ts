/**
 * What needs the organization's attention, worked out by code from AdNest's own copies:
 * connections that stopped working, stock running out, changes waiting for a decision, and
 * campaigns spending without results. Every sentence is written here from figures; nothing
 * comes from the AI. Pure: no I/O.
 */
import type { AttentionItem, Connection, StockAlert, SyncRun } from '@adnest/shared';
import type { DailyMetrics } from '../repositories/types';
import type { CreativeSignal } from '../rules/creativeSignals';
import { findFundsItems, type FundsInput } from './funds';
import { comparePeriods } from './periods';

/** A campaign needs this many clicks in a week before "no conversions" means something. */
export const MIN_CLICKS_WITHOUT_CONVERSION = 20;
/** Days looked at to decide whether the account records conversions at all. */
export const CONVERSION_TRACKING_DAYS = 30;

const PROVIDER_NAMES: Record<Connection['provider'], string> = {
  google_ads: 'Google Ads',
  shopify: 'Shopify',
  tiktok_ads: 'TikTok',
  meta_ads: 'Meta',
};

const ORDER: Record<AttentionItem['kind'], number> = {
  connection_needs_reconnect: 0,
  sync_failed: 1,
  google_account_stopped: 2,
  account_budget_used_up: 3,
  ads_stopped_showing: 4,
  account_budget_low: 5,
  sold_out: 6,
  approvals_waiting: 7,
  running_low: 8,
  no_conversions_recorded: 9,
  spend_without_conversions: 10,
  fresh_creative: 11,
  ad_spend_over_plan: 12,
};

/** "$12.50", "€8.00": the amount in its own currency. */
export function formatAmount(micros: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(
      micros / 1_000_000,
    );
  } catch {
    return `${(micros / 1_000_000).toFixed(2)} ${currency}`;
  }
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

export function findAttention(input: {
  isOwner: boolean;
  connections: Pick<Connection, 'id' | 'provider' | 'status' | 'external_account_id'>[];
  latestRuns: Pick<SyncRun, 'connection_id' | 'status' | 'error'>[];
  waitingApprovals: number;
  stockAlerts: StockAlert[];
  /** Google Ads campaigns: AdNest id, name and currency (and status, for the funds checks). */
  campaigns: Array<{ id: string; name: string; currency: string; status?: string }>;
  /** What Google says about the account itself (metrics/funds.ts); absent: not checked. */
  account?: FundsInput['account'];
  /** When the campaigns' figures were last copied from Google Ads. */
  figuresSyncedAt?: string | null;
  /** Stored daily figures from at least CONVERSION_TRACKING_DAYS days before `today`. */
  daily: DailyMetrics[];
  /** yyyy-mm-dd */
  today: string;
  /** Campaigns whose ads may need fresh creative (rules/creativeSignals.ts). */
  creative?: CreativeSignal[];
}): AttentionItem[] {
  const items: AttentionItem[] = [];

  // Connections that stopped working.
  const latest = new Map(input.latestRuns.map((run) => [run.connection_id, run]));
  for (const connection of input.connections) {
    const name = PROVIDER_NAMES[connection.provider];
    if (connection.status === 'error') {
      items.push({
        kind: 'connection_needs_reconnect',
        severity: 'urgent',
        title: `${name} needs to be connected again`,
        detail: input.isOwner
          ? 'AdNest can no longer read it. Nothing is synced until it is connected again.'
          : 'AdNest can no longer read it. An owner needs to connect it again.',
        review: 'connections',
      });
      continue;
    }
    const run = latest.get(connection.id);
    if (run?.status === 'failed') {
      items.push({
        kind: 'sync_failed',
        severity: 'urgent',
        title: `The last ${name} sync failed`,
        detail: run.error,
        review: 'connections',
      });
    }
  }

  // Ads stopped, or about to stop, for lack of funds.
  items.push(
    ...findFundsItems({
      account: input.account ?? null,
      campaigns: input.campaigns,
      daily: input.daily,
      today: input.today,
      figuresSyncedAt: input.figuresSyncedAt ?? null,
    }),
  );

  // Stock that is selling and running out.
  for (const alert of input.stockAlerts) {
    const variant = alert.variant_title !== 'Default Title' ? ` (${alert.variant_title})` : '';
    if (alert.level === 'out') {
      items.push({
        kind: 'sold_out',
        severity: 'urgent',
        title: `${alert.product_title}${variant} is sold out`,
        detail: `${plural(alert.units_sold, 'unit')} sold in the last 30 days.`,
        review: 'products',
      });
    } else {
      const days =
        alert.days_of_stock === null
          ? ''
          : `, about ${plural(Math.max(1, Math.round(alert.days_of_stock)), 'day')} at the current rate`;
      items.push({
        kind: 'running_low',
        severity: 'warning',
        title: `${alert.product_title}${variant} is running low`,
        detail: `${plural(alert.inventory, 'unit')} left${days}.`,
        review: 'products',
      });
    }
  }

  // Changes waiting for an owner.
  if (input.waitingApprovals > 0) {
    const changes = plural(input.waitingApprovals, 'change');
    items.push({
      kind: 'approvals_waiting',
      severity: 'warning',
      title: input.isOwner
        ? `${changes} ${input.waitingApprovals === 1 ? 'is' : 'are'} waiting for your decision`
        : `${changes} ${input.waitingApprovals === 1 ? 'is' : 'are'} waiting for an owner`,
      detail: 'Nothing changes in Google Ads until an owner approves.',
      review: 'approvals',
    });
  }

  // Spending without results.
  const campaigns = new Map(input.campaigns.map((c) => [c.id, c]));
  const trackingFrom = shift(input.today, -CONVERSION_TRACKING_DAYS);
  const recent = input.daily.filter(
    (row) => campaigns.has(row.campaign_id) && row.date >= trackingFrom && row.date < input.today,
  );
  const recentCost = recent.reduce((total, row) => total + row.cost_micros, 0);
  const recentConversions = recent.reduce((total, row) => total + row.conversions, 0);
  if (recentCost > 0 && recentConversions === 0) {
    // Every campaign would show here: say the one thing that explains them all.
    const currency = input.campaigns[0]!.currency;
    items.push({
      kind: 'no_conversions_recorded',
      severity: 'warning',
      title: 'No conversions recorded in the last 30 days',
      detail: `Google Ads spent ${formatAmount(recentCost, currency)} and recorded no sales or leads. Conversion tracking may not be set up in Google Ads, so results cannot be judged.`,
      review: 'campaigns',
    });
  } else if (recentConversions > 0) {
    const week = comparePeriods(input.daily, input.today, 7);
    for (const period of week.campaigns) {
      const campaign = campaigns.get(period.campaign_id);
      const { cost_micros: cost, clicks, conversions } = period.current;
      if (!campaign || cost <= 0 || conversions > 0 || clicks < MIN_CLICKS_WITHOUT_CONVERSION) {
        continue;
      }
      items.push({
        kind: 'spend_without_conversions',
        severity: 'warning',
        title: `${campaign.name} spent ${formatAmount(cost, campaign.currency)} with no conversions`,
        detail: `${plural(clicks, 'click')} from ${week.current.from} to ${week.current.to}, and no sales or leads recorded.`,
        review: 'campaigns',
      });
    }
  }

  // Ads people click less, while what they sell still pays: new ad ideas, not less budget.
  for (const signal of input.creative ?? []) {
    items.push({
      kind: 'fresh_creative',
      severity: 'warning',
      title: `${signal.campaign_name}: people click its ads less often`,
      detail: `Clicks per 100 views fell from ${signal.previous_ctr_pct} to ${signal.current_ctr_pct} (${signal.change_pct}%) from ${signal.period.from} to ${signal.period.to}, on ${signal.impressions.toLocaleString('en-US')} views. ${
        signal.margin === 'healthy'
          ? 'The products it advertises still earn more than the ads cost.'
          : 'Whether what it sells earns more than the ads cost is not known.'
      } Fresh ad ideas may win the clicks back.`,
      review: 'ideas',
      campaign_id: signal.campaign_id,
    });
  }

  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => ORDER[a.item.kind] - ORDER[b.item.kind] || a.index - b.index)
    .map(({ item }) => item);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
