import type { Logger } from 'pino';
import type { ApprovalRequest, Campaign } from '@adnest/shared';
import { checkProposal } from '../policy/changePolicy';
import type { Repositories } from '../repositories/types';
import { proposeFromRules } from '../rules/stockAndContribution';
import { createBusinessService } from './businessService';

/** After an owner rejects a rule's proposal, the rules leave that campaign alone this long. */
export const RULE_COOLDOWN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export type RuleProposalRepos = Pick<
  Repositories,
  | 'approvals'
  | 'campaigns'
  | 'productMappings'
  | 'productMetricsDaily'
  | 'connections'
  | 'orders'
  | 'productVariants'
  | 'metricsDaily'
  | 'syncRuns'
>;

/**
 * Runs AdNest's stock- and contribution-aware rules for one organization and queues what
 * they find as proposals (source 'rule') for an owner to approve or reject. Each passes the
 * shared change policy first, exactly like a person's or the AI's. Nothing is applied.
 * Returns how many proposals it queued.
 */
export async function proposeFromRulesFor(
  repos: RuleProposalRepos,
  organizationId: string,
  { now = Date.now }: { now?: () => number } = {},
): Promise<number> {
  const todayMs = now();
  const today = isoDate(todayMs);
  const business = createBusinessService(repos, { now });

  const [campaigns, links, productDays, summary, pending, decided] = await Promise.all([
    allCampaigns(repos, organizationId),
    repos.productMappings.listByOrganization(organizationId),
    repos.productMetricsDaily.listSince(organizationId, isoDate(todayMs - 29 * DAY_MS)),
    business.summaryFor(organizationId),
    repos.approvals.listByOrganization(organizationId, { state: 'pending', limit: 100, offset: 0 }),
    repos.approvals.listByOrganization(organizationId, {
      state: 'decided',
      limit: 100,
      offset: 0,
    }),
  ]);

  const cooldownFrom = new Date(todayMs - RULE_COOLDOWN_DAYS * DAY_MS).toISOString();
  const coolingDown = new Set(
    decided.data
      .filter(
        (request) =>
          request.source === 'rule' &&
          request.status === 'rejected' &&
          (request.decided_at ?? request.created_at) >= cooldownFrom,
      )
      .map((request) => request.campaign_id),
  );

  const waiting: ApprovalRequest[] = [...pending.data];
  let queued = 0;
  for (const proposal of proposeFromRules({
    campaigns,
    links,
    productDays,
    products: summary.advertised_products,
    today,
  })) {
    const { campaign } = proposal;
    if (coolingDown.has(campaign.id)) continue;
    const change = {
      kind: 'campaign.set_daily_budget' as const,
      daily_budget_micros: proposal.daily_budget_micros,
    };
    if (checkProposal(campaign, change, { pending: waiting, source: 'rule', now: todayMs })) {
      continue;
    }
    waiting.push(
      await repos.approvals.create({
        organization_id: organizationId,
        campaign_id: campaign.id,
        campaign_name: campaign.name,
        kind: change.kind,
        proposed: { daily_budget_micros: change.daily_budget_micros },
        previous: {
          daily_budget_micros: campaign.daily_budget_micros,
          status: campaign.status,
          currency: campaign.currency,
        },
        note: null,
        source: 'rule',
        reason: proposal.reason,
        evidence: proposal.evidence,
        requested_by: null,
      }),
    );
    queued += 1;
  }
  return queued;
}

/** The same, after a sync: a failure is logged and never fails the sync. */
export async function proposeFromRulesQuietly(
  repos: RuleProposalRepos,
  organizationId: string,
  logger: Pick<Logger, 'warn'>,
  now?: () => number,
): Promise<void> {
  try {
    await proposeFromRulesFor(repos, organizationId, { now });
  } catch (error) {
    logger.warn({ err: error, organizationId }, 'AdNest rules could not be checked');
  }
}

async function allCampaigns(repos: RuleProposalRepos, organizationId: string) {
  const found: Campaign[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await repos.campaigns.listByOrganization(organizationId, { limit: 100, offset });
    found.push(...page.data);
    if (page.data.length < 100 || offset + 100 >= page.total) return found;
  }
}
