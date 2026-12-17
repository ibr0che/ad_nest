import { formatDate } from './format';

/**
 * How audit entries are shown, the same on the customer's Activity page and the admin's
 * Audits: one heading per day, and how much weight each kind of entry gets.
 */

/** Routine bookkeeping: shown, but quieter than a decision or a change. */
export const ROUTINE = new Set<string>([
  'connection.synced',
  'ai.request_sent',
  'business_profile.website_read',
  'market_research.refreshed',
]);
/** Decisions and changes to what runs: they carry the page's weight. */
export const DECISIONS = new Set<string>([
  'approval.approved',
  'approval.rejected',
  'approval.requested',
  'autopilot.updated',
  'connection.disconnected',
]);

export const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** Entries under one heading per day, in the order they arrive in (newest first). */
export function byDay<T extends { created_at: string }>(entries: T[]) {
  const days: { day: string; entries: T[] }[] = [];
  for (const entry of entries) {
    const day = formatDate(entry.created_at);
    if (days.at(-1)?.day === day) days.at(-1)!.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}
