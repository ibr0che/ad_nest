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

  if (proposed.campaign) {
    return `Create the campaign ${campaign} in Google Ads, paused, with ${proposed.campaign.ad_groups.length} ad groups and a daily budget of ${money(proposed.campaign.daily_budget_micros)}`;
  }
  if (proposed.ad) {
    return `Create a new ad, paused, in ${campaign}: "${proposed.ad.headlines[0] ?? ''}"`;
  }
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
  if (request.kind === 'campaign.remove') {
    return `Delete the campaign ${campaign} from Google Ads (permanent)`;
  }
  if (proposed.daily_budget_micros !== undefined) {
    return previous.daily_budget_micros === null
      ? `Set a daily budget of ${money(proposed.daily_budget_micros)} for ${campaign}`
      : `Change the daily budget of ${campaign} from ${money(previous.daily_budget_micros)} to ${money(proposed.daily_budget_micros)}`;
  }
  return `${proposed.status === 'paused' ? 'Pause' : 'Resume'} the campaign ${campaign}`;
}

/** A waiting request with the number the owner sees beside it. */
export type NumberedRequest = { number: number; request: ApprovalRequest };

/**
 * What happened to the waiting requests the owner asked to have rejected. Empty when the
 * message rejected nothing and tried to reject nothing.
 */
export function rejectionText(rejected: NumberedRequest[], notRejected: string[]): string {
  const parts: string[] = [];
  if (rejected.length > 0) {
    const lines = rejected.map(({ number, request }) => `- ${number}. ${describeRequest(request)}`);
    parts.push(['Rejected, as you asked:', ...lines].join('\n'));
  }
  if (notRejected.length > 0) {
    parts.push(['Not rejected:', ...notRejected.map((line) => `- ${line}`)].join('\n'));
  }
  return parts.join('\n');
}

/** Words an owner uses to turn a waiting change down. English only, like the rest of the app. */
const REJECT_WORDS = new RegExp(
  '\\b(' +
    [
      'reject\\w*',
      'declin\\w*',
      'dismiss\\w*',
      'den(y|ies|ied)',
      'refus\\w*',
      'remov\\w*',
      'cancel\\w*',
      'delet\\w*',
      'discard\\w*',
      'clear\\w*',
      'get rid',
      'throw (out|away)',
      'turn(ed|ing)? down',
      'say no',
    ].join('|') +
    ')\\b',
  'i',
);

/**
 * Whether the owner's own words ask for something to be turned down. The model reads the
 * request, but it may only reject when the owner said so: a question such as "which should
 * I approve?" or text inside a campaign name must never reject anything.
 */
export function asksToReject(message: string): boolean {
  return REJECT_WORDS.test(message);
}

/** A part of the request the model said it is not proposing. Its words, not ours. */
export type LeftOut = { what: string; why: string };

/** How many of the model's "not proposed" lines are shown, and how long each may be. */
const MAX_LEFT_OUT = 5;
const MAX_LEFT_OUT_LENGTH = 160;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_LEFT_OUT_LENGTH);

/**
 * What the model said it left out of the request, under a heading of ours. The wording is
 * the model's, so it sits under "Not proposed", where it cannot read as something done.
 */
function leftOutText(leftOut: LeftOut[]): string {
  const lines = leftOut
    .map(({ what, why }) => ({ what: oneLine(what), why: oneLine(why) }))
    .filter(({ what }) => what !== '')
    .slice(0, MAX_LEFT_OUT)
    .map(({ what, why }) => (why ? `- ${what}: ${why}` : `- ${what}`));
  return lines.length === 0 ? '' : `\nNot proposed:\n${lines.join('\n')}`;
}

/**
 * The reply to an owner who asked for changes. The refusals are not repeated here: they
 * are returned beside the answer and shown as their own list. `created` is as it stands
 * after Autopilot ran, so what it applied is not called waiting. `leftOut` is what the model
 * itself chose not to propose, so a request that was only partly taken up says so.
 */
export function outcomeText(
  created: ApprovalRequest[],
  refused: number,
  leftOut: LeftOut[] = [],
): string {
  if (created.length === 0) {
    return (
      (refused === 1
        ? 'Nothing was changed, and nothing was added for your approval: the change you asked for was refused.'
        : 'Nothing was changed, and nothing was added for your approval: the changes you asked for were refused.') +
      leftOutText(leftOut)
    );
  }
  const list = (requests: ApprovalRequest[]) =>
    requests.map((request) => `- ${describeRequest(request)}`).join('\n');
  const applied = created.filter((request) => request.decided_mode === 'autopilot');
  const waiting = created.filter((request) => request.decided_mode !== 'autopilot');
  const outcome = [
    applied.length > 0 ? `Applied by Autopilot, within your limits:\n${list(applied)}` : '',
    waiting.length > 0
      ? `${applied.length > 0 ? '' : 'Nothing has changed yet. '}Waiting for your approval:\n${list(waiting)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  const also =
    refused === 0
      ? ''
      : refused === 1
        ? '\nOne other change was refused.'
        : `\n${refused} other changes were refused.`;
  return `${outcome}${also}${leftOutText(leftOut)}`;
}
