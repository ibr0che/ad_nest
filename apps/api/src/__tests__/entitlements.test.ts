import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_KINDS,
  CAPABILITIES,
  LIMIT_KEYS,
  PLAN_IDS,
  type Capability,
  type EntitlementOverride,
  type Subscription,
} from '@adnest/shared';
import { APPROVAL_CAPABILITIES, DEFAULT_PLAN, PLANS } from '../entitlements/plans';
import { resolveEntitlements, withinLimit } from '../entitlements/resolve';

const NOW = Date.parse('2026-06-15T12:00:00.000Z');
const ORG = '11111111-1111-4111-8111-111111111111';

const subscription = (patch: Partial<Subscription> = {}): Subscription => ({
  organization_id: ORG,
  plan_id: 'starter',
  status: 'active',
  current_period_start: '2026-06-01T00:00:00.000Z',
  current_period_end: '2026-07-01T00:00:00.000Z',
  scheduled_plan_id: null,
  scheduled_change_at: null,
  updated_by: null,
  updated_at: '2026-06-01T00:00:00.000Z',
  ...patch,
});

let nextOverride = 1;
const override = (patch: Partial<EntitlementOverride>): EntitlementOverride => ({
  id: `99999999-9999-4999-8999-${String(nextOverride++).padStart(12, '0')}`,
  organization_id: ORG,
  kind: 'grant_capability',
  capability: null,
  limit_key: null,
  limit_value: null,
  starts_at: '2026-06-01T00:00:00.000Z',
  ends_at: null,
  reason: 'test',
  created_by: null,
  created_at: '2026-06-01T00:00:00.000Z',
  ...patch,
});

const onPlan = (plan: Subscription['plan_id']) =>
  resolveEntitlements(subscription({ plan_id: plan }), [], NOW);
const has = (plan: Subscription['plan_id'], capability: Capability) =>
  onPlan(plan).capabilities.has(capability);

describe('plan catalog', () => {
  it('defines every plan with every limit, and only known capabilities', () => {
    for (const plan of PLAN_IDS) {
      expect(Object.keys(PLANS[plan].limits).sort()).toEqual([...LIMIT_KEYS].sort());
      for (const capability of PLANS[plan].capabilities) {
        expect(CAPABILITIES).toContain(capability);
      }
    }
  });

  it('each plan includes everything in the plan below it', () => {
    for (let i = 1; i < PLAN_IDS.length; i += 1) {
      const lower = PLANS[PLAN_IDS[i - 1]!];
      const higher = PLANS[PLAN_IDS[i]!];
      for (const capability of lower.capabilities) {
        expect(higher.capabilities).toContain(capability);
      }
      for (const key of LIMIT_KEYS) {
        const [low, high] = [lower.limits[key], higher.limits[key]];
        // null is no limit, so it is at least as much as any number.
        if (low === null) expect(high).toBeNull();
        else if (high !== null) expect(high).toBeGreaterThanOrEqual(low);
      }
    }
  });

  it('names what approving each kind of change needs, always including Google Ads writes', () => {
    for (const kind of APPROVAL_KINDS) {
      expect(APPROVAL_CAPABILITIES[kind]).toContain('GOOGLE_ADS_WRITE');
    }
  });

  it('the default plan for an organization with no subscription is Starter', () => {
    expect(DEFAULT_PLAN).toBe('starter');
    const resolved = resolveEntitlements(null, [], NOW);
    expect(resolved).toMatchObject({ plan: 'starter', source: 'default', active: true });
    expect(resolved.status).toBeNull();
  });
});

