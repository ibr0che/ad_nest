import type { ApprovalRequest } from '@adnest/shared';
import { formatMoney } from './money';

/** The proposed change in plain language, e.g. "Change daily budget from $50.00 to $80.00". */
export function describeApproval(request: ApprovalRequest): string {
  const { proposed, previous } = request;
  if (proposed.campaign) {
    const c = proposed.campaign;
    return `Create this Search campaign in Google Ads (paused): ${c.ad_groups.length} ad group${c.ad_groups.length === 1 ? '' : 's'}, ${formatMoney(c.daily_budget_micros, c.currency)} a day, in ${c.geo_targets.map((g) => g.name).join('; ')}`;
  }
  if (proposed.ad) {
    return `Create a new ad (paused): “${proposed.ad.headlines[0] ?? ''}”${
      proposed.ad.ad_group_name ? ` in ad group ${proposed.ad.ad_group_name}` : ''
    }`;
  }
  if (proposed.ad_group) {
    return `${proposed.status === 'paused' ? 'Pause' : 'Resume'} ad group ${proposed.ad_group.ad_group_name}`;
  }
  if (proposed.existing_ad) {
    const ad = proposed.existing_ad;
    return `${proposed.status === 'paused' ? 'Pause' : 'Resume'} the ad “${ad.headline ?? ad.ad_id}”${
      ad.ad_group_name ? ` in ad group ${ad.ad_group_name}` : ''
    }`;
  }
  if (proposed.keyword) {
    const keyword = `“${proposed.keyword.text}”`;
    const match = `${proposed.keyword.match_type} match`;
    if (request.kind === 'keyword.add') return `Add keyword ${keyword} (${match})`;
    if (request.kind === 'keyword.add_negative') {
      return `Add negative keyword ${keyword} (${match})`;
    }
    if (request.kind === 'keyword.set_bid' && proposed.cpc_bid_micros !== undefined) {
      const to = formatMoney(proposed.cpc_bid_micros, previous.currency);
      return previous.cpc_bid_micros
        ? `Change bid on keyword ${keyword} from ${formatMoney(previous.cpc_bid_micros, previous.currency)} to ${to}`
        : `Set bid on keyword ${keyword} to ${to}`;
    }
    return `${proposed.status === 'paused' ? 'Pause' : 'Resume'} keyword ${keyword}`;
  }
  if (request.kind === 'campaign.remove') {
    return 'Delete this campaign from Google Ads (permanent: it cannot be switched back on)';
  }
  if (proposed.daily_budget_micros !== undefined) {
    const to = formatMoney(proposed.daily_budget_micros, previous.currency);
    return previous.daily_budget_micros === null
      ? `Set a daily budget of ${to}`
      : `Change daily budget from ${formatMoney(previous.daily_budget_micros, previous.currency)} to ${to}`;
  }
  return proposed.status === 'paused' ? 'Pause the campaign' : 'Resume the campaign';
}
