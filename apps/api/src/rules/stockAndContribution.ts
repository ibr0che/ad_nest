/**
 * AdNest's own rules for budget changes, worked out by code from what is known for certain:
 * which products a campaign is confirmed to advertise (product mapping), Google's own spend
 * on those products, and the store's stock and estimated contribution. They propose; they
 * never apply. Every proposal still passes the shared change policy and waits for an owner.
 * Pure: no I/O.
 *
 * - `stock`: in the last 7 complete days, at least half of what the campaign spent on
 *   products went to products that are sold out or will be within LOW_STOCK_DAYS.
 * - `contribution`: over the business period (30 days), the campaign spent at least
 *   MIN_CONTRIBUTION_SPEND on products, and at least half of it went to products whose
 *   estimated contribution after ads is negative (the ads cost more than the sales kept).
 *
 * Either way the proposal is the largest cut the policy allows (MAX_CHANGE_PCT), rounded
 * to whole cents so it never exceeds it. Only confirmed links count: a likely or uncertain
 * link never moves money.
 */
import {
  MAX_CHANGE_PCT,
  type ApprovalRequest,
  type Campaign,
  type ProductPerformance,
} from '@adnest/shared';
import { formatAmount } from '../metrics/attention';
import { normalizeItemId, type ProductDay, type ProductLink } from '../metrics/productMapping';

/** A product with this many days of stock or fewer counts as about to sell out. */
export const LOW_STOCK_DAYS = 7;
/** Product spend over 30 days below this (in micros of the ad currency) is too little to judge. */
export const MIN_CONTRIBUTION_SPEND = 20_000_000;
/** Share of the campaign's product spend that must be on the affected products. */
const MIN_SHARE = 0.5;
const CENT = 10_000;

export type RuleKind = 'stock' | 'contribution';

