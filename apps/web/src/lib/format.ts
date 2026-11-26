import type { CampaignStatus } from '@adnest/shared';

/** A campaign's status in the words the pages use. */
export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  enabled: 'Running',
  paused: 'Paused',
  removed: 'Removed',
};

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function toDate(value: string): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: string): string {
  const date = toDate(value);
  return date ? dateTime.format(date) : value;
}

export function formatDate(value: string): string {
  const date = toDate(value);
  return date ? dateOnly.format(date) : value;
}

/** Human-readable message for anything thrown. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}
