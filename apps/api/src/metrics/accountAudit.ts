import type {
  AccountAudit,
  AuditFinding,
  BusinessProfile,
  BusinessSummary,
  Campaign,
} from '@adnest/shared';
import { CHANGE_LIMITS } from '../policy/changePolicy';
import type {
  DailyMetrics,
  KeywordDay,
  SearchTermDay,
  StoredCampaignState,
  StoredConversionAction,
  StoredKeyword,
  StoredRecommendation,
} from '../repositories/types';
import { formatAmount } from './attention';
import { conversionTracking, label } from './accountSignals';
import { comparePeriods } from './periods';

/*
 * The account audit: a short list of what most affects the business, worked out by code from
 * AdNest's synced copies (never live from Google). Every finding states its figures and only
 * appears when there is enough data behind it; small samples are reported as too small, not
 * judged. Pure.
 */

/** Days the audit looks back over (complete days, up to yesterday). */
export const AUDIT_DAYS = 30;
/** Findings shown; the rest are counted. */
export const AUDIT_SHOWN = 8;

/** Clicks a campaign needs over 30 days before "no conversions" says anything. */
const MIN_CLICKS_NO_CONVERSIONS = 30;
/** Clicks a keyword needs over 30 days before "no conversions" says anything. */
const MIN_KEYWORD_CLICKS = 20;
/** Clicks a search term needs over 30 days to count as wasted. */
const MIN_TERM_CLICKS = 3;
/** Conversions in each of the two weeks before a change in cost per conversion is judged. */
const MIN_WEEKLY_CONVERSIONS = 5;
/** A rise in cost per conversion worth reporting, in percent. */
const CPA_RISE_PCT = 30;
/** Conversions over 30 days before a budget-limited campaign is called a good performer. */
const MIN_PERFORMER_CONVERSIONS = 5;
/** Below this many clicks over 30 days, the account as a whole is too small to judge. */
const MIN_ACCOUNT_CLICKS = 100;
/** How far enabled budgets may run above the owner's monthly budget before it is said. */
const OVER_PLAN_PCT = 10;
/** Google's monthly limit for an average daily budget (fact.budget.daily_average). */
const DAYS_PER_MONTH = 30.4;

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

export type AuditInput = {
  today: string;
  /** The organization's campaigns from Google Ads (removed ones left out by the caller). */
  campaigns: Campaign[];
  /** Daily campaign figures covering at least the last AUDIT_DAYS days. */
  daily: DailyMetrics[];
  keywords: StoredKeyword[];
  keywordDays: KeywordDay[];
  searchTermDays: SearchTermDay[];
  campaignStates: StoredCampaignState[];
  conversionActions: StoredConversionAction[];
  /** When conversion actions were last copied; null means never, so tracking is unknown. */
  conversionActionsSyncedAt: string | null;
  recommendations: StoredRecommendation[];
  business: BusinessSummary | null;
  profile: BusinessProfile | null;
  /** Milliseconds now, for the age of the figures. */
  now: number;
  /** Findings kept; AUDIT_SHOWN when not given. */
  shown?: number;
};

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;
const pct = (value: number) => `${value > 0 ? '+' : ''}${value}%`;

type Totals = { cost: number; clicks: number; conversions: number; impressions: number };
const empty = (): Totals => ({ cost: 0, clicks: 0, conversions: 0, impressions: 0 });
const add = (
  total: Totals,
  row: { cost_micros: number; clicks: number; conversions: number; impressions: number },
) => {
  total.cost += row.cost_micros;
  total.clicks += row.clicks;
  total.conversions = Math.round((total.conversions + row.conversions) * 100) / 100;
  total.impressions += row.impressions;
};

