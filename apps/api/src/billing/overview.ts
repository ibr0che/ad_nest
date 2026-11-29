import {
  USAGE_FEATURES,
  type BillingOverview,
  type PlanId,
  type UsageFeature,
} from '@adnest/shared';
import type { Repositories } from '../repositories/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Adds nullable costs: null only when nothing had a price. */
function addCost(total: number | null, cost: number | null): number | null {
  if (cost === null) return total;
  return (total ?? 0) + cost;
}

/**
 * Admin: billing and usage over the last `days`, from AdNest's own records. Subscriptions
 * by plan, plan changes, usage by feature, AI cost by model and organization, refused
 * attempts over limits, and Stripe webhook failures. Never shown to customers: it holds
 * the estimated AI cost.
 */
export function createBillingOverviewService(
  repos: Pick<
    Repositories,
    | 'organizations'
    | 'subscriptions'
    | 'subscriptionChanges'
    | 'usage'
    | 'aiRuns'
    | 'limitEvents'
    | 'billingEvents'
  >,
  { now = Date.now }: { now?: () => number } = {},
) {
  return {
    async overview(days: number): Promise<BillingOverview> {
      const from = new Date(now() - days * DAY_MS).toISOString();
      const [organizations, subscriptions, changes, usage, runs, limits, events] =
        await Promise.all([
          repos.organizations.list({ limit: 1, offset: 0 }),
          repos.subscriptions.listAll(),
          repos.subscriptionChanges.listSince(from),
          repos.usage.summarySince(from),
          repos.aiRuns.costSince(from),
          repos.limitEvents.listSince(from),
          repos.billingEvents.listSince(from),
        ]);

      const byPlan = new Map<string, { plan: PlanId | 'default'; status: string; count: number }>();
      for (const s of subscriptions) {
        const key = `${s.plan_id}:${s.status}`;
        const found = byPlan.get(key) ?? { plan: s.plan_id, status: s.status, count: 0 };
        found.count += 1;
        byPlan.set(key, found);
      }
      const withoutRow = Math.max(0, organizations.total - subscriptions.length);
      if (withoutRow > 0)
        byPlan.set('default', { plan: 'default', status: 'none', count: withoutRow });

      const usageByFeature = USAGE_FEATURES.map((feature) => ({
        feature,
        counted: 0,
        released: 0,
      }));
      for (const row of usage) {
        const entry = usageByFeature.find((u) => u.feature === (row.feature as UsageFeature));
        if (!entry) continue;
        if (row.status === 'counted') entry.counted += row.units;
        if (row.status === 'released') entry.released += row.units;
      }

      const byModel = new Map<
        string,
        BillingOverview['ai_cost']['by_model'][number] & { durations: number[] }
      >();
      const byFailure = new Map<string, number>();
      const byOrganization = new Map<
        string,
        { runs: number; estimated_cost_micros: number | null }
      >();
      let totalCost: number | null = null;
      let withoutPrice = 0;
      for (const run of runs) {
        const key = `${run.provider ?? ''}|${run.model}`;
        const model = byModel.get(key) ?? {
          provider: run.provider,
          model: run.model,
          runs: 0,
          failed: 0,
          input_tokens: 0,
          output_tokens: 0,
          estimated_cost_micros: null,
          avg_duration_ms: null,
          durations: [],
        };
        model.runs += 1;
        if (run.status === 'failed') model.failed += 1;
        model.input_tokens += run.input_tokens;
        model.output_tokens += run.output_tokens;
        model.estimated_cost_micros = addCost(
          model.estimated_cost_micros,
          run.estimated_cost_micros,
        );
        if (run.duration_ms !== null) model.durations.push(run.duration_ms);
        byModel.set(key, model);

        if (run.status === 'failed') {
          const failure = run.failure ?? 'unknown';
          byFailure.set(failure, (byFailure.get(failure) ?? 0) + 1);
        }
        const org = byOrganization.get(run.organization_id) ?? {
          runs: 0,
          estimated_cost_micros: null,
        };
        org.runs += 1;
        org.estimated_cost_micros = addCost(org.estimated_cost_micros, run.estimated_cost_micros);
        byOrganization.set(run.organization_id, org);

        totalCost = addCost(totalCost, run.estimated_cost_micros);
        if (run.estimated_cost_micros === null) withoutPrice += 1;
      }

      const limitCounts = new Map<string, { kind: string; limit_key: string; count: number }>();
      for (const e of limits) {
        const key = `${e.kind}|${e.limit_key}`;
        const found = limitCounts.get(key) ?? { kind: e.kind, limit_key: e.limit_key, count: 0 };
        found.count += 1;
        limitCounts.set(key, found);
      }

      const count = (direction: string) => changes.filter((c) => c.direction === direction).length;
      return {
        period: { from, days },
        subscriptions: [...byPlan.values()].sort((a, b) => b.count - a.count),
        plan_changes: {
          upgrades: count('upgrade'),
          downgrades: count('downgrade'),
          new: count('new'),
          status_changes: count('status'),
          recent: changes.slice(0, 20).map((c) => ({
            organization_id: c.organization_id,
            source: c.source,
            from_plan: c.from_plan,
            to_plan: c.to_plan,
            from_status: c.from_status,
            to_status: c.to_status,
            direction: c.direction,
            created_at: c.created_at,
          })),
        },
        usage_by_feature: usageByFeature,
        ai_cost: {
          estimated_cost_micros: totalCost,
          runs_without_price: withoutPrice,
          by_model: [...byModel.values()]
            .map(({ durations, ...model }) => ({
              ...model,
              avg_duration_ms:
                durations.length > 0
                  ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
                  : null,
            }))
            .sort((a, b) => b.runs - a.runs),
          by_failure: [...byFailure.entries()]
            .map(([failure, runs]) => ({ failure, runs }))
            .sort((a, b) => b.runs - a.runs),
        },
        top_organizations: [...byOrganization.entries()]
          .map(([organization_id, o]) => ({ organization_id, ...o }))
          .sort(
            (a, b) =>
              (b.estimated_cost_micros ?? 0) - (a.estimated_cost_micros ?? 0) || b.runs - a.runs,
          )
          .slice(0, 10),
        limit_events: [...limitCounts.values()].sort((a, b) => b.count - a.count),
        webhooks: {
          received: events.length,
          failed: events.filter((e) => e.status === 'failed').length,
          ignored: events.filter((e) => e.status === 'ignored').length,
          recent_failures: events
            .filter((e) => e.status === 'failed')
            .slice(0, 10)
            .map((e) => ({
              id: e.id,
              type: e.type,
              error: e.error,
              attempts: e.attempts,
              updated_at: e.updated_at,
            })),
        },
      };
    },
  };
}
