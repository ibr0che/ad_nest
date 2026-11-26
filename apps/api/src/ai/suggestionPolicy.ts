import {
  MAX_APPROVAL_EVIDENCE_ITEMS,
  MAX_APPROVAL_REASON_LENGTH,
  amountMicrosSchema,
  type ApprovalEvidenceItem,
  type ApprovalKeyword,
  type ApprovalRequest,
  type BudgetSettings,
  type Campaign,
} from '@adnest/shared';
import {
  keywordTextProblem,
  negativeBlocks,
  normalizeKeywordText,
  type AdKeyword,
  type KeywordContext,
} from './keywords';
import { buildEvidence, buildKeywordEvidence } from './suggestionMetrics';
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
  /** How far a new keyword bid may be from the current one, in percent. */
  maxBidChangePct: 20,
  /** New keywords, and new negative keywords, accepted from one run. */
  maxNewKeywords: 5,
  maxNewNegatives: 5,
  maxEvidenceItems: MAX_APPROVAL_EVIDENCE_ITEMS,
  /** Average days in a month times ten, to compare daily budgets with a monthly one in integers. */
  daysPerMonthTimesTen: 304,
} as const;

export type AcceptedProposal = {
  campaign: Campaign;
  kind: ApprovalRequest['kind'];
  proposed: ApprovalRequest['proposed'];
  /** The keyword's own values before the change, for a keyword proposal. */
  previousKeyword?: { keyword_status?: 'enabled' | 'paused'; cpc_bid_micros?: number | null };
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
  /** The account's keywords as Google reports them now; null when they could not be read. */
  keywords?: KeywordContext | null;
};

const isCampaignKind = (kind: ApprovalRequest['kind']) => kind.startsWith('campaign.');

/** 25.5 → 25,500,000. Null unless it is a positive amount in whole cents within range. */
function toMicros(amount: number | null): number | null {
  if (amount === null || !Number.isFinite(amount)) return null;
  const micros = Math.round(amount * 100) * 10_000;
  return amountMicrosSchema.safeParse(micros).success ? micros : null;
}