describe('Starter', () => {
  it.each<Capability>([
    'AI_ADVISOR',
    'CAMPAIGN_PLANNING',
    'GOOGLE_ADS_ANALYSIS',
    'SHOPIFY_INTELLIGENCE',
    'RECOMMENDATIONS',
    // Ad ideas with a small allowance: the same quality of writing on every plan.
    'CREATIVE_STUDIO',
  ])('allows %s', (capability) => {
    expect(has('starter', capability)).toBe(true);
  });

  it.each<Capability>([
    'GOOGLE_ADS_WRITE',
    'AUTOPILOT',
    'COPILOT',
    'CAMPAIGN_CREATION',
    'LANDING_PAGE_BUILDER',
    'MERCHANT_CENTER',
    'MULTI_STORE',
    'API_ACCESS',
  ])('denies %s', (capability) => {
    expect(has('starter', capability)).toBe(false);
  });

  it('has one account, one store and about $5,000 a month of ad spend', () => {
    const { limits } = onPlan('starter');
    expect(limits.maxGoogleAdsAccounts).toBe(1);
    expect(limits.maxShopifyStores).toBe(1);
    expect(limits.maxMonthlyAdSpend).toBe(5_000_000_000);
    expect(limits.maxCreativeGenerations).toBe(10);
    expect(limits.maxLandingPageBuilds).toBe(0);
  });
});

describe('Growth', () => {
  it.each<Capability>([
    'AI_ADVISOR',
    'COPILOT',
    'GOOGLE_ADS_WRITE',
    'MERCHANT_CENTER',
    'SHOPIFY_INTELLIGENCE_ADVANCED',
    'SEARCH_TERM_OPTIMIZATION',
    'CREATIVE_STUDIO',
    'CAMPAIGN_CREATION',
  ])('allows %s', (capability) => {
    expect(has('growth', capability)).toBe(true);
  });

  it.each<Capability>(['AUTOPILOT', 'LANDING_PAGE_BUILDER', 'MULTI_STORE', 'API_ACCESS'])(
    'denies %s',
    (capability) => {
      expect(has('growth', capability)).toBe(false);
    },
  );

  it('supports about two accounts and $25,000 a month', () => {
    const { limits } = onPlan('growth');
    expect(limits.maxGoogleAdsAccounts).toBe(2);
    expect(limits.maxMonthlyAdSpend).toBe(25_000_000_000);
  });
});

describe('Pro', () => {
  it.each<Capability>([
    'GOOGLE_ADS_WRITE',
    'AUTOPILOT',
    'ADVANCED_AUTOMATION',
    'MULTI_STORE',
    'LANDING_PAGE_BUILDER',
    'ADVANCED_REPORTING',
  ])('allows %s', (capability) => {
    expect(has('pro', capability)).toBe(true);
  });

  it.each<Capability>(['API_ACCESS', 'BULK_ACTIONS', 'TEAM_ACCESS', 'PORTFOLIO_DASHBOARD'])(
    'denies %s',
    (capability) => {
      expect(has('pro', capability)).toBe(false);
    },
  );

  it('supports five accounts, $100,000 a month and more AI than Growth', () => {
    const { limits } = onPlan('pro');
    expect(limits.maxGoogleAdsAccounts).toBe(5);
    expect(limits.maxMonthlyAdSpend).toBe(100_000_000_000);
    expect(limits.maxAIUsage!).toBeGreaterThan(onPlan('growth').limits.maxAIUsage!);
  });
});

describe('Agency', () => {
  it('allows every capability', () => {
    for (const capability of CAPABILITIES) expect(has('agency', capability)).toBe(true);
  });

  it('has 10+ accounts and a custom (unset) ad spend limit', () => {
    const { limits } = onPlan('agency');
    expect(limits.maxGoogleAdsAccounts!).toBeGreaterThanOrEqual(10);
    expect(limits.maxMonthlyAdSpend).toBeNull();
  });
});

describe('numeric limits', () => {
  it('allows up to the limit and refuses past it; null is no limit', () => {
    expect(withinLimit(2, 0)).toBe(true);
    expect(withinLimit(2, 1)).toBe(true);
    expect(withinLimit(2, 2)).toBe(false);
    expect(withinLimit(0, 0)).toBe(false);
    expect(withinLimit(null, 1_000_000)).toBe(true);
    expect(withinLimit(5, 3, 3)).toBe(false);
  });
});

