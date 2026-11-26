import {
  MAX_APPROVAL_EVIDENCE_ITEMS,
  MAX_APPROVAL_REASON_LENGTH,
  amountMicrosSchema,
  type ApprovalEvidenceItem,
  type ApprovalRequest,
  type BudgetSettings,
  type Campaign,
} from '@adnest/shared';
import { buildEvidence } from './suggestionMetrics';
import type { ModelProposal } from './suggestionPrompt';

/**
 * The rules every AI suggestion must pass before it reaches the approval queue.
 * Pure: no I/O, no model. The prompt tells the model these rules, but this is where
 * they are enforced, so nothing the model writes can get around them.
 */
export const SUGGESTION_LIMITS = {
  /** Suggestions accepted from one run. */
  maxProposals: 10,
  /** How far a new daily budget may be from the current one, in percent. */
  maxBudgetChangePct: 20,
  maxEvidenceItems: MAX_APPROVAL_EVIDENCE_ITEMS,
  /** Average days in a month times ten, to compare daily budgets with a monthly one in integers. */
  daysPerMonthTimesTen: 304,
} as const;

export type AcceptedProposal = {
  campaign: Campaign;
  kind: ApprovalRequest['kind'];
  proposed: ApprovalRequest['proposed'];
  reason: string;
  evidence: ApprovalEvidenceItem[];
};

export type SkippedProposal = { campaign_name: string | null; why: string };

export type PolicyContext = {
  /** The organization's own campaigns. A proposal for any other id is refused. */
  campaigns: Campaign[];
  budget: BudgetSettings | null;
  /** Every request still waiting for a decision. */
  pending: ApprovalRequest[];
};

/** 25.5 → 25,500,000. Null unless it is a positive amount in whole cents within range. */
function toMicros(amount: number | null): number | null {
  if (amount === null || !Number.isFinite(amount)) return null;
  const micros = Math.round(amount * 100) * 10_000;
  return amountMicrosSchema.safeParse(micros).success ? micros : null;
}

/**
 * What the organization's enabled campaigns would spend per day if every waiting request
 * were approved, counting only requests that raise spending. Campaigns in another
 * currency than the budget settings are left out; increases to those are refused outright.
 */
function committedDailyMicros(context: PolicyContext, currency: string): number {
  let total = 0;
  for (const campaign of context.campaigns) {
    if (campaign.currency !== currency || campaign.status === 'removed') continue;
    const waiting = context.pending.filter((request) => request.campaign_id === campaign.id);
    const willRun =
      campaign.status === 'enabled' ||
      waiting.some((request) => request.proposed.status === 'enabled');
    if (!willRun) continue;
    const budgets = waiting
      .map((request) => request.proposed.daily_budget_micros)
      .filter((value): value is number => value !== undefined);
    total += Math.max(campaign.daily_budget_micros ?? 0, ...budgets);
  }
  return total;
}

export function reviewProposals(
  proposals: ModelProposal[],
  context: PolicyContext,
  limits: typeof SUGGESTION_LIMITS = SUGGESTION_LIMITS,
): { accepted: AcceptedProposal[]; skipped: SkippedProposal[] } {
  const accepted: AcceptedProposal[] = [];
  const skipped: SkippedProposal[] = [];
  const byId = new Map(context.campaigns.map((campaign) => [campaign.id, campaign]));
  const taken = new Set(context.pending.map((request) => request.campaign_id));
  const { budget } = context;
  const hasSpendLimit =
    budget !== null && (budget.daily_cap_micros !== null || budget.monthly_budget_micros !== null);
  let committed = budget ? committedDailyMicros(context, budget.currency) : 0;

  /** Whether adding `extra` per day stays inside the organization's limits; if not, why. */
  function overLimit(campaign: Campaign, extra: number): string | null {
    if (!budget || !hasSpendLimit || extra <= 0) return null;
    if (campaign.currency !== budget.currency) {
      return 'its currency differs from the budget settings, so the spending limits cannot be checked';
    }
    const next = committed + extra;
    if (budget.daily_cap_micros !== null && next > budget.daily_cap_micros) {
      return 'it would take total daily budgets past the daily cap';
    }
    if (
      budget.monthly_budget_micros !== null &&
      BigInt(next) * BigInt(limits.daysPerMonthTimesTen) >
        BigInt(budget.monthly_budget_micros) * 10n
    ) {
      return 'it would take projected monthly spend past the monthly budget';
    }
    return null;
  }

  for (const proposal of proposals) {
    const campaign = byId.get(proposal.campaign_id);
    const skip = (why: string) => skipped.push({ campaign_name: campaign?.name ?? null, why });

    if (!campaign || campaign.status === 'removed') {
      skip('it names a campaign this organization does not have');
      continue;
    }
    if (accepted.length >= limits.maxProposals) {
      skip(`only ${limits.maxProposals} suggestions are taken at a time`);
      continue;
    }
    if (taken.has(campaign.id)) {
      skip('this campaign already has a change waiting for a decision');
      continue;
    }
    const reason = proposal.reason.trim();
    if (reason.length === 0 || reason.length > MAX_APPROVAL_REASON_LENGTH) {
      skip('the explanation was missing or too long');
      continue;
    }

    let kind: ApprovalRequest['kind'];
    let proposed: ApprovalRequest['proposed'];
    let extra = 0;

    if (proposal.action === 'set_daily_budget') {
      const current = campaign.daily_budget_micros;
      const next = toMicros(proposal.daily_budget);
      if (current === null) {
        skip('the campaign has no daily budget to adjust');
        continue;
      }
      if (next === null) {
        skip('the new daily budget was not a valid amount');
        continue;
      }
      if (next === current) {
        skip('the campaign already has that daily budget');
        continue;
      }
      if (Math.abs(next - current) * 100 > current * limits.maxBudgetChangePct) {
        skip(`the change is larger than ${limits.maxBudgetChangePct}% of the current daily budget`);
        continue;
      }
      // A paused campaign spends nothing, so a bigger budget on it commits nothing yet.
      extra = campaign.status === 'enabled' ? next - current : 0;
      kind = 'campaign.set_daily_budget';
      proposed = { daily_budget_micros: next };
    } else if (proposal.action === 'pause') {
      if (campaign.status !== 'enabled') {
        skip('the campaign is not running, so it cannot be paused');
        continue;
      }
      kind = 'campaign.set_status';
      proposed = { status: 'paused' };
    } else {
      if (campaign.status !== 'paused') {
        skip('the campaign is not paused, so it cannot be resumed');
        continue;
      }
      extra = campaign.daily_budget_micros ?? 0;
      kind = 'campaign.set_status';
      proposed = { status: 'enabled' };
    }

    const limitProblem = overLimit(campaign, extra);
    if (limitProblem) {
      skip(limitProblem);
      continue;
    }

    committed += Math.max(extra, 0);
    taken.add(campaign.id);
    // The numbers shown with the suggestion come from the stored figures, not from the model.
    accepted.push({
      campaign,
      kind,
      proposed,
      reason,
      evidence: buildEvidence(campaign, proposed).slice(0, limits.maxEvidenceItems),
    });
  }

  return { accepted, skipped };
}
