import type { ApprovalRequest } from '@adnest/shared';
import { formatAmount } from './suggestionMetrics';

/**
 * What actually happened to a typed request, in words. Written by code from the requests
 * that were really queued: a model asked to change something tends to answer "done" even
 * when the change was refused or is only waiting for approval, so its own sentence is not
 * shown for those. Pure: no I/O.
 */

/** One queued request, as a line the owner can recognize on the Approvals page. */
export function describeRequest(request: ApprovalRequest): string {
  const { proposed, previous, campaign_name: campaign } = request;
  const money = (micros: number) => formatAmount(micros, previous.currency);

  if (proposed.keyword) {
    const keyword = `“${proposed.keyword.text}”`;
    const match = `${proposed.keyword.match_type} match`;
    if (request.kind === 'keyword.add') {
      return proposed.keyword.ad_group_name
        ? `Add keyword ${keyword} (${match}) to ad group ${proposed.keyword.ad_group_name}`
        : `Add keyword ${keyword} (${match})`;
    }
    if (request.kind === 'keyword.add_negative') {
      return `Add negative keyword ${keyword} (${match}) to ${campaign}`;
    }
    if (request.kind === 'keyword.set_bid' && proposed.cpc_bid_micros !== undefined) {
      return previous.cpc_bid_micros
        ? `Change the bid on keyword ${keyword} from ${money(previous.cpc_bid_micros)} to ${money(proposed.cpc_bid_micros)}`
        : `Set the bid on keyword ${keyword} to ${money(proposed.cpc_bid_micros)}`;
    }
    return `${proposed.status === 'paused' ? 'Pause' : 'Resume'} keyword ${keyword}`;
  }
  if (proposed.daily_budget_micros !== undefined) {
    return previous.daily_budget_micros === null
      ? `Set a daily budget of ${money(proposed.daily_budget_micros)} for ${campaign}`
      : `Change the daily budget of ${campaign} from ${money(previous.daily_budget_micros)} to ${money(proposed.daily_budget_micros)}`;
  }
  return `${proposed.status === 'paused' ? 'Pause' : 'Resume'} the campaign ${campaign}`;
}

/**
 * The reply to an owner who asked for changes. The refusals are not repeated here: they
 * are returned beside the answer and shown as their own list.
 */
export function outcomeText(created: ApprovalRequest[], refused: number): string {
  if (created.length === 0) {
    return refused === 1
      ? 'Nothing was changed, and nothing was added for your approval: the change you asked for was refused.'
      : 'Nothing was changed, and nothing was added for your approval: the changes you asked for were refused.';
  }
  const lines = created.map((request) => `- ${describeRequest(request)}`).join('\n');
  const also =
    refused === 0
      ? ''
      : refused === 1
        ? '\nOne other change was refused.'
        : `\n${refused} other changes were refused.`;
  return `Nothing has changed yet. Waiting for your approval:\n${lines}${also}`;
}