export function auditAccount(input: AuditInput): AccountAudit {
  const to = shift(input.today, -1);
  const from = shift(input.today, -AUDIT_DAYS);
  const campaigns = input.campaigns.filter((campaign) => campaign.status !== 'removed');
  const byId = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  const currency = campaigns[0]?.currency ?? null;
  const money = (micros: number, cur = currency) =>
    cur ? formatAmount(micros, cur) : `${micros / 1_000_000}`;

  if (campaigns.length === 0) {
    return {
      has_google_ads: false,
      findings: [],
      total: 0,
      period: { from, to },
      totals: { spend_micros: 0, clicks: 0, conversions: 0, currency: null },
      data_note: null,
    };
  }

  // 30-day totals per campaign and for the account.
  const perCampaign = new Map<string, Totals>();
  const account = empty();
  for (const day of input.daily) {
    if (day.date < from || day.date > to || !byId.has(day.campaign_id)) continue;
    const total = perCampaign.get(day.campaign_id) ?? empty();
    add(total, day);
    perCampaign.set(day.campaign_id, total);
    add(account, day);
  }
  const accountCpa = account.conversions > 0 ? account.cost / account.conversions : null;

  const tracking = input.conversionActionsSyncedAt
    ? conversionTracking(input.conversionActions, input.today)
    : null;
  const trackingWorks = tracking?.status === 'recording' || account.conversions > 0;

  const findings: AuditFinding[] = [];
  const finding = (
    f: Omit<
      AuditFinding,
      'opportunity' | 'campaign_id' | 'amount_micros' | 'currency' | 'evidence'
    > &
      Partial<AuditFinding>,
  ) =>
    findings.push({
      opportunity: false,
      campaign_id: null,
      amount_micros: null,
      currency: null,
      evidence: [],
      ...f,
    });

  // ---------------------------------------------------------------- conversion tracking
  if (tracking && tracking.status !== 'recording') {
    const spendNote =
      account.cost > 0 ? `${money(account.cost)} was spent over the last 30 days. ` : '';
    const base = {
      severity: account.cost > 0 ? ('high' as const) : ('medium' as const),
      amount_micros: account.cost > 0 ? account.cost : null,
      currency,
      review: 'campaigns' as const,
      evidence: [
        { label: 'Conversion actions counted', value: String(tracking.counted_actions) },
        { label: 'Last conversion', value: tracking.last_conversion_date ?? 'never' },
      ],
    };
    if (tracking.status === 'not_set_up') {
      finding({
        ...base,
        kind: 'tracking_not_set_up',
        title: 'Conversion tracking is not set up',
        detail: `${spendNote}Nothing in the account counts as a sale or lead, so no campaign can be judged on results and smart bidding has nothing to learn from. Set up a conversion action in Google Ads first.`,
      });
    } else if (tracking.status === 'no_conversions_recorded') {
      finding({
        ...base,
        kind: 'no_conversions_recorded',
        title: 'Conversion tracking has never recorded a conversion',
        detail: `${spendNote}${plural(tracking.counted_actions, 'conversion action')} ${tracking.counted_actions === 1 ? 'is' : 'are'} set up, but none has recorded anything. Check that the tag fires on your thank-you page before judging any campaign.`,
      });
    } else {
      finding({
        ...base,
        kind: 'no_recent_conversions',
        title: `No conversion recorded for ${tracking.days_since_last_conversion} days`,
        detail: `${spendNote}The last conversion was on ${tracking.last_conversion_date}. Either sales stopped or tracking broke; check the tag before changing campaigns.`,
      });
    }
  }

  // ---------------------------------------------------------------- serving status
  for (const state of input.campaignStates) {
    const campaign = byId.get(state.campaign_id);
    if (!campaign || campaign.status !== 'enabled') continue;
    const reasons =
      state.primary_status_reasons.map((reason) => label(reason)?.toLowerCase()).join(', ') ||
      'none given';
    if (state.primary_status === 'NOT_ELIGIBLE' || state.primary_status === 'MISCONFIGURED') {
      finding({
        kind: 'campaign_not_serving',
        severity: 'high',
        title: `"${campaign.name}" is not showing ads`,
        detail: `Google reports it as ${label(state.primary_status)?.toLowerCase()} (${reasons}). It is switched on but cannot serve until that is fixed in Google Ads.`,
        campaign_id: campaign.id,
        review: 'campaigns',
        evidence: [
          { label: 'Google status', value: label(state.primary_status) ?? '' },
          { label: 'Reasons', value: reasons },
        ],
      });
    } else if (state.primary_status === 'PENDING') {
      finding({
        kind: 'campaign_under_review',
        severity: 'low',
        title: `"${campaign.name}" is waiting for Google`,
        detail: `Google reports it as pending (${reasons}), usually while ads are reviewed. Nothing to change yet.`,
        campaign_id: campaign.id,
        review: 'campaigns',
        evidence: [{ label: 'Reasons', value: reasons }],
      });
    }
  }

  // ---------------------------------------------------------------- spend without results
  if (trackingWorks) {
    for (const [campaignId, total] of perCampaign) {
      const campaign = byId.get(campaignId)!;
      if (total.clicks < MIN_CLICKS_NO_CONVERSIONS || total.conversions > 0) continue;
      finding({
        kind: 'spend_without_conversions',
        severity: 'high',
        title: `"${campaign.name}" spent ${money(total.cost, campaign.currency)} with no conversions`,
        detail: `${plural(total.clicks, 'click')} over 30 days and not one conversion, while the account does record conversions elsewhere. Look at what it targets before spending more.`,
        campaign_id: campaignId,
        amount_micros: total.cost,
        currency: campaign.currency,
        review: 'campaigns',
        evidence: [
          { label: 'Spend (30 days)', value: money(total.cost, campaign.currency) },
          { label: 'Clicks', value: String(total.clicks) },
          { label: 'Conversions', value: '0' },
        ],
      });
    }
  }

  // ---------------------------------------------------------------- search terms and keywords
  if (trackingWorks) {
    const terms = new Map<
      string,
      { campaign: string; term: string; cost: number; clicks: number; conversions: number }
    >();
    for (const day of input.searchTermDays) {
      if (day.date < from || day.date > to || !byId.has(day.campaign_id)) continue;
      const key = `${day.campaign_id}|${day.search_term}`;
      const total = terms.get(key) ?? {
        campaign: day.campaign_id,
        term: day.search_term,
        cost: 0,
        clicks: 0,
        conversions: 0,
      };
      total.cost += day.cost_micros;
      total.clicks += day.clicks;
      total.conversions += day.conversions;
      terms.set(key, total);
    }
    const wasted = new Map<string, Array<{ term: string; cost: number; clicks: number }>>();
    for (const total of terms.values()) {
      if (total.conversions > 0 || total.clicks < MIN_TERM_CLICKS || total.cost <= 0) continue;
      wasted.set(total.campaign, [...(wasted.get(total.campaign) ?? []), total]);
    }
    for (const [campaignId, list] of wasted) {
      const campaign = byId.get(campaignId)!;
      const cost = list.reduce((sum, term) => sum + term.cost, 0);
      const top = [...list].sort((a, b) => b.cost - a.cost).slice(0, 3);
      finding({
        kind: 'wasted_search_terms',
        severity: 'medium',
        title: `${plural(list.length, 'search')} cost ${money(cost, campaign.currency)} in "${campaign.name}" without a conversion`,
        detail: `People searched for things like ${top.map((t) => `"${t.term}"`).join(', ')}, clicked, and did not convert. Some may be worth adding as negative keywords.`,
        campaign_id: campaignId,
        amount_micros: cost,
        currency: campaign.currency,
        review: 'approvals',
        evidence: top.map((t) => ({
          label: t.term,
          value: `${plural(t.clicks, 'click')}, ${money(t.cost, campaign.currency)}`,
        })),
      });
    }

    const keywordText = new Map(
      input.keywords.map((k) => [`${k.ad_group_external_id}|${k.criterion_id}`, k.text]),
    );
    const keywordTotals = new Map<string, Totals & { campaign: string }>();
    for (const day of input.keywordDays) {
      if (day.date < from || day.date > to || !byId.has(day.campaign_id)) continue;
      const key = `${day.ad_group_external_id}|${day.criterion_id}`;
      const total = keywordTotals.get(key) ?? { ...empty(), campaign: day.campaign_id };
      add(total, day);
      keywordTotals.set(key, total);
    }
    const idle = [...keywordTotals.entries()].filter(
      ([, t]) => t.clicks >= MIN_KEYWORD_CLICKS && t.conversions === 0 && t.cost > 0,
    );
    if (idle.length > 0) {
      const cost = idle.reduce((sum, [, t]) => sum + t.cost, 0);
      const top = idle.sort((a, b) => b[1].cost - a[1].cost).slice(0, 3);
      finding({
        kind: 'keywords_without_conversions',
        severity: 'medium',
        title: `${plural(idle.length, 'keyword')} cost ${money(cost)} with no conversions`,
        detail: `Each had at least ${MIN_KEYWORD_CLICKS} clicks over 30 days and no conversion. Consider pausing them or tightening their match type.`,
        amount_micros: cost,
        currency,
        review: 'approvals',
        evidence: top.map(([key, t]) => ({
          label: keywordText.get(key) ?? 'keyword',
          value: `${plural(t.clicks, 'click')}, ${money(t.cost)}`,
        })),
      });
    }
  }

  // ---------------------------------------------------------------- trends
  const periods = comparePeriods(input.daily, input.today);
  for (const entry of periods.campaigns) {
    const campaign = byId.get(entry.campaign_id);
    const change = entry.change_pct.cost_per_conversion;
    if (
      !campaign ||
      change === null ||
      change < CPA_RISE_PCT ||
      entry.current.conversions < MIN_WEEKLY_CONVERSIONS ||
      entry.previous.conversions < MIN_WEEKLY_CONVERSIONS
    ) {
      continue;
    }
    const before = entry.previous.cost_per_conversion_micros!;
    const now = entry.current.cost_per_conversion_micros!;
    finding({
      kind: 'cost_per_conversion_rising',
      severity: 'medium',
      title: `Each conversion in "${campaign.name}" costs more`,
      detail: `It cost about ${money(before, campaign.currency)} per conversion the week before last and about ${money(now, campaign.currency)} last week. Worth finding out what changed before raising its budget.`,
      campaign_id: campaign.id,
      amount_micros: entry.current.cost_micros,
      currency: campaign.currency,
      review: 'campaigns',
      evidence: [
        {
          label: 'Cost per conversion',
          value: `${money(before, campaign.currency)} → ${money(now, campaign.currency)} (${pct(change)})`,
        },
        {
          label: 'Conversions',
          value: `${entry.previous.conversions} → ${entry.current.conversions}`,
        },
      ],
    });
  }

  // ---------------------------------------------------------------- budget
  for (const state of input.campaignStates) {
    const campaign = byId.get(state.campaign_id);
    const total = perCampaign.get(state.campaign_id);
    if (
      !campaign ||
      campaign.status !== 'enabled' ||
      !state.primary_status_reasons.includes('BUDGET_CONSTRAINED') ||
      !total ||
      total.conversions < MIN_PERFORMER_CONVERSIONS
    ) {
      continue;
    }
    const cpa = total.cost / total.conversions;
    if (accountCpa !== null && cpa > accountCpa) continue;
    finding({
      kind: 'budget_limited_performer',
      severity: 'medium',
      opportunity: true,
      title: `"${campaign.name}" works well but its budget holds it back`,
      detail: `Google says its budget limits how often it shows, and its ${total.conversions} conversions over 30 days cost about ${money(Math.round(cpa), campaign.currency)} each${accountCpa !== null ? `, no more than the account's ${money(Math.round(accountCpa), campaign.currency)}` : ''}. A careful raise of up to ${CHANGE_LIMITS.maxBudgetChangePct}% is worth considering if stock and margin allow.`,
      campaign_id: campaign.id,
      currency: campaign.currency,
      review: 'approvals',
      evidence: [
        { label: 'Conversions (30 days)', value: String(total.conversions) },
        { label: 'Cost per conversion', value: money(Math.round(cpa), campaign.currency) },
      ],
    });
  }

  const target = input.profile?.monthly_ad_budget_micros ?? null;
  if (target !== null && input.profile) {
    const enabled = campaigns.filter(
      (c) =>
        c.status === 'enabled' &&
        c.daily_budget_micros !== null &&
        c.currency === input.profile!.currency,
    );
    const monthly = Math.round(
      enabled.reduce((sum, c) => sum + c.daily_budget_micros!, 0) * DAYS_PER_MONTH,
    );
    const over = Math.round(((monthly - target) / target) * 1000) / 10;
    if (enabled.length > 0 && over > OVER_PLAN_PCT) {
      finding({
        kind: 'budgets_over_plan',
        severity: 'medium',
        title: 'Campaign budgets add up to more than your monthly budget',
        detail: `The switched-on campaigns can spend about ${money(monthly, input.profile.currency)} a month, ${over}% more than the ${money(target, input.profile.currency)} you set. Lower some budgets, or update your monthly budget in Settings.`,
        currency: input.profile.currency,
        review: 'settings',
        evidence: [
          { label: 'Daily budgets × 30.4', value: money(monthly, input.profile.currency) },
          { label: 'Your monthly budget', value: money(target, input.profile.currency) },
        ],
      });
    }
  }

  // ---------------------------------------------------------------- store economics
  const business = input.business;
  if (business?.has_store) {
    const storeCurrency = business.currency;
    for (const product of business.advertised_products) {
      const after = product.contribution_after_ads_micros;
      if (after === null || after >= 0 || !storeCurrency) continue;
      finding({
        kind: 'product_losing_money',
        severity: 'high',
        title: `"${product.title}" loses money after ads`,
        detail: `Over the last 30 days its estimated contribution after ad spend was ${money(after, storeCurrency)}: sales do not cover the cost of the goods and the ads. (Estimated: shipping and fees are not included.)`,
        amount_micros: -after,
        currency: storeCurrency,
        review: 'products',
        evidence: [
          {
            label: 'Ad spend',
            value:
              product.ad_spend_micros === null
                ? 'unknown'
                : money(product.ad_spend_micros, business.ad_currency ?? storeCurrency),
          },
          { label: 'Estimated contribution after ads', value: money(after, storeCurrency) },
        ],
      });
    }
    const soldOut = new Set(
      business.stock_alerts.filter((a) => a.level === 'out').map((a) => a.product_id),
    );
    for (const product of business.advertised_products) {
      if (!product.product_id || !soldOut.has(product.product_id) || !product.ad_spend_micros) {
        continue;
      }
      finding({
        kind: 'advertising_sold_out',
        severity: 'high',
        title: `Ads are still running for "${product.title}", which is sold out`,
        detail: `Google Ads spent ${money(product.ad_spend_micros, business.ad_currency ?? currency)} on it over the last 30 days. Clicks on a sold-out product cannot become sales.`,
        amount_micros: product.ad_spend_micros,
        currency: business.ad_currency ?? currency,
        review: 'products',
        evidence: [
          {
            label: 'Ad spend (30 days)',
            value: money(product.ad_spend_micros, business.ad_currency ?? currency),
          },
        ],
      });
    }
  }

  // ---------------------------------------------------------------- account state
  if (!campaigns.some((campaign) => campaign.status === 'enabled')) {
    finding({
      kind: 'nothing_running',
      severity: 'low',
      title: 'No campaign is switched on',
      detail: `All ${plural(campaigns.length, 'campaign')} are paused, so no ads are showing.`,
      review: 'campaigns',
    });
  }
  const newest = campaigns
    .map((c) => c.synced_at)
    .sort()
    .at(-1);
  if (newest && input.now - Date.parse(newest) > CHANGE_LIMITS.maxDataAgeHours * 3_600_000) {
    finding({
      kind: 'figures_out_of_date',
      severity: 'medium',
      title: 'The figures are more than a day old',
      detail: `Google Ads was last synced on ${newest.slice(0, 10)}. Sync again before acting on this list.`,
      review: 'connections',
    });
  }
  if (input.recommendations.length > 0) {
    const kinds = new Map<string, number>();
    for (const rec of input.recommendations) kinds.set(rec.type, (kinds.get(rec.type) ?? 0) + 1);
    const top = [...kinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    finding({
      kind: 'google_recommendations',
      severity: 'low',
      title: `Google has ${plural(input.recommendations.length, 'open recommendation')}`,
      detail: `Mostly ${top.map(([type, count]) => `${label(type)?.toLowerCase()} (${count})`).join(', ')}. They are Google's suggestions, not requirements; ask AdNest's AI which are worth applying for your business.`,
      review: 'approvals',
      evidence: top.map(([type, count]) => ({ label: label(type) ?? type, value: String(count) })),
    });
  }

  findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (b.amount_micros ?? 0) - (a.amount_micros ?? 0),
  );

  return {
    has_google_ads: true,
    findings: findings.slice(0, input.shown ?? AUDIT_SHOWN),
    total: findings.length,
    period: { from, to },
    totals: {
      spend_micros: account.cost,
      clicks: account.clicks,
      conversions: account.conversions,
      currency,
    },
    data_note:
      account.clicks < MIN_ACCOUNT_CLICKS
        ? `Only ${plural(account.clicks, 'click')} in the last 30 days: too little to judge how campaigns perform. Checks that need results stay quiet until there is more data.`
        : null,
  };
}