export type RuleProposal = {
  campaign: Campaign;
  rule: RuleKind;
  daily_budget_micros: number;
  reason: string;
  evidence: NonNullable<ApprovalRequest['evidence']>;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The largest cut within the policy, in whole cents; null when there is nothing to cut. */
export function cutBudget(current: number | null): number | null {
  if (current === null || current <= 0) return null;
  const cut = Math.floor((current * MAX_CHANGE_PCT) / 100 / CENT) * CENT;
  return cut > 0 ? current - cut : null;
}

const names = (titles: string[]) =>
  titles.length <= 3
    ? titles.join(', ')
    : `${titles.slice(0, 3).join(', ')} and ${titles.length - 3} more`;

export function proposeFromRules(input: {
  campaigns: Campaign[];
  links: Pick<ProductLink, 'campaign_id' | 'product_id' | 'confidence' | 'item_ids'>[];
  /** Product figures from at least 29 days before `today`. */
  productDays: Pick<ProductDay, 'campaign_id' | 'item_id' | 'date' | 'cost_micros'>[];
  /** The business summary's products with confirmed ad spend (`advertised_products`). */
  products: ProductPerformance[];
  /** yyyy-mm-dd */
  today: string;
}): RuleProposal[] {
  const owner = new Map<string, string>();
  for (const link of input.links) {
    if (link.confidence !== 'confirmed') continue;
    for (const itemId of link.item_ids) owner.set(`${link.campaign_id}|${itemId}`, link.product_id);
  }
  const products = new Map(
    input.products.flatMap((p) => (p.product_id ? [[p.product_id, p] as const] : [])),
  );
  const weekFrom = shift(input.today, -7);
  const periodFrom = shift(input.today, -29);

  // Each campaign's spend per product: last 7 complete days, and the 30-day period.
  const week = new Map<string, Map<string, number>>();
  const period = new Map<string, Map<string, number>>();
  const add = (
    into: Map<string, Map<string, number>>,
    campaignId: string,
    productId: string,
    cost: number,
  ) => {
    const own = into.get(campaignId) ?? new Map<string, number>();
    own.set(productId, (own.get(productId) ?? 0) + cost);
    into.set(campaignId, own);
  };
  for (const day of input.productDays) {
    const productId = owner.get(`${day.campaign_id}|${normalizeItemId(day.item_id)}`);
    if (!productId) continue;
    if (day.date >= weekFrom && day.date < input.today)
      add(week, day.campaign_id, productId, day.cost_micros);
    if (day.date >= periodFrom) add(period, day.campaign_id, productId, day.cost_micros);
  }

  const proposals: RuleProposal[] = [];
  for (const campaign of input.campaigns) {
    if (campaign.source !== 'google_ads' || campaign.status !== 'enabled') continue;
    const next = cutBudget(campaign.daily_budget_micros);
    if (next === null) continue;
    const money = (micros: number) => formatAmount(micros, campaign.currency);
    const newBudget = `${money(campaign.daily_budget_micros!)} to ${money(next)} a day`;

    const stock = stockRule(week.get(campaign.id), products);
    if (stock) {
      proposals.push({
        campaign,
        rule: 'stock',
        daily_budget_micros: next,
        reason: `In the last 7 days, ${money(stock.affected)} of the ${money(stock.total)} this campaign spent on products went to products that are sold out or about to be: ${names(stock.titles)}. Lowering its daily budget from ${newBudget} slows that spending until they are back in stock.`,
        evidence: [
          { label: 'Spent on products, last 7 days', value: money(stock.total) },
          { label: 'On sold-out or nearly sold-out products', value: money(stock.affected) },
          ...stock.details,
        ],
      });
      continue;
    }

    const losing = contributionRule(period.get(campaign.id), products);
    if (losing) {
      proposals.push({
        campaign,
        rule: 'contribution',
        daily_budget_micros: next,
        reason: `In the last 30 days, ${money(losing.affected)} of the ${money(losing.total)} this campaign spent on products went to products whose ads cost more than the sales kept after the cost of goods (estimated contribution after ads below zero): ${names(losing.titles)}. Lowering its daily budget from ${newBudget} limits the loss while you review them. This is an estimate, not profit: shipping and fees are not included.`,
        evidence: [
          { label: 'Spent on products, last 30 days', value: money(losing.total) },
          { label: 'On products losing money after ads', value: money(losing.affected) },
          ...losing.details,
        ],
      });
    }
  }
  return proposals;
}

type Found = {
  total: number;
  affected: number;
  titles: string[];
  details: Array<{ label: string; value: string }>;
};

function stockRule(
  spend: Map<string, number> | undefined,
  products: Map<string, ProductPerformance>,
): Found | null {
  if (!spend) return null;
  const total = [...spend.values()].reduce((sum, cost) => sum + cost, 0);
  if (total <= 0) return null;
  let affected = 0;
  const titles: string[] = [];
  const details: Found['details'] = [];
  for (const [productId, cost] of [...spend].sort((a, b) => b[1] - a[1])) {
    const product = products.get(productId);
    if (!product || product.inventory === null || cost <= 0) continue;
    const soldOut = product.inventory <= 0;
    const low = product.days_of_stock !== null && product.days_of_stock <= LOW_STOCK_DAYS;
    if (!soldOut && !low) continue;
    affected += cost;
    titles.push(product.title);
    details.push({
      label: product.title,
      value: soldOut
        ? 'sold out'
        : `${product.inventory} left, about ${Math.max(1, Math.round(product.days_of_stock!))} days`,
    });
  }
  return affected > 0 && affected >= total * MIN_SHARE
    ? { total, affected, titles, details: details.slice(0, 3) }
    : null;
}

function contributionRule(
  spend: Map<string, number> | undefined,
  products: Map<string, ProductPerformance>,
): Found | null {
  if (!spend) return null;
  const total = [...spend.values()].reduce((sum, cost) => sum + cost, 0);
  if (total < MIN_CONTRIBUTION_SPEND) return null;
  let affected = 0;
  const titles: string[] = [];
  for (const [productId, cost] of [...spend].sort((a, b) => b[1] - a[1])) {
    const product = products.get(productId);
    const afterAds = product?.contribution_after_ads_micros ?? null;
    if (!product || afterAds === null || afterAds >= 0 || cost <= 0) continue;
    affected += cost;
    titles.push(product.title);
  }
  return affected > 0 && affected >= total * MIN_SHARE
    ? { total, affected, titles, details: [] }
    : null;
}
