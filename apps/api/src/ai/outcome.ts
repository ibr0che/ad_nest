import type { ApprovalRequest } from '@adnest/shared';
import { formatAmount } from './suggestionMetrics';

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
  if (proposed.ad_group) {
    return `${proposed.status === 'paused' ? 'Pause' : 'Resume'} ad group ${proposed.ad_group.ad_group_name} in ${campaign}`;
  }
  if (proposed.existing_ad) {
    const ad = proposed.existing_ad;
    return `${proposed.status === 'paused' ? 'Pause' : 'Resume'} the ad "${ad.headline ?? ad.ad_id}"${ad.ad_group_name ? ` in ad group ${ad.ad_group_name}` : ''}`;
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