describe('subscription status', () => {
  it('trialing and past due keep the plan', () => {
    for (const status of ['trialing', 'past_due'] as const) {
      const resolved = resolveEntitlements(subscription({ plan_id: 'growth', status }), [], NOW);
      expect(resolved.active).toBe(true);
      expect(resolved.capabilities.has('GOOGLE_ADS_WRITE')).toBe(true);
    }
  });

  it('cancelled keeps the plan until the period ends, then nothing', () => {
    const cancelled = subscription({ plan_id: 'growth', status: 'canceled' });
    expect(resolveEntitlements(cancelled, [], NOW).capabilities.has('GOOGLE_ADS_WRITE')).toBe(true);

    const after = resolveEntitlements(cancelled, [], Date.parse('2026-07-01T00:00:00.000Z'));
    expect(after.active).toBe(false);
    expect(after.capabilities.size).toBe(0);
    expect(Object.values(after.limits).every((limit) => limit === 0)).toBe(true);
  });

  it('cancelled with no period end gives nothing (fails closed)', () => {
    const resolved = resolveEntitlements(
      subscription({ plan_id: 'pro', status: 'canceled', current_period_end: null }),
      [],
      NOW,
    );
    expect(resolved.active).toBe(false);
    expect(resolved.capabilities.size).toBe(0);
  });

  it('suspended gives nothing, and overrides do not bring anything back', () => {
    const resolved = resolveEntitlements(
      subscription({ plan_id: 'agency', status: 'suspended' }),
      [
        override({ kind: 'grant_capability', capability: 'AI_ADVISOR' }),
        override({ kind: 'set_limit', limit_key: 'maxAIUsage', limit_value: 100 }),
      ],
      NOW,
    );
    expect(resolved.active).toBe(false);
    expect(resolved.capabilities.size).toBe(0);
    expect(resolved.limits.maxAIUsage).toBe(0);
  });
});

describe('downgrades and upgrades', () => {
  it('a downgrade removes the higher plan’s capabilities at once', () => {
    expect(has('pro', 'LANDING_PAGE_BUILDER')).toBe(true);
    expect(has('growth', 'LANDING_PAGE_BUILDER')).toBe(false);
    expect(has('starter', 'GOOGLE_ADS_WRITE')).toBe(false);
    expect(onPlan('starter').limits.maxAIUsage!).toBeLessThan(onPlan('pro').limits.maxAIUsage!);
  });

  it('a scheduled downgrade applies from its date, not before', () => {
    const scheduled = subscription({
      plan_id: 'pro',
      scheduled_plan_id: 'starter',
      scheduled_change_at: '2026-07-01T00:00:00.000Z',
    });
    const before = resolveEntitlements(scheduled, [], NOW);
    expect(before.plan).toBe('pro');
    expect(before.scheduledChange).toEqual({
      plan: 'starter',
      effectiveAt: '2026-07-01T00:00:00.000Z',
    });

    const after = resolveEntitlements(scheduled, [], Date.parse('2026-07-01T00:00:00.000Z'));
    expect(after.plan).toBe('starter');
    expect(after.scheduledChange).toBeNull();
    expect(after.capabilities.has('LANDING_PAGE_BUILDER')).toBe(false);
  });

  it('a scheduled upgrade works the same way', () => {
    const scheduled = subscription({
      plan_id: 'starter',
      scheduled_plan_id: 'growth',
      scheduled_change_at: '2026-06-10T00:00:00.000Z',
    });
    expect(resolveEntitlements(scheduled, [], NOW).capabilities.has('GOOGLE_ADS_WRITE')).toBe(true);
  });
});

