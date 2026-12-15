import type {
  AccountAudit,
  ApprovalRequest,
  Attention,
  AuditFinding,
  CampaignPerformance,
  PerformanceBucket,
  Pulse,
  PulseLine,
} from '@adnest/shared';
import { formatAmount } from './attention';

/** How many lines each Pulse answer shows; the full lists are on their own pages. */
export const PULSE_LINES = 3;
/** A week-on-week move smaller than this (in %) is "about the same". */
const STEADY_PCT = 10;
const TRACKING_KINDS = new Set([
  'tracking_not_set_up',
  'no_conversions_recorded',
  'no_recent_conversions',
]);

const results = (n: number) => {
  const shown = n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return `${shown} sale${n === 1 ? '' : 's'} or lead${n === 1 ? '' : 's'}`;
};

/**
 * The Pulse: six plain answers worked out by code from what the Overview's own services
 * already return. Pure, so it is tested without the services.
 */
export function buildPulse(input: {
  now: number;
  performance: CampaignPerformance;
  attention: Attention;
  audit: AccountAudit;
  approvalsWaiting: number;
  decided: ApprovalRequest[];
}): Pulse {
  const { performance, audit } = input;
  const currency = performance.currency;
  const money = (micros: number) => (currency ? formatAmount(micros, currency) : '');
  const names = new Map(performance.campaigns.map((c) => [c.id, c.name]));
  const complete = performance.buckets.filter((b) => b.complete);
  const thisWeek = complete.at(-1) ?? null;
  const lastWeek = complete.at(-2) ?? null;
  const line = (l: Partial<PulseLine> & Pick<PulseLine, 'tone' | 'title'>): PulseLine => ({
    detail: null,
    review: 'campaigns',
    campaign_id: null,
    ...l,
  });
  const fromFinding = (f: AuditFinding): PulseLine =>
    line({
      tone: f.opportunity ? 'good' : f.severity === 'low' ? 'neutral' : 'warning',
      title: f.title,
      detail: f.detail,
      review: f.review,
      campaign_id: f.campaign_id,
    });

  const trackingFinding = audit.findings.find((f) => TRACKING_KINDS.has(f.kind));
  const live = performance.campaigns.filter((c) => c.status !== 'removed');

  return {
    generated_at: new Date(input.now).toISOString(),
    has_google_ads: performance.has_google_ads,
    includes_samples: performance.includes_samples,
    currency,
    doing: doing(thisWeek, lastWeek, performance, money),
    changed: thisWeek && lastWeek ? changed(thisWeek, lastWeek, names, money, line) : [],
    worked: thisWeek
      ? thisWeek.campaigns
          .filter((c) => c.conversions > 0)
          .sort((a, b) => b.conversions - a.conversions || a.cost_micros - b.cost_micros)
          .slice(0, PULSE_LINES)
          .map((c) =>
            line({
              tone: 'good',
              title: `"${names.get(c.campaign_id) ?? 'A campaign'}" brought ${results(c.conversions)}`,
              detail: `${money(c.cost_micros)} spent last week${
                c.cost_per_conversion_micros !== null
                  ? `, ${money(c.cost_per_conversion_micros)} each`
                  : ''
              }.`,
              campaign_id: c.campaign_id,
            }),
          )
      : [],
    attention: input.attention.items,
    recommending: audit.findings
      .filter((f) => !f.opportunity)
      .slice(0, PULSE_LINES)
      .map(fromFinding),
    tracking: trackingFinding
      ? { status: 'not_working', detail: trackingFinding.title }
      : audit.totals.conversions > 0
        ? {
            status: 'working',
            detail: `Google Ads recorded ${results(audit.totals.conversions)} in the last 30 days.`,
          }
        : {
            status: 'unknown',
            detail: audit.has_google_ads
              ? 'No sales or leads recorded in the last 30 days, so AdNest cannot tell yet.'
              : 'Connect Google Ads to check this.',
          },
    campaigns: {
      running: live.filter((c) => c.status === 'enabled').length,
      paused: live.filter((c) => c.status === 'paused').length,
      // shortcut: counts only the audit's shown findings, fine while not-serving ranks high; count from campaign states if the audit list grows past its cut.
      not_serving: audit.findings.filter((f) => f.kind === 'campaign_not_serving').length,
    },
    approvals_waiting: input.approvalsWaiting,
    recent_actions: input.decided.filter((r) => r.status === 'approved').slice(0, 5),
  };
}