/** One name per thing a keyword proposal touches, so the same change is never queued twice. */
function keywordTarget(
  kind: ApprovalRequest['kind'],
  campaignId: string | null,
  keyword: ApprovalKeyword,
): string {
  if (kind === 'keyword.add_negative') {
    return `negative:${campaignId}:${normalizeKeywordText(keyword.text)}:${keyword.match_type}`;
  }
  if (kind === 'keyword.add') {
    return `add:${keyword.ad_group_id}:${normalizeKeywordText(keyword.text)}:${keyword.match_type}`;
  }
  // A status change and a bid change to the same keyword are different changes.
  return `${kind}:${keyword.ad_group_id}~${keyword.criterion_id}`;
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
    const waiting = context.pending.filter(
      (request) => request.campaign_id === campaign.id && isCampaignKind(request.kind),
    );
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
  /** Google's campaign id → the organization's own campaign. Sample campaigns are not in it. */
  const byExternalId = new Map(
    context.campaigns
      .filter((campaign) => campaign.source === 'google_ads' && campaign.status !== 'removed')
      .map((campaign) => [campaign.external_id, campaign]),
  );
  // Campaign changes: one per campaign. Keyword changes: one per keyword and kind.
  const takenCampaigns = new Set(
    context.pending
      .filter((request) => isCampaignKind(request.kind))
      .map((request) => request.campaign_id),
  );
  const takenKeywords = new Set(
    context.pending.flatMap((request) =>
      request.proposed.keyword
        ? [keywordTarget(request.kind, request.campaign_id, request.proposed.keyword)]
        : [],
    ),
  );
  const keywordsById = new Map((context.keywords?.keywords ?? []).map((k) => [k.id, k]));
  const { budget } = context;
  const hasSpendLimit =
    budget !== null && (budget.daily_cap_micros !== null || budget.monthly_budget_micros !== null);
  let committed = budget ? committedDailyMicros(context, budget.currency) : 0;
  let newKeywords = 0;
  let newNegatives = 0;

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

  /**
   * A keyword proposal, checked against the account as Google reports it now. Returns what
   * to queue, or the reason it is refused. The campaign is always worked out from the
   * keyword or ad group itself, never taken from the model's word.
   */
  function reviewKeywordProposal(
    proposal: ModelProposal,
  ):
    | { campaign: Campaign | null; why: string }
    | (Omit<AcceptedProposal, 'reason' | 'evidence'> & { keyword: AdKeyword | null }) {
    const data = context.keywords;
    const named = byId.get(proposal.campaign_id) ?? null;
    if (!data) {
      return { campaign: named, why: 'the keywords could not be read from Google Ads' };
    }

    if (
      proposal.action === 'pause_keyword' ||
      proposal.action === 'resume_keyword' ||
      proposal.action === 'set_keyword_bid'
    ) {
      const keyword = proposal.keyword_id ? keywordsById.get(proposal.keyword_id) : undefined;
      const newBid = proposal.cpc_bid ?? null;
      const campaign = keyword ? (byExternalId.get(keyword.campaign_external_id) ?? null) : null;
      if (!keyword || !campaign) {
        return { campaign: named, why: 'it names a keyword this organization does not have' };
      }
      const target: ApprovalKeyword = {
        ad_group_id: keyword.ad_group_id,
        ad_group_name: keyword.ad_group_name,
        criterion_id: keyword.criterion_id,
        text: keyword.text,
        match_type: keyword.match_type,
      };

      if (proposal.action === 'set_keyword_bid') {
        if (!keyword.manual_bidding) {
          return {
            campaign,
            why: 'the campaign uses automatic bidding, so a keyword bid would have no effect',
          };
        }
        const current = keyword.cpc_bid_micros;
        const next = toMicros(newBid);
        if (current === null || current <= 0) {
          return { campaign, why: 'the keyword has no bid to adjust' };
        }
        if (next === null) return { campaign, why: 'the new bid was not a valid amount' };
        if (next === current) return { campaign, why: 'the keyword already has that bid' };
        if (Math.abs(next - current) * 100 > current * limits.maxBidChangePct) {
          return {
            campaign,
            why: `the change is larger than ${limits.maxBidChangePct}% of the current bid`,
          };
        }
        return {
          campaign,
          keyword,
          kind: 'keyword.set_bid',
          proposed: { cpc_bid_micros: next, keyword: target },
          previousKeyword: { keyword_status: keyword.status, cpc_bid_micros: current },
        };
      }

      const pausing = proposal.action === 'pause_keyword';
      if (pausing && keyword.status !== 'enabled') {
        return { campaign, why: 'the keyword is not running, so it cannot be paused' };
      }
      if (!pausing && keyword.status !== 'paused') {
        return { campaign, why: 'the keyword is not paused, so it cannot be resumed' };
      }
      return {
        campaign,
        keyword,
        kind: 'keyword.set_status',
        proposed: { status: pausing ? 'paused' : 'enabled', keyword: target },
        previousKeyword: { keyword_status: keyword.status, cpc_bid_micros: keyword.cpc_bid_micros },
      };
    }

    // Adding a keyword, or a negative keyword.
    const text = normalizeKeywordText(proposal.keyword_text ?? '');
    // Broad match can show for loosely related searches and spend quickly: not offered.
    const matchType: 'exact' | 'phrase' | null =
      proposal.match_type === 'exact'
        ? 'exact'
        : proposal.match_type === 'phrase'
          ? 'phrase'
          : null;
    const adding = proposal.action === 'add_keyword';
    const adGroup = adding
      ? data.adGroups.find((group) => group.id === proposal.ad_group_id)
      : undefined;
    const campaign = adding
      ? adGroup
        ? (byExternalId.get(adGroup.campaign_external_id) ?? null)
        : null
      : named && named.source === 'google_ads' && named.status !== 'removed'
        ? named
        : null;

    if (adding && (!adGroup || !campaign)) {
      return { campaign: named, why: 'it names an ad group this organization does not have' };
    }
    if (!campaign) {
      return {
        campaign: named,
        why: 'it names a campaign that is not synced from Google Ads',
      };
    }
    const textProblem = keywordTextProblem(text);
    if (textProblem) return { campaign, why: textProblem };
    if (matchType === null) {
      return { campaign, why: 'only exact and phrase match keywords can be added' };
    }

    if (adding && adGroup) {
      if (newKeywords >= limits.maxNewKeywords) {
        return { campaign, why: `only ${limits.maxNewKeywords} new keywords are taken at a time` };
      }
      const exists = data.keywords.some(
        (keyword) =>
          keyword.ad_group_id === adGroup.id &&
          keyword.match_type === matchType &&
          normalizeKeywordText(keyword.text) === text,
      );
      if (exists) return { campaign, why: 'the ad group already has that keyword' };
      const blockedBy = data.negatives.find(
        (negative) =>
          negative.campaign_external_id === campaign.external_id && negativeBlocks(negative, text),
      );
      if (blockedBy) {
        return {
          campaign,
          why: `the campaign's negative keyword "${blockedBy.text}" would block it`,
        };
      }
      return {
        campaign,
        keyword: null,
        kind: 'keyword.add',
        proposed: {
          keyword: {
            ad_group_id: adGroup.id,
            ad_group_name: adGroup.name,
            criterion_id: null,
            text,
            match_type: matchType,
          },
        },
      };
    }

    if (newNegatives >= limits.maxNewNegatives) {
      return {
        campaign,
        why: `only ${limits.maxNewNegatives} new negative keywords are taken at a time`,
      };
    }
    const negative = { text, match_type: matchType };
    const duplicate = data.negatives.some(
      (existing) =>
        existing.campaign_external_id === campaign.external_id &&
        existing.match_type === matchType &&
        normalizeKeywordText(existing.text) === text,
    );
    if (duplicate) return { campaign, why: 'the campaign already has that negative keyword' };
    const own = data.keywords.find(
      (keyword) =>
        keyword.campaign_external_id === campaign.external_id &&
        negativeBlocks(negative, keyword.text),
    );
    if (own) return { campaign, why: `it would block your own keyword "${own.text}"` };
    return {
      campaign,
      keyword: null,
      kind: 'keyword.add_negative',
      proposed: {
        keyword: {
          ad_group_id: null,
          ad_group_name: null,
          criterion_id: null,
          text,
          match_type: matchType,
        },
      },
    };
  }

  for (const proposal of proposals) {
    const isKeywordAction =
      proposal.action !== 'set_daily_budget' &&
      proposal.action !== 'pause' &&
      proposal.action !== 'resume';
    const reason = proposal.reason.trim();

    if (isKeywordAction) {
      const outcome = reviewKeywordProposal(proposal);
      const skip = (why: string) =>
        skipped.push({ campaign_name: outcome.campaign?.name ?? null, why });
      if ('why' in outcome) {
        skip(outcome.why);
        continue;
      }
      if (accepted.length >= limits.maxProposals) {
        skip(`only ${limits.maxProposals} suggestions are taken at a time`);
        continue;
      }
      if (reason.length === 0 || reason.length > MAX_APPROVAL_REASON_LENGTH) {
        skip('the explanation was missing or too long');
        continue;
      }
      const { campaign, keyword, kind, proposed, previousKeyword } = outcome;
      const target = keywordTarget(kind, campaign.id, proposed.keyword!);
      if (takenKeywords.has(target)) {
        skip('this keyword change is already waiting for a decision');
        continue;
      }
      takenKeywords.add(target);
      if (kind === 'keyword.add') newKeywords += 1;
      if (kind === 'keyword.add_negative') newNegatives += 1;
      accepted.push({
        campaign,
        kind,
        proposed,
        previousKeyword,
        reason,
        // Figures from Google's own report, never from the model.
        evidence: buildKeywordEvidence({
          kind,
          proposed,
          keyword,
          currency: campaign.currency,
          searchTerms: context.keywords?.searchTerms ?? [],
          campaignExternalId: campaign.external_id,
        }).slice(0, limits.maxEvidenceItems),
      });
      continue;
    }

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
    if (takenCampaigns.has(campaign.id)) {
      skip('this campaign already has a change waiting for a decision');
      continue;
    }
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
    takenCampaigns.add(campaign.id);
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
