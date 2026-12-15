import {
  MAX_APPROVAL_EVIDENCE_ITEMS,
  MAX_APPROVAL_REASON_LENGTH,
  amountMicrosSchema,
  type ApprovalEvidenceItem,
  type ApprovalKeyword,
  type ApprovalRequest,
  type Campaign,
} from '@adnest/shared';
import {
  keywordTextProblem,
  negativeBlocks,
  normalizeKeywordText,
  type AdKeyword,
  type KeywordContext,
} from './keywords';
import { CHANGE_LIMITS, checkProposal, type CampaignChange } from '../policy/changePolicy';
import {
  buildAdEvidence,
  buildAdGroupEvidence,
  buildEvidence,
  buildKeywordEvidence,
} from './suggestionMetrics';
import { wasteEvidence, type WasteVerdict } from '../rules/wastefulCampaigns';
import type { ModelProposal } from './suggestionPrompt';

/**
 * The rules every AI suggestion must pass before it reaches the approval queue.
 * Pure: no I/O, no model. The prompt tells the model these rules, but this is where
 * they are enforced, so nothing the model writes can get around them. Campaign changes go
 * through the one policy every proposal passes (`policy/changePolicy.ts`); what is here on
 * top is the AI's own: keyword rules and how many suggestions one run may make.
 */
export const SUGGESTION_LIMITS = {
  /** Suggestions accepted from one run. */
  maxProposals: 10,
  /** From the one policy every change passes (policy/changePolicy.ts). */
  maxBudgetChangePct: CHANGE_LIMITS.maxBudgetChangePct,
  maxBidChangePct: CHANGE_LIMITS.maxBidChangePct,
  /** New keywords, and new negative keywords, accepted from one run. */
  maxNewKeywords: 5,
  maxNewNegatives: 5,
  maxEvidenceItems: MAX_APPROVAL_EVIDENCE_ITEMS,
} as const;

export type AcceptedProposal = {
  campaign: Campaign;
  kind: ApprovalRequest['kind'];
  proposed: ApprovalRequest['proposed'];
  /** The keyword's or ad's own values before the change, for a keyword or ad proposal. */
  previousKeyword?: {
    keyword_status?: 'enabled' | 'paused';
    cpc_bid_micros?: number | null;
    ad_status?: 'enabled' | 'paused';
    ad_group_status?: 'enabled' | 'paused';
  };
  reason: string;
  evidence: ApprovalEvidenceItem[];
};

export type SkippedProposal = { campaign_name: string | null; why: string };

