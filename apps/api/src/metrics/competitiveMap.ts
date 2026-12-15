import type {
  CompetitiveEvidence,
  CompetitiveMap,
  CompetitiveOpportunity,
  MarketResearch,
  ResearchFinding,
} from '@adnest/shared';
import { AUDIT_DAYS, type AuditInput } from './accountAudit';
import { conversionTracking } from './accountSignals';
import { formatAmount } from './attention';

/*
 * The Competitive Map: each keyword the account bids on, and each search that cost money or
 * converted without being a keyword, placed by competition (share of searches lost to ad rank,
 * from Google, per campaign) and bid pressure (average cost per click actually paid). Every
 * figure is from AdNest's synced copies or Niche Intelligence; a missing one stays null with
 * the reason. Recommends only: nothing here proposes or changes anything. Pure.
 */

/** The most nodes of each kind, busiest first: more than a small map can show. */
export const MAP_KEYWORDS = 80;
export const MAP_SEARCH_TERMS = 40;
/** Clicks behind a figure before its confidence is medium, then high. */
const MEDIUM_CLICKS = 20;
const HIGH_CLICKS = 100;
/** Clicks without a conversion before a keyword or search is called wasted. */
const WASTE_CLICKS = 20;
const WASTE_SEARCH_CLICKS = 3;
/** Share lost to rank, or to budget, worth saying out loud. */
const RANK_LOSS_NOTABLE = 0.3;
const BUDGET_LOSS_NOTABLE = 0.2;
/** Texts shorter than this match too much when looked for inside other text. */
const MIN_MATCH = 4;
const COMPETITOR_CATEGORIES = new Set<ResearchFinding['category']>([
  'competitor_positioning',
  'competitor_offers',
  'cpc_pressure',
]);

export const UNAVAILABLE: CompetitiveMap['unavailable'] = [
  {
    name: 'Market search volume and Google’s competition rating',
    reason:
      'They come from Google’s Keyword Planner, which AdNest’s Google Ads API access level does not allow yet. Demand here is the impressions your own ads got.',
  },
  {
    name: 'Auction Insights (which competitors appear beside you)',
    reason: 'Google’s API reference marks these figures as not publicly available.',
  },
  {
    name: 'Location',
    reason:
      'AdNest does not copy figures by location from Google Ads yet, so the map cannot be filtered by place.',
  },
];

export type CompetitiveMapInput = {
  audit: AuditInput;
  /** The newest finished Niche Intelligence snapshot; null when there is none. */
  research: MarketResearch | null;
};

