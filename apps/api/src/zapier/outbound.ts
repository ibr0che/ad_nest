import {
  currencyCodeSchema,
  type AccountAudit,
  type ApprovalRequest,
  type ChangeAttempt,
  type OutboundEvent,
  type OutboundEventType,
} from '@adnest/shared';
import { describeRequest } from '../ai/outcome';

/**
 * What AdNest tells other tools about, worked out when asked from what AdNest already
 * recorded: decided approval requests with their apply attempts, waiting requests, and the
 * account audit. Nothing is written and the approval flow is not touched. Pure.
 */

/** The most events one answer carries (Zapier reads the newest and acts on unseen ids). */
export const OUTBOUND_LIMIT = 50;

/** Which approved change each "it was applied" trigger reports. */
export const APPLIED_KINDS = {
  campaign_created: 'campaign.create',
  campaign_status_changed: 'campaign.set_status',
  campaign_budget_changed: 'campaign.set_daily_budget',
} as const satisfies Partial<Record<OutboundEventType, ApprovalRequest['kind']>>;

const currencyOrNull = (value: string | null | undefined) =>
  currencyCodeSchema.safeParse(value).success ? (value as string) : null;

const newestFirst = (events: OutboundEvent[]) =>
  [...events]
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || a.id.localeCompare(b.id))
    .slice(0, OUTBOUND_LIMIT);

export type RequestAttempt = ChangeAttempt & { approval_request_id: string };

/**
 * Approved changes of one kind that were really applied: an attempt for the request
 * succeeded (Google was changed, or already had the value). An approved request whose
 * attempts all failed is not reported. The id is the request's, so each fires once.
 */
export function appliedEvents(
  type: keyof typeof APPLIED_KINDS,
  requests: ApprovalRequest[],
  attempts: RequestAttempt[],
  webOrigin: string,
): OutboundEvent[] {
  const events: OutboundEvent[] = [];
  for (const request of requests) {
    if (request.status !== 'approved' || request.kind !== APPLIED_KINDS[type]) continue;
    const applied = attempts.find(
      (attempt) => attempt.approval_request_id === request.id && attempt.status === 'succeeded',
    );
    if (!applied) continue;
    const created = request.proposed.campaign;
    const budget = type === 'campaign_budget_changed';
    events.push({
      id: request.id,
      type,
      occurred_at: applied.finished_at ?? request.decided_at ?? request.created_at,
      summary: `Applied in Google Ads: ${describeRequest(request)}.`,
      campaign_id: request.campaign_id,
      campaign_name: request.campaign_name,
      previous_daily_budget_micros: budget ? request.previous.daily_budget_micros : null,
      daily_budget_micros: budget
        ? (request.proposed.daily_budget_micros ?? null)
        : (created?.daily_budget_micros ?? null),
      currency:
        budget || created ? currencyOrNull(created?.currency ?? request.previous.currency) : null,
      status:
        type === 'campaign_status_changed'
          ? (request.proposed.status ?? null)
          : created
            ? 'paused'
            : null,
      source: null,
      url: `${webOrigin}/app/approvals`,
    });
  }
  return newestFirst(events);
}

/** Changes the AI or AdNest's rules proposed that still wait for an owner. */
export function recommendationEvents(
  waiting: ApprovalRequest[],
  webOrigin: string,
): OutboundEvent[] {
  return newestFirst(
    waiting
      .filter(
        (request) =>
          request.status === 'pending' && (request.source === 'ai' || request.source === 'rule'),
      )
      .map((request) => ({
        id: request.id,
        type: 'recommendation_created' as const,
        occurred_at: request.created_at,
        summary: `Waiting for approval: ${describeRequest(request)}.`,
        campaign_id: request.campaign_id,
        campaign_name: request.campaign_name,
        previous_daily_budget_micros:
          request.kind === 'campaign.set_daily_budget'
            ? request.previous.daily_budget_micros
            : null,
        daily_budget_micros: request.proposed.daily_budget_micros ?? null,
        currency:
          request.proposed.daily_budget_micros === undefined
            ? null
            : currencyOrNull(request.previous.currency),
        status: request.kind === 'campaign.set_status' ? (request.proposed.status ?? null) : null,
        source: request.source,
        url: `${webOrigin}/app/approvals`,
      })),
  );
}

/**
 * The audit's high and medium findings. A finding has no moment of its own, so its id is
 * the kind, the campaign and today's UTC date: the same finding fires at most once a day,
 * and again tomorrow only if it is still there.
 */
export function alertEvents(
  audit: AccountAudit,
  campaignNames: Map<string, string>,
  nowMs: number,
  webOrigin: string,
): OutboundEvent[] {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const events: OutboundEvent[] = [];
  for (const finding of audit.findings) {
    if (finding.severity !== 'high' && finding.severity !== 'medium') continue;
    const id = `${finding.kind}:${finding.campaign_id ?? 'account'}:${day}`;
    if (seen.has(id)) continue;
    seen.add(id);
    events.push({
      id,
      type: 'performance_alert',
      occurred_at: `${day}T00:00:00.000Z`,
      summary: finding.title,
      campaign_id: finding.campaign_id,
      campaign_name: finding.campaign_id ? (campaignNames.get(finding.campaign_id) ?? null) : null,
      previous_daily_budget_micros: null,
      daily_budget_micros: null,
      currency: null,
      status: null,
      source: finding.severity,
      url: `${webOrigin}/app`,
    });
  }
  // The audit lists the most important first; the day is the same for all, so keep its order.
  return events.slice(0, OUTBOUND_LIMIT);
}
