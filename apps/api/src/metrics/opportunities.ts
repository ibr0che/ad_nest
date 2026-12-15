import type {
  ApprovalKind,
  ApprovalRequest,
  AttentionItem,
  AuditFinding,
  Opportunities,
  Opportunity,
  OpportunityType,
} from '@adnest/shared';
import { CHANGE_LIMITS } from '../policy/changePolicy';
import { auditAccount, type AuditInput } from './accountAudit';
import {
  BUDGET_RAISE_TYPES,
  conversionTracking,
  label,
  reviewRecommendations,
} from './accountSignals';
import { formatAmount } from './attention';

/*
 * The Opportunity Engine: AdNest's existing checks (the account audit, Attention, Google's
 * recommendations as AdNest reviews them) put into one shape, ranked by code. It adds one
 * check of its own, searches naming a competitor from the business profile. Detection only:
 * nothing here proposes or changes anything; pending proposals are attached as the state.
 * Pure.
 */

/** Conversions from competitor searches before the chance is rated medium, not low. */
const COMPETITOR_SURE_CONVERSIONS = 5;
/** Competitor names shorter than this match too many unrelated searches. */
const MIN_COMPETITOR_NAME = 3;

type Level = Opportunity['impact_level'];
type Mapping = {
  type: OpportunityType;
  approval: boolean;
  action: string;
  /** What it means for the business, given the money it concerns (formatted) when known. */
  impact: (money: string | null) => string;
  /** Proposal kinds that act on it, for the action state. */
  acts?: ApprovalKind[];
};

const wasted = (money: string | null) =>
  money
    ? `${money} spent over the last 30 days with no sale or lead to show for it.`
    : 'Spend with no sale or lead to show for it.';
const blind = (money: string | null) =>
  money
    ? `${money} spent over the last 30 days that cannot be judged on results.`
    : 'No campaign can be judged on sales or leads until this works.';
const fewerSales = () => 'Fewer sales or leads for the same money, or none at all.';
const BUDGET_KINDS: ApprovalKind[] = ['campaign.set_daily_budget'];

const FROM_AUDIT: Partial<Record<AuditFinding['kind'], Mapping>> = {
  tracking_not_set_up: {
    type: 'tracking_problem',
    approval: false,
    action:
      'Set up a conversion action in Google Ads for your sales or leads, then check that it records a test.',
    impact: blind,
  },
  no_conversions_recorded: {
    type: 'tracking_problem',
    approval: false,
    action: 'Check that the conversion tag fires on your thank-you or order page.',
    impact: blind,
  },
  no_recent_conversions: {
    type: 'tracking_problem',
    approval: false,
    action: 'Check that the conversion tag still fires before changing any campaign.',
    impact: blind,
  },
  campaign_not_serving: {
    type: 'performance_decline',
    approval: false,
    action: 'Fix the reason Google gives in Google Ads: the campaign is on but cannot show.',
    impact: () => 'No sales or leads from this campaign while it cannot show.',
  },
  spend_without_conversions: {
    type: 'wasted_spend',
    approval: true,
    action:
      'Look at its search terms and keywords, then propose pausing what brings clicks but no sales.',
    impact: wasted,
    acts: [
      'campaign.set_status',
      'campaign.set_daily_budget',
      'keyword.set_status',
      'keyword.add_negative',
    ],
  },
  wasted_search_terms: {
    type: 'search_term_waste',
    approval: true,
    action: 'Propose the searches that do not fit your business as negative keywords.',
    impact: wasted,
    acts: ['keyword.add_negative'],
  },
  keywords_without_conversions: {
    type: 'wasted_spend',
    approval: true,
    action: 'Propose pausing these keywords, or a tighter match type.',
    impact: wasted,
    acts: ['keyword.set_status', 'keyword.set_bid'],
  },
  cost_per_conversion_rising: {
    type: 'performance_decline',
    approval: false,
    action: 'Check its search terms and ads for what changed before giving it more budget.',
    impact: () => 'Each sale or lead costs noticeably more than it did.',
  },
  budget_limited_performer: {
    type: 'scaling_opportunity',
    approval: true,
    action: `Propose a budget raise of up to ${CHANGE_LIMITS.maxBudgetChangePct}% if stock and margin allow.`,
    impact: () => 'More sales or leads at a cost no higher than your account average.',
    acts: BUDGET_KINDS,
  },
  budgets_over_plan: {
    type: 'business_goal_mismatch',
    approval: true,
    action:
      'Propose lower budgets on the weakest campaigns, or raise your monthly budget in Settings.',
    impact: () => 'Google may spend more in a month than you planned.',
    acts: ['campaign.set_daily_budget', 'campaign.set_status'],
  },
  product_losing_money: {
    type: 'business_goal_mismatch',
    approval: true,
    action:
      'Propose a lower budget or bids for the campaigns advertising it, or review its price and costs.',
    impact: (money) =>
      money
        ? `About ${money} lost over the last 30 days after ad spend.`
        : 'Sales lose money after ad spend.',
  },
  advertising_sold_out: {
    type: 'wasted_spend',
    approval: true,
    action: 'Propose pausing the ads for it until it is back in stock.',
    impact: wasted,
  },
};