type Totals = {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  value: number;
  /** Impressions per campaign, to weigh each campaign's share lost to rank. */
  byCampaign: Map<string, number>;
};
const emptyTotals = (): Totals => ({
  impressions: 0,
  clicks: 0,
  cost: 0,
  conversions: 0,
  value: 0,
  byCampaign: new Map(),
});
function add(
  t: Totals,
  day: Pick<
    AuditInput['keywordDays'][number],
    | 'campaign_id'
    | 'impressions'
    | 'clicks'
    | 'cost_micros'
    | 'conversions'
    | 'conversion_value_micros'
  >,
) {
  t.impressions += day.impressions;
  t.clicks += day.clicks;
  t.cost += day.cost_micros;
  t.conversions += day.conversions;
  t.value += day.conversion_value_micros;
  t.byCampaign.set(day.campaign_id, (t.byCampaign.get(day.campaign_id) ?? 0) + day.impressions);
}

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const pctText = (share: number) => `${Math.round(share * 100)}%`;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function buildCompetitiveMap(input: CompetitiveMapInput): CompetitiveMap {
  const { audit } = input;
  const to = shift(audit.today, -1);
  const from = shift(audit.today, -AUDIT_DAYS);
  const currency = audit.campaigns[0]?.currency ?? null;
  const money = (micros: number) =>
    currency ? formatAmount(micros, currency) : `${round2(micros / 1_000_000)}`;
  const research = input.research?.status === 'done' ? input.research : null;
  const base = {
    has_google_ads: audit.campaigns.length > 0,
    currency,
    period: { from, to },
    competitor_evidence: (research?.findings ?? []).filter((f) =>
      COMPETITOR_CATEGORIES.has(f.category),
    ),
    niche_checked_at: research?.finished_at ?? null,
    unavailable: UNAVAILABLE,
  };
  if (!base.has_google_ads) return { ...base, opportunities: [] };

  const campaignName = new Map(audit.campaigns.map((c) => [c.id, c.name]));
  const state = new Map(audit.campaignStates.map((s) => [s.campaign_id, s]));
  const products = new Map<string, string[]>();
  for (const link of audit.business?.product_links ?? []) {
    if (link.confidence === 'uncertain') continue;
    products.set(link.campaign_id, [...(products.get(link.campaign_id) ?? []), link.product_title]);
  }
  const themeFindings = (research?.findings ?? []).filter((f) => f.category === 'keyword_themes');
  const competitors = (audit.profile?.competitors ?? [])
    .map((c) => c.trim())
    .filter((c) => c.length >= MIN_MATCH - 1);
  // Without working tracking, "no conversions" says nothing about a keyword.
  const trackingWorks =
    audit.conversionActionsSyncedAt !== null &&
    conversionTracking(audit.conversionActions, audit.today).status === 'recording';
  const inPeriod = (date: string) => date >= from && date <= to;

  // Keywords: enabled, not negative, aggregated by lower-case text across ad groups.
  const keywordText = new Map<
    string,
    { text: string; match: CompetitiveOpportunity['match_type'] }
  >();
  for (const k of audit.keywords) {
    if (k.negative || k.status !== 'enabled') continue;
    const key = `${k.campaign_id}|${k.ad_group_external_id}|${k.criterion_id}`;
    keywordText.set(key, { text: k.text, match: k.match_type });
  }
  const keywordTotals = new Map<
    string,
    Totals & { text: string; match: CompetitiveOpportunity['match_type'] }
  >();
  for (const day of audit.keywordDays) {
    if (!inPeriod(day.date)) continue;
    const kw = keywordText.get(
      `${day.campaign_id}|${day.ad_group_external_id}|${day.criterion_id}`,
    );
    if (!kw) continue;
    const id = kw.text.toLowerCase();
    const t = keywordTotals.get(id) ?? { ...emptyTotals(), text: kw.text, match: kw.match };
    add(t, day);
    keywordTotals.set(id, t);
  }

  // Searches not already a keyword (or excluded), by lower-case text.
  const termTotals = new Map<string, Totals & { text: string }>();
  for (const day of audit.searchTermDays) {
    if (!inPeriod(day.date) || day.status !== 'none') continue;
    const id = day.search_term.toLowerCase();
    if (keywordTotals.has(id)) continue;
    const t = termTotals.get(id) ?? { ...emptyTotals(), text: day.search_term };
    add(t, day);
    termTotals.set(id, t);
  }

  const busiest = <T extends Totals>(list: T[], limit: number) =>
    list.sort((a, b) => b.cost - a.cost || b.impressions - a.impressions).slice(0, limit);

  function node(
    kind: CompetitiveOpportunity['kind'],
    t: Totals & { text: string; match?: CompetitiveOpportunity['match_type'] },
  ): CompetitiveOpportunity {
    const campaignIds = [...t.byCampaign.keys()];
    const conversions = round2(t.conversions);
    const evidence: CompetitiveEvidence[] = [];
    const google = (label: string, value: string, kind: CompetitiveEvidence['kind'] = 'reported') =>
      evidence.push({ label, value, kind, source: 'google_ads', url: null });

    // Competition: each campaign's share lost to rank, weighed by this node's impressions there.
    let weighted = 0;
    let weight = 0;
    let budgetLost: number | null = null;
    for (const [id, impressions] of t.byCampaign) {
      const s = state.get(id);
      if (s?.search_rank_lost_impression_share != null && impressions > 0) {
        weighted += s.search_rank_lost_impression_share * impressions;
        weight += impressions;
      }
      if (s?.search_budget_lost_impression_share != null) {
        budgetLost = Math.max(budgetLost ?? 0, s.search_budget_lost_impression_share);
      }
    }
    const rankLost = weight > 0 ? round2(weighted / weight) : null;
    const competition: CompetitiveOpportunity['competition'] =
      rankLost === null
        ? {
            value: null,
            kind: null,
            note: 'Google reported no Search impression share for its campaign (not a Search campaign, too few impressions, or not synced yet).',
          }
        : {
            value: rankLost,
            kind: campaignIds.length > 1 ? 'derived' : 'reported',
            note: `Share of eligible searches the campaign lost because other ads ranked higher (Google, campaign level, last 30 days${campaignIds.length > 1 ? ', weighted across its campaigns by impressions' : ''}).`,
          };
    const cpc = t.clicks > 0 ? Math.round(t.cost / t.clicks) : null;
    const bid_pressure: CompetitiveOpportunity['bid_pressure'] =
      cpc === null
        ? { value: null, kind: null, note: 'No clicks in the last 30 days, so no price per click.' }
        : {
            value: cpc,
            kind: 'derived',
            note: 'Average cost per click you paid: cost ÷ clicks over the last 30 days.',
          };

    google('Impressions (30 days)', String(t.impressions));
    google('Clicks (30 days)', String(t.clicks));
    google('Cost (30 days)', money(t.cost));
    google('Conversions (30 days)', String(conversions));
    if (cpc !== null) google('Average cost per click', money(cpc), 'derived');
    if (rankLost !== null) google('Searches lost to ad rank', pctText(rankLost), competition.kind!);
    if (budgetLost !== null) google('Searches lost to budget', pctText(budgetLost));

    // Business relevance: what shows this matters to the business, judged by code.
    const reasons: string[] = [];
    const linked = [...new Set(campaignIds.flatMap((id) => products.get(id) ?? []))];
    if (conversions > 0) reasons.push(`Brought ${conversions} conversions in the last 30 days.`);
    if (linked.length > 0) {
      reasons.push(`Its campaign is linked to ${linked.slice(0, 3).join(', ')} in your store.`);
      evidence.push({
        label: 'Linked products',
        value: linked.slice(0, 3).join(', '),
        kind: 'reported',
        source: 'store',
        url: null,
      });
    }
    const lower = t.text.toLowerCase();
    const named = competitors.find((c) => lower.includes(c.toLowerCase()));
    if (named) reasons.push(`Names ${named}, a competitor in your business profile.`);
    const matching =
      lower.length >= MIN_MATCH
        ? (research?.findings ?? []).filter((f) => f.observation.toLowerCase().includes(lower))
        : [];
    for (const f of matching.slice(0, 3)) {
      evidence.push({
        label: f.basis === 'fact' ? 'Niche Intelligence' : 'Niche Intelligence (inference)',
        value: f.observation,
        kind: f.basis === 'fact' ? 'reported' : 'estimated',
        source: 'niche_intelligence',
        url: f.sources[0]?.url ?? null,
      });
    }
    if (themeFindings.some((f) => matching.includes(f))) {
      reasons.push('Niche Intelligence names it as a theme people search for in your market.');
    }
    const relevance: CompetitiveOpportunity['business_relevance']['level'] =
      conversions > 0 ? 'high' : reasons.length > 0 ? 'medium' : null;

    const confidence =
      t.clicks >= HIGH_CLICKS ? 'high' : t.clicks >= MEDIUM_CLICKS ? 'medium' : 'low';

    return {
      id: `${kind}:${lower}`,
      kind,
      theme: t.text,
      match_type: t.match ?? null,
      campaigns: campaignIds.map((id) => ({
        id,
        name: campaignName.get(id) ?? 'Unknown campaign',
      })),
      products: linked,
      search_demand: {
        value: t.impressions,
        kind: 'reported',
        note: 'Impressions your ads got in the last 30 days (Google). Total searches in the market are not available.',
      },
      competition,
      bid_pressure,
      customer_performance: {
        impressions: t.impressions,
        clicks: t.clicks,
        cost_micros: t.cost,
        conversions,
        conversion_value_micros: t.value,
        cost_per_conversion_micros: conversions > 0 ? Math.round(t.cost / conversions) : null,
      },
      business_relevance: { level: relevance, reasons },
      confidence,
      evidence,
      recommendation: recommend(kind, {
        clicks: t.clicks,
        cost: money(t.cost),
        conversions,
        rankLost,
        budgetLost,
        trackingWorks,
      }),
    };
  }

  const opportunities = [
    ...busiest([...keywordTotals.values()], MAP_KEYWORDS).map((t) => node('keyword', t)),
    ...busiest(
      [...termTotals.values()].filter((t) => t.clicks > 0 || t.conversions > 0),
      MAP_SEARCH_TERMS,
    ).map((t) => node('search_term', t)),
  ];
  return { ...base, opportunities };
}