function doing(
  thisWeek: PerformanceBucket | null,
  lastWeek: PerformanceBucket | null,
  performance: CampaignPerformance,
  money: (micros: number) => string,
): Pulse['doing'] {
  const week = (b: PerformanceBucket | null) =>
    b && {
      from: b.from,
      to: b.to,
      spend_micros: b.totals.cost_micros,
      conversions: b.totals.conversions,
    };
  const base = { this_week: week(thisWeek), last_week: week(lastWeek) };
  if (!performance.has_google_ads && !performance.includes_samples) {
    return {
      ...base,
      verdict: 'unknown',
      headline: 'Connect Google Ads to see how your ads are doing.',
    };
  }
  if (!thisWeek) {
    return {
      ...base,
      verdict: 'unknown',
      headline: 'AdNest needs a full week of figures before it can say how your ads are doing.',
    };
  }
  const now = thisWeek.totals.conversions;
  const before = lastWeek?.totals.conversions ?? null;
  const said = `Last week your ads brought ${results(now)} for ${money(thisWeek.totals.cost_micros)}`;
  // No fair week to compare with (the one before is partly outside AdNest's copy).
  if (before === null || thisWeek.change_pct === null) {
    return { ...base, verdict: 'unknown', headline: `${said}.` };
  }
  if (before === 0) {
    return now > 0
      ? { ...base, verdict: 'better', headline: `${said}, up from none the week before.` }
      : { ...base, verdict: 'steady', headline: `${said}, the same as the week before.` };
  }
  const pct = Math.round(((now - before) / before) * 100);
  if (pct >= STEADY_PCT) {
    return { ...base, verdict: 'better', headline: `${said}, ${pct}% more than the week before.` };
  }
  if (pct <= -STEADY_PCT) {
    return {
      ...base,
      verdict: 'worse',
      headline: `${said}, ${-pct}% fewer than the week before.`,
    };
  }
  return { ...base, verdict: 'steady', headline: `${said}, about the same as the week before.` };
}

/** Campaigns whose results moved most, and campaigns that started or stopped spending. */
function changed(
  thisWeek: PerformanceBucket,
  lastWeek: PerformanceBucket,
  names: Map<string, string>,
  money: (micros: number) => string,
  line: (l: Partial<PulseLine> & Pick<PulseLine, 'tone' | 'title'>) => PulseLine,
): PulseLine[] {
  const before = new Map(lastWeek.campaigns.map((c) => [c.campaign_id, c]));
  const after = new Map(thisWeek.campaigns.map((c) => [c.campaign_id, c]));
  const moves: { size: number; line: PulseLine }[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const name = `"${names.get(id) ?? 'A campaign'}"`;
    const was = before.get(id);
    const is = after.get(id);
    const spentBefore = was?.cost_micros ?? 0;
    const spentNow = is?.cost_micros ?? 0;
    if (spentBefore === 0 && spentNow > 0) {
      moves.push({
        size: Number.MAX_SAFE_INTEGER,
        line: line({
          tone: 'neutral',
          title: `${name} started spending`,
          detail: `${money(spentNow)} last week, nothing the week before.`,
          campaign_id: id,
        }),
      });
      continue;
    }
    if (spentBefore > 0 && spentNow === 0) {
      moves.push({
        size: Number.MAX_SAFE_INTEGER,
        line: line({
          tone: 'warning',
          title: `${name} stopped spending`,
          detail: `${money(spentBefore)} the week before, nothing last week.`,
          campaign_id: id,
        }),
      });
      continue;
    }
    const delta = (is?.conversions ?? 0) - (was?.conversions ?? 0);
    if (delta === 0) continue;
    moves.push({
      size: Math.abs(delta),
      line: line({
        tone: delta > 0 ? 'good' : 'warning',
        title: `${name}: ${results(is?.conversions ?? 0)}, ${delta > 0 ? 'up' : 'down'} from ${
          was?.conversions ?? 0
        }`,
        detail: `${money(spentNow)} spent last week, ${money(spentBefore)} the week before.`,
        campaign_id: id,
      }),
    });
  }
  return moves
    .sort((a, b) => b.size - a.size)
    .slice(0, PULSE_LINES)
    .map((m) => m.line);
}