const FROM_ATTENTION: Partial<Record<AttentionItem['kind'], Mapping>> = {
  account_budget_used_up: {
    type: 'budget_constraint',
    approval: false,
    action: 'Raise or renew the account budget in Google Ads Billing.',
    impact: () => 'Your ads cannot show until the account budget is raised.',
  },
  account_budget_low: {
    type: 'budget_constraint',
    approval: false,
    action: 'Raise the account budget in Google Ads Billing before it runs out.',
    impact: () => 'Your ads stop when the account budget runs out.',
  },
  ads_stopped_showing: {
    type: 'performance_decline',
    approval: false,
    action: 'Check Billing in Google Ads first: a failed payment is the usual cause.',
    impact: fewerSales,
  },
  running_low: {
    type: 'business_goal_mismatch',
    approval: false,
    action: 'Restock it, or ease the ads for it before it sells out.',
    impact: () => 'Ads keep paying for clicks once it sells out.',
  },
  fresh_creative: {
    type: 'performance_decline',
    approval: true,
    action: 'Write fresh ad ideas for it; new ads go to your approvals, paused.',
    impact: fewerSales,
    acts: ['ad.create_rsa', 'ad.set_status'],
  },
};

const RANK: Record<Level, number> = { high: 0, medium: 1, low: 2 };
const URGENCY: Record<Opportunity['urgency'], number> = { now: 0, soon: 1, later: 2 };
const LOWER: Record<Level, Level> = { high: 'medium', medium: 'low', low: 'low' };
const URGENCY_OF: Record<Level, Opportunity['urgency']> = {
  high: 'now',
  medium: 'soon',
  low: 'later',
};
const BUDGET_LABELS = new Set([...BUDGET_RAISE_TYPES].map(label));

export type OpportunityInput = {
  /** What the account audit reads (auditService.inputFor). */
  audit: AuditInput;
  attention: AttentionItem[];
  /** Changes waiting for approval, for each opportunity's action state. */
  pending: ApprovalRequest[];
};

