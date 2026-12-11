/**
 * Usage colours and levels for bars (the Overview's spend bars). Nothing here decides
 * access: the API checks every action itself.
 */

export type UsageLevel = 'ok' | 'high' | 'very_high' | 'full';

/** How close usage is to its limit: warnings at 80% and 90%, and at the limit. */
/**
 * A usage bar's colour: green with nothing used, through yellow and orange, to the warning
 * red when all is used. Blended in OKLCH, whose shorter way round from green to red passes
 * through yellow; both ends are colours from index.css (--meter-low, --destructive).
 */
export function usageColor(used: number, limit: number): string {
  const share = limit > 0 ? Math.max(0, Math.min(1, used / limit)) : 1;
  const red = Math.round(share * 100);
  return `color-mix(in oklch, var(--destructive) ${red}%, var(--meter-low))`;
}

export function usageLevel(used: number, limit: number | null): UsageLevel {
  if (limit === null) return 'ok';
  if (limit === 0 || used >= limit) return 'full';
  const share = used / limit;
  if (share >= 0.9) return 'very_high';
  if (share >= 0.8) return 'high';
  return 'ok';
}
