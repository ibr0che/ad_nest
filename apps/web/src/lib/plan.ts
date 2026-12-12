/**
 * Usage levels. Nothing here decides access: the API checks every action itself.
 */

export type UsageLevel = 'ok' | 'high' | 'very_high' | 'full';

/** How close usage is to its limit: warnings at 80% and 90%, and at the limit. */
export function usageLevel(used: number, limit: number | null): UsageLevel {
  if (limit === null) return 'ok';
  if (limit === 0 || used >= limit) return 'full';
  const share = used / limit;
  if (share >= 0.9) return 'very_high';
  if (share >= 0.8) return 'high';
  return 'ok';
}