describe('overrides', () => {
  it('grants a capability the plan lacks', () => {
    const resolved = resolveEntitlements(
      subscription(),
      [override({ kind: 'grant_capability', capability: 'LANDING_PAGE_BUILDER' })],
      NOW,
    );
    expect(resolved.capabilities.has('LANDING_PAGE_BUILDER')).toBe(true);
    expect(resolved.capabilities.has('AUTOPILOT')).toBe(false);
  });

  it('revokes a capability the plan has, and a revoke beats a grant', () => {
    const resolved = resolveEntitlements(
      subscription({ plan_id: 'agency' }),
      [
        override({ kind: 'revoke_capability', capability: 'AUTOPILOT' }),
        override({ kind: 'grant_capability', capability: 'AUTOPILOT' }),
      ],
      NOW,
    );
    expect(resolved.capabilities.has('AUTOPILOT')).toBe(false);
  });

  it('sets a limit, including no limit; the newest override for a key wins', () => {
    const resolved = resolveEntitlements(
      subscription(),
      [
        override({
          kind: 'set_limit',
          limit_key: 'maxAIUsage',
          limit_value: 10,
          created_at: '2026-06-01T00:00:00.000Z',
        }),
        override({
          kind: 'set_limit',
          limit_key: 'maxAIUsage',
          limit_value: 50,
          created_at: '2026-06-02T00:00:00.000Z',
        }),
        override({ kind: 'set_limit', limit_key: 'maxMonthlyAdSpend', limit_value: null }),
      ],
      NOW,
    );
    expect(resolved.limits.maxAIUsage).toBe(50);
    expect(resolved.limits.maxMonthlyAdSpend).toBeNull();
  });

  it('temporary access applies only between its dates', () => {
    const temporary = [
      override({
        kind: 'grant_capability',
        capability: 'GOOGLE_ADS_WRITE',
        starts_at: '2026-06-10T00:00:00.000Z',
        ends_at: '2026-06-20T00:00:00.000Z',
      }),
    ];
    const at = (iso: string) =>
      resolveEntitlements(subscription(), temporary, Date.parse(iso)).capabilities.has(
        'GOOGLE_ADS_WRITE',
      );
    expect(at('2026-06-09T23:59:59.000Z')).toBe(false);
    expect(at('2026-06-15T00:00:00.000Z')).toBe(true);
    expect(at('2026-06-20T00:00:00.000Z')).toBe(false);
  });

  it('gives temporary access after a cancelled period ended', () => {
    const resolved = resolveEntitlements(
      subscription({ status: 'canceled', current_period_end: '2026-06-02T00:00:00.000Z' }),
      [override({ kind: 'grant_capability', capability: 'AI_ADVISOR' })],
      NOW,
    );
    expect(resolved.active).toBe(false);
    expect([...resolved.capabilities]).toEqual(['AI_ADVISOR']);
  });

  it('ignores a capability name it does not know', () => {
    const resolved = resolveEntitlements(
      subscription(),
      [override({ kind: 'grant_capability', capability: 'EVERYTHING' as Capability })],
      NOW,
    );
    expect(resolved.capabilities.has('EVERYTHING' as Capability)).toBe(false);
  });
});

describe('usage period', () => {
  it('is the subscription’s period while it runs, else the calendar month', () => {
    expect(resolveEntitlements(subscription(), [], NOW).usagePeriod).toEqual({
      start: '2026-06-01T00:00:00.000Z',
      end: '2026-07-01T00:00:00.000Z',
    });
    expect(resolveEntitlements(null, [], NOW).usagePeriod).toEqual({
      start: '2026-06-01T00:00:00.000Z',
      end: '2026-07-01T00:00:00.000Z',
    });
    expect(
      resolveEntitlements(subscription({ current_period_end: null }), [], NOW).usagePeriod.start,
    ).toBe('2026-06-01T00:00:00.000Z');
  });
});

describe('no plan-name checks outside the entitlement module', () => {
  it('no source file outside entitlements/ compares against a plan name', () => {
    const root = join(__dirname, '..');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== '__tests__' && name !== 'entitlements') walk(path);
        } else if (name.endsWith('.ts')) {
          const text = readFileSync(path, 'utf8');
          if (/['"](starter|growth|pro|agency)['"]|plan_id\s*===|\.plan\s*===/.test(text)) {
            offenders.push(path);
          }
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