/** AdNest's next step for one node, from its figures only. */
export function recommend(
  kind: CompetitiveOpportunity['kind'],
  f: {
    clicks: number;
    cost: string;
    conversions: number;
    rankLost: number | null;
    budgetLost: number | null;
    trackingWorks: boolean;
  },
): CompetitiveOpportunity['recommendation'] {
  const wasteAt = kind === 'keyword' ? WASTE_CLICKS : WASTE_SEARCH_CLICKS;
  if (f.conversions <= 0 && f.clicks >= wasteAt) {
    if (!f.trackingWorks) {
      return {
        action: `${f.clicks} clicks for ${f.cost} with no conversions, but conversion tracking is not recording, so AdNest cannot judge it. Fix tracking first.`,
        requires_approval: false,
      };
    }
    return kind === 'keyword'
      ? {
          action: `${f.clicks} clicks for ${f.cost} and no conversions. Consider pausing this keyword; that goes to an owner for approval.`,
          requires_approval: true,
        }
      : {
          action: `${f.clicks} clicks for ${f.cost} and no conversions. Consider adding it as a negative keyword; that goes to an owner for approval.`,
          requires_approval: true,
        };
  }
  if (f.conversions > 0) {
    if (kind === 'search_term') {
      return {
        action: `Brought ${f.conversions} conversions but is not a keyword yet. Consider adding it as a keyword; that goes to an owner for approval.`,
        requires_approval: true,
      };
    }
    if (f.budgetLost !== null && f.budgetLost >= BUDGET_LOSS_NOTABLE) {
      return {
        action: `It converts, and its campaign missed ${pctText(f.budgetLost)} of searches because the budget ran out. A higher daily budget could win more; a budget change goes to an owner for approval.`,
        requires_approval: true,
      };
    }
    if (f.rankLost !== null && f.rankLost >= RANK_LOSS_NOTABLE) {
      return {
        action: `It converts, but competitors outranked its campaign on ${pctText(f.rankLost)} of searches. More relevant ads and landing pages raise rank without paying more; a bid change goes to an owner for approval.`,
        requires_approval: true,
      };
    }
    return {
      action: 'It converts and holds its place. Keep it running and watch the cost per conversion.',
      requires_approval: false,
    };
  }
  return {
    action: 'Too few clicks to judge yet. AdNest looks again after every sync.',
    requires_approval: false,
  };
}
