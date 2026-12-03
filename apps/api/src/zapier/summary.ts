import {
  INBOUND_EVENT_TYPES,
  type ExternalEventSummary,
  type ExternalEventSummaryRow,
} from '@adnest/shared';
import type { ExternalEventFacts } from '../repositories/types';

/** How far back the status page and the AI look. */
export const SUMMARY_DAYS = 30;

/**
 * Events counted by type and currency. Amounts in different currencies are never added
 * together, and events without an amount form their own row (currency null). Pure.
 */
export function summarizeEvents(events: ExternalEventFacts[], days: number): ExternalEventSummary {
  const rows = new Map<string, ExternalEventSummaryRow>();
  for (const event of events) {
    const currency = event.amount_micros === null ? null : event.currency;
    const key = `${event.type}|${currency ?? ''}`;
    const row = rows.get(key) ?? {
      type: event.type,
      currency,
      count: 0,
      amount_micros: null,
      attributed_to_campaign: 0,
      unattributed: 0,
    };
    row.count += 1;
    if (event.amount_micros !== null) {
      row.amount_micros = (row.amount_micros ?? 0) + event.amount_micros;
    }
    if (event.attribution === 'campaign') row.attributed_to_campaign += 1;
    if (event.attribution === 'none') row.unattributed += 1;
    rows.set(key, row);
  }
  const order = (row: ExternalEventSummaryRow) => INBOUND_EVENT_TYPES.indexOf(row.type);
  return {
    days,
    total: events.length,
    rows: [...rows.values()].sort(
      (a, b) => order(a) - order(b) || (a.currency ?? '').localeCompare(b.currency ?? ''),
    ),
  };
}
