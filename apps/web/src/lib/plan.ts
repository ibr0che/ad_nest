import type { Capability, PlanCatalog, PlanId } from '@adnest/shared';

/**
 * Helpers for showing plans. Nothing here decides access: the API checks every action
 * itself. These only choose what to show and which plan to suggest, from the API's own
 * plan catalog (GET /plans), never from a copy of the plans in the web app.
 */

/** The first (cheapest) plan that includes every capability, if any. */
export function lowestPlanWith(
  catalog: PlanCatalog | undefined,
  capabilities: readonly Capability[],
): PlanCatalog['plans'][number] | null {
  return (
    catalog?.plans.find((plan) => capabilities.every((c) => plan.capabilities.includes(c))) ?? null
  );
}

/** A page of the app, the only kind of place AdNest returns to after paying. */
export function isAppPath(value: string): boolean {
  return /^\/app(\/[A-Za-z0-9_-]+)*(\?[A-Za-z0-9_=&-]*)?$/.test(value);
}

/** Where an Upgrade link goes: the Plan card in Settings, then back to `returnTo`. */
export function upgradeHref(plan: PlanId, returnTo?: string): string {
  const query = new URLSearchParams({ upgrade: plan });
  if (returnTo && isAppPath(returnTo)) {
    query.set('return', returnTo);
  }
  return `/settings/plan?${query.toString()}`;
}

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