export type PolicyContext = {
  /** The organization's own campaigns. A proposal for any other id is refused. */
  campaigns: Campaign[];
  /** Every request still waiting for a decision. */
  pending: ApprovalRequest[];
  /** The account's keywords as Google reports them now; null when they could not be read. */
  keywords?: KeywordContext | null;
  /** The time the AI's figures are judged against (milliseconds). */
  now?: number;
  /**
   * Each campaign's clicks over the last 14 complete days (AdNest id → clicks), from the
   * stored daily figures. A campaign missing from it had none.
   */
  recentClicks?: ReadonlyMap<string, number>;
  /**
   * Campaigns AdNest created that may not be switched on yet, with why (AdNest id → reason;
   * services/launchReadiness.ts). Resuming one is skipped with that reason.
   */
  launchBlocked?: ReadonlyMap<string, string>;
  /**
   * Whether each campaign may be picked for deletion (AdNest id → why not, and the rule's
   * verdict; services/campaignRemoval.ts). A campaign missing from it may not.
   */
  removal?: ReadonlyMap<string, { problem: string | null; verdict: WasteVerdict }>;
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
  const ads = context.keywords?.ads ?? [];
  const adsById = new Map(ads.map((ad) => [ad.id, ad]));
  const groupStates = context.keywords?.adGroupStates ?? [];
  const takenGroups = new Set(
    context.pending.flatMap((request) =>
      request.proposed.ad_group ? [request.proposed.ad_group.ad_group_id] : [],
    ),
  );
  const takenAds = new Set(
    context.pending.flatMap((request) =>
      request.proposed.existing_ad
        ? [`${request.proposed.existing_ad.ad_group_id}~${request.proposed.existing_ad.ad_id}`]
        : [],
    ),
  );
  let newKeywords = 0;
  let newNegatives = 0;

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
    const reason = proposal.reason.trim();

    if (proposal.action === 'rewrite_ad') {
      // Written by the ad writer, not here (services/aiSuggestionService.ts).
      skipped.push({ campaign_name: null, why: 'ads are rewritten by the ad writer' });
      continue;
    }

    if (proposal.action === 'pause_ad_group' || proposal.action === 'resume_ad_group') {
      // The campaign comes from the ad group itself, never from the model's word.
      const group = groupStates.find((item) => item.id === proposal.ad_group_id);
      const campaign = group ? byExternalId.get(group.campaign_external_id) : undefined;
      const skip = (why: string) =>
        skipped.push({
          campaign_name: campaign?.name ?? byId.get(proposal.campaign_id)?.name ?? null,
          why,
        });
      const pausing = proposal.action === 'pause_ad_group';
      if (!group || !campaign) {
        skip(
          groupStates.length === 0
            ? 'the ad groups could not be read from Google Ads'
            : 'it names an ad group this organization does not have',
        );
      } else if (pausing && group.status !== 'enabled') {
        skip('the ad group is not running, so it cannot be paused');
      } else if (!pausing && group.status !== 'paused') {
        skip('the ad group is not paused, so it cannot be resumed');
      } else if (
        pausing &&
        !groupStates.some(
          (other) =>
            other.id !== group.id &&
            other.campaign_external_id === group.campaign_external_id &&
            other.status === 'enabled',
        )
      ) {
        skip(
          'it is the only running ad group in its campaign: pausing the campaign says that more plainly',
        );
      } else if (accepted.length >= limits.maxProposals) {
        skip(`only ${limits.maxProposals} suggestions are taken at a time`);
      } else if (reason.length === 0 || reason.length > MAX_APPROVAL_REASON_LENGTH) {
        skip('the explanation was missing or too long');
      } else if (takenGroups.has(group.id)) {
        skip('this ad group change is already waiting for a decision');
      } else {
        takenGroups.add(group.id);
        accepted.push({
          campaign,
          kind: 'ad_group.set_status',
          proposed: {
            status: pausing ? 'paused' : 'enabled',
            ad_group: { ad_group_id: group.id, ad_group_name: group.name },
          },
          previousKeyword: { ad_group_status: group.status },
          reason,
          // Figures from Google's own report, never from the model.
          evidence: buildAdGroupEvidence(group, campaign.currency).slice(
            0,
            limits.maxEvidenceItems,
          ),
        });
      }
      continue;
    }

    if (proposal.action === 'pause_ad' || proposal.action === 'resume_ad') {
      // The campaign comes from the ad itself, never from the model's word.
      const ad = proposal.ad_id ? adsById.get(proposal.ad_id) : undefined;
      const campaign = ad ? byExternalId.get(ad.campaign_external_id) : undefined;
      const skip = (why: string) =>
        skipped.push({
          campaign_name: campaign?.name ?? byId.get(proposal.campaign_id)?.name ?? null,
          why,
        });
      const pausing = proposal.action === 'pause_ad';
      if (!ad || !campaign) {
        skip(
          ads.length === 0
            ? 'the ads could not be read from Google Ads'
            : 'it names an ad this organization does not have',
        );
      } else if (pausing && ad.status !== 'enabled') {
        skip('the ad is not running, so it cannot be paused');
      } else if (!pausing && ad.status !== 'paused') {
        skip('the ad is not paused, so it cannot be resumed');
      } else if (
        pausing &&
        !ads.some(
          (o) => o.id !== ad.id && o.ad_group_id === ad.ad_group_id && o.status === 'enabled',
        )
      ) {
        skip(
          'it is the only running ad in its ad group, so pausing it would stop the ad group showing',
        );
      } else if (accepted.length >= limits.maxProposals) {
        skip(`only ${limits.maxProposals} suggestions are taken at a time`);
      } else if (reason.length === 0 || reason.length > MAX_APPROVAL_REASON_LENGTH) {
        skip('the explanation was missing or too long');
      } else if (takenAds.has(ad.id)) {
        skip('this ad change is already waiting for a decision');
      } else {
        takenAds.add(ad.id);
        accepted.push({
          campaign,
          kind: 'ad.set_status',
          proposed: {
            status: pausing ? 'paused' : 'enabled',
            existing_ad: {
              ad_group_id: ad.ad_group_id,
              ad_group_name: ad.ad_group_name,
              ad_id: ad.ad_id,
              headline: ad.headlines[0] ?? null,
            },
          },
          previousKeyword: { ad_status: ad.status },
          reason: reason,
          // Figures from Google's own report, never from the model.
          evidence: buildAdEvidence(ad, campaign.currency).slice(0, limits.maxEvidenceItems),
        });
      }
      continue;
    }

    const isKeywordAction =
      proposal.action !== 'set_daily_budget' &&
      proposal.action !== 'pause' &&
      proposal.action !== 'resume' &&
      proposal.action !== 'remove';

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

    let change: CampaignChange;
    if (proposal.action === 'set_daily_budget') {
      const next = toMicros(proposal.daily_budget);
      if (next === null) {
        skip('the new daily budget was not a valid amount');
        continue;
      }
      change = { kind: 'campaign.set_daily_budget', daily_budget_micros: next };
    } else if (proposal.action === 'remove') {
      change = { kind: 'campaign.remove' };
    } else if (proposal.action === 'pause') {
      if (campaign.status !== 'enabled') {
        skip('the campaign is not running, so it cannot be paused');
        continue;
      }
      change = { kind: 'campaign.set_status', status: 'paused' };
    } else {
      if (campaign.status !== 'paused') {
        skip(
          'AdNest shows the campaign as running, not paused, so there is nothing to resume. If it was paused in Google Ads itself, sync Google Ads first',
        );
        continue;
      }
      const launch = context.launchBlocked?.get(campaign.id);
      if (launch) {
        skip(launch);
        continue;
      }
      change = { kind: 'campaign.set_status', status: 'enabled' };
    }
    // The same policy a person's proposal passes (waiting changes, ±20%, fresh figures).
    const problem = checkProposal(campaign, change, {
      pending: context.pending,
      source: 'ai',
      now: context.now,
      recentClicks: context.recentClicks?.get(campaign.id) ?? 0,
      removal: context.removal?.get(campaign.id),
    });
    if (problem) {
      skip(problem);
      continue;
    }
    const kind: ApprovalRequest['kind'] = change.kind;
    const proposed: ApprovalRequest['proposed'] =
      change.kind === 'campaign.set_daily_budget'
        ? { daily_budget_micros: change.daily_budget_micros }
        : change.kind === 'campaign.remove'
          ? { remove: true }
          : { status: change.status };
    const verdict = context.removal?.get(campaign.id)?.verdict;

    takenCampaigns.add(campaign.id);
    // The numbers shown with the suggestion come from the stored figures, not from the model.
    accepted.push({
      campaign,
      kind,
      proposed,
      reason,
      // For a deletion: the figures the rule judged, never the model's.
      evidence: (change.kind === 'campaign.remove' && verdict?.wasteful
        ? wasteEvidence(campaign, verdict.figures)
        : buildEvidence(campaign, proposed)
      ).slice(0, limits.maxEvidenceItems),
    });
  }

  return { accepted, skipped };
}