export function findOpportunities(input: OpportunityInput): Opportunities {
  const audit = auditAccount({ ...input.audit, shown: Infinity });
  const generated_at = new Date(input.audit.now).toISOString();
  if (!audit.has_google_ads) {
    return { generated_at, has_google_ads: false, data_note: null, opportunities: [] };
  }
  const spend = audit.totals.spend_micros;
  const stale = audit.findings.find((f) => f.kind === 'figures_out_of_date');
  // Old or thin figures: every judgement but tracking's is less certain.
  const shaky = stale !== undefined || audit.data_note !== null;
  const currency = input.audit.campaigns[0]?.currency ?? null;
  const money = (micros: number | null, cur: string | null) =>
    micros !== null && cur ? formatAmount(micros, cur) : null;
  const impactOf = (amount: number | null, severity: Level): Level => {
    if (amount === null || spend <= 0) return severity;
    const share = amount / spend;
    return share >= 0.2 ? 'high' : share >= 0.05 ? 'medium' : 'low';
  };

  const found: Array<Omit<Opportunity, 'proposals'> & { acts: ApprovalKind[] }> = [];
  const push = (
    o: Omit<Opportunity, 'proposals' | 'id' | 'confidence'> & {
      key: string;
      confidence: Level;
      acts?: ApprovalKind[];
    },
  ) => {
    const { key, acts = [], ...rest } = o;
    found.push({
      ...rest,
      id: `${o.source}:${key}:${o.campaign_id ?? 'account'}`,
      confidence: shaky && o.type !== 'tracking_problem' ? LOWER[o.confidence] : o.confidence,
      acts,
    });
  };

  for (const f of audit.findings) {
    const m = FROM_AUDIT[f.kind];
    if (!m) continue;
    push({
      key: f.kind,
      type: m.type,
      title: f.title,
      business_impact: m.impact(money(f.amount_micros, f.currency)),
      amount_micros: f.amount_micros,
      currency: f.currency,
      impact_level: impactOf(f.amount_micros, f.severity),
      confidence: 'high',
      urgency: f.opportunity ? 'soon' : URGENCY_OF[f.severity],
      explanation: f.detail,
      evidence: f.evidence,
      recommended_action: m.action,
      campaign_id: f.campaign_id,
      requires_approval: m.approval,
      source: 'audit',
      review: f.review,
      acts: m.acts,
    });
  }

  for (const item of input.attention) {
    const m = FROM_ATTENTION[item.kind];
    if (!m) continue;
    const severity: Level = item.severity === 'urgent' ? 'high' : 'medium';
    push({
      key: item.kind,
      type: m.type,
      title: item.title,
      business_impact: m.impact(null),
      amount_micros: null,
      currency: null,
      impact_level: severity,
      confidence: 'high',
      urgency: URGENCY_OF[severity],
      explanation: item.detail ?? item.title,
      evidence: [],
      recommended_action: m.action,
      campaign_id: item.campaign_id ?? null,
      requires_approval: m.approval,
      source: 'attention',
      review: item.review,
      acts: m.acts,
    });
  }

  // Google's recommendations, with AdNest's own concerns about each budget raise.
  const tracking = input.audit.conversionActionsSyncedAt
    ? conversionTracking(input.audit.conversionActions, input.audit.today).status
    : 'not_set_up';
  const reviewed = reviewRecommendations({
    recommendations: input.audit.recommendations,
    campaigns: input.audit.campaigns,
    business: input.audit.business,
    tracking,
  });
  for (const rec of reviewed) {
    const campaign = rec.campaign ? `"${rec.campaign}"` : 'the account';
    if (BUDGET_LABELS.has(rec.recommendation)) {
      const amounts = [
        ...(rec.current_daily_budget !== null
          ? [{ label: 'Daily budget now', value: String(rec.current_daily_budget) }]
          : []),
        ...(rec.recommended_daily_budget !== null
          ? [{ label: 'Google suggests', value: String(rec.recommended_daily_budget) }]
          : []),
        ...(rec.change_pct !== null ? [{ label: 'Change', value: `+${rec.change_pct}%` }] : []),
      ];
      // Already a scaling opportunity on AdNest's own figures: Google's view is more evidence.
      const scaling = found.find(
        (o) => o.type === 'scaling_opportunity' && o.campaign_id === rec.campaign_id,
      );
      if (scaling) {
        scaling.evidence.push(
          { label: 'Google also recommends', value: 'a larger budget' },
          ...amounts,
        );
        continue;
      }
      const concerns = rec.adnest_concerns;
      push({
        key: 'budget_recommendation',
        type: 'budget_constraint',
        title: `Google suggests a larger budget for ${campaign}`,
        business_impact: 'Google expects more clicks if the budget is raised.',
        amount_micros: null,
        currency: null,
        impact_level: 'medium',
        confidence: concerns.length > 0 ? 'low' : 'medium',
        urgency: 'soon',
        explanation: [
          `${rec.recommendation} is one of Google's recommendations: Google's suggestion, judged on clicks, not on your margins.`,
          ...concerns,
        ].join(' '),
        evidence: [...amounts, ...concerns.map((c) => ({ label: 'AdNest concern', value: c }))],
        recommended_action:
          concerns.length > 0
            ? 'Settle AdNest’s concerns first; only then propose a raise.'
            : `Propose a raise of up to ${CHANGE_LIMITS.maxBudgetChangePct}% at a time.`,
        campaign_id: rec.campaign_id,
        requires_approval: true,
        source: 'google_recommendation',
        review: 'approvals',
        acts: BUDGET_KINDS,
      });
    } else if (rec.recommendation?.toLowerCase().includes('keyword')) {
      push({
        key: `keywords:${rec.recommendation}`,
        type: 'keyword_opportunity',
        title: `Google suggests ${rec.count === 1 ? 'a keyword change' : `${rec.count} keyword changes`} for ${campaign}`,
        business_impact: 'New searches that could bring sales or leads.',
        amount_micros: null,
        currency: null,
        impact_level: 'low',
        confidence: 'medium',
        urgency: 'later',
        explanation: `Google has ${rec.count} open "${rec.recommendation?.toLowerCase()}" recommendation${rec.count === 1 ? '' : 's'} for ${campaign}. They are Google's suggestions, not requirements.`,
        evidence: [{ label: rec.recommendation ?? 'Keyword', value: String(rec.count) }],
        recommended_action:
          'Ask AdNest’s AI which fit your business; the keywords you choose go to your approvals.',
        campaign_id: rec.campaign_id,
        requires_approval: true,
        source: 'google_recommendation',
        review: 'ideas',
        acts: ['keyword.add'],
      });
    }
  }

  // Searches naming a competitor from the business profile that brought sales or leads.
  const { from, to } = audit.period;
  for (const name of input.audit.profile?.competitors ?? []) {
    const needle = name.trim().toLowerCase();
    if (needle.length < MIN_COMPETITOR_NAME) continue;
    const terms = new Set<string>();
    let cost = 0;
    let conversions = 0;
    for (const day of input.audit.searchTermDays) {
      if (day.date < from || day.date > to || !day.search_term.toLowerCase().includes(needle)) {
        continue;
      }
      terms.add(day.search_term);
      cost += day.cost_micros;
      conversions += day.conversions;
    }
    conversions = Math.round(conversions * 100) / 100;
    if (conversions <= 0) continue;
    const spent = money(cost, currency);
    push({
      key: `competitor:${needle}`,
      type: 'competitor_opportunity',
      title: `Searches for "${name.trim()}" brought ${conversions} sales or leads`,
      business_impact: `${conversions} sales or leads${spent ? ` for ${spent}` : ''} from people looking at a competitor.`,
      amount_micros: cost,
      currency,
      impact_level: impactOf(cost, 'low'),
      confidence: conversions >= COMPETITOR_SURE_CONVERSIONS ? 'medium' : 'low',
      urgency: 'later',
      explanation: `${terms.size} search${terms.size === 1 ? '' : 'es'} naming ${name.trim()}, a competitor in your business profile, led to ${conversions} conversions over the last 30 days.`,
      evidence: [
        { label: 'Searches', value: [...terms].slice(0, 3).join(', ') },
        { label: 'Spend (30 days)', value: spent ?? String(cost / 1_000_000) },
        { label: 'Conversions', value: String(conversions) },
      ],
      recommended_action:
        'Consider an ad group for these searches with ads that say why you are the better choice; new keywords go to your approvals.',
      campaign_id: null,
      requires_approval: true,
      source: 'search_terms',
      review: 'campaigns',
      acts: ['keyword.add'],
    });
  }

  const seen = new Map<string, number>();
  const opportunities = found
    .sort(
      (a, b) =>
        URGENCY[a.urgency] - URGENCY[b.urgency] ||
        RANK[a.impact_level] - RANK[b.impact_level] ||
        RANK[a.confidence] - RANK[b.confidence] ||
        (b.amount_micros ?? 0) - (a.amount_micros ?? 0),
    )
    .map(({ acts, ...o }) => {
      // Two findings of one kind without a campaign (two products): keep ids unique.
      const n = seen.get(o.id) ?? 0;
      seen.set(o.id, n + 1);
      return {
        ...o,
        id: n === 0 ? o.id : `${o.id}:${n + 1}`,
        proposals: o.campaign_id
          ? input.pending.filter((p) => p.campaign_id === o.campaign_id && acts.includes(p.kind))
          : [],
      };
    });

  return {
    generated_at,
    has_google_ads: true,
    data_note: audit.data_note ?? (stale ? `${stale.title}. ${stale.detail}` : null),
    opportunities,
  };
}
