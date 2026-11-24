import type { ApprovalRequest } from '@adnest/shared';
import { formatMoney } from './money';

/** The proposed change in plain language, e.g. "Change daily budget from $50.00 to $80.00". */
export function describeApproval(request: ApprovalRequest): string {
  const { proposed, previous } = request;
  if (proposed.daily_budget_micros !== undefined) {
    const to = formatMoney(proposed.daily_budget_micros, previous.currency);
    return previous.daily_budget_micros === null
      ? `Set a daily budget of ${to}`
      : `Change daily budget from ${formatMoney(previous.daily_budget_micros, previous.currency)} to ${to}`;
  }
  return proposed.status === 'paused' ? 'Pause the campaign' : 'Resume the campaign';
}
