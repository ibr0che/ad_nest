import {
  AD_SPEND_LIMIT_CURRENCY,
  PLAN_IDS,
  type Capability,
  type OperatingMode,
  type PlanCatalog,
} from '@adnest/shared';
import { PLANS } from './plans';

/**
 * How AdNest works for an organization, from its capabilities: Autopilot when it may
 * apply approved kinds of change itself, Copilot when it may apply changes an owner
 * approves, otherwise Advisor (it explains and recommends). Every customer gets the same
 * analysis and advice; plans differ in what AdNest does, how much and how many accounts.
 */
export function operatingMode(
  capabilities: ReadonlySet<Capability> | readonly Capability[],
): OperatingMode {
  const has = (c: Capability) =>
    capabilities instanceof Set
      ? capabilities.has(c)
      : (capabilities as readonly Capability[]).includes(c);
  if (has('AUTOPILOT') && has('GOOGLE_ADS_WRITE')) return 'autopilot';
  if (has('GOOGLE_ADS_WRITE')) return 'copilot';
  return 'advisor';
}

/** The plan catalog for the pricing page, straight from the plan module. Public. */
export function planCatalog(): PlanCatalog {
  return {
    plans: PLAN_IDS.map((id) => {
      const plan = PLANS[id];
      return {
        id,
        name: plan.name,
        tagline: plan.tagline,
        price_label: plan.priceLabel,
        highlight: plan.highlight,
        mode: operatingMode(plan.capabilities),
        capabilities: [...plan.capabilities],
        limits: { ...plan.limits },
      };
    }),
    ad_spend_limit_currency: AD_SPEND_LIMIT_CURRENCY,
  };
}
