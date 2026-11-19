import type { BudgetSettings, UpdateBudgetSettingsInput } from '@adnest/shared';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

/** What an organization has before an owner saves anything: no limits, no alerts. */
function defaultSettings(organizationId: string): BudgetSettings {
  return {
    organization_id: organizationId,
    currency: 'USD',
    monthly_budget_micros: null,
    daily_cap_micros: null,
    alert_thresholds: [],
    updated_by: null,
    updated_at: null,
  };
}

const settingsOf = (value: UpdateBudgetSettingsInput): UpdateBudgetSettingsInput => ({
  currency: value.currency,
  monthly_budget_micros: value.monthly_budget_micros,
  daily_cap_micros: value.daily_cap_micros,
  alert_thresholds: [...value.alert_thresholds].sort((a, b) => a - b),
});

export function createBudgetService(repos: Pick<Repositories, 'budgets' | 'auditLog'>) {
  async function read(organizationId: string): Promise<BudgetSettings> {
    return (
      (await repos.budgets.findByOrganization(organizationId)) ?? defaultSettings(organizationId)
    );
  }

  return {
    /** The budget of the caller's own organization. Every member may read it. */
    getBudget(user: AuthUser): Promise<BudgetSettings> {
      return read(requireOrganizationId(user));
    },

    /** Replaces the budget settings. Only owners may do this, and every change is recorded. */
    async updateBudget(actor: AuthUser, input: UpdateBudgetSettingsInput): Promise<BudgetSettings> {
      // The organization comes from the caller's profile, never from the request.
      const organizationId = requireOrgOwner(actor);
      const current = await read(organizationId);
      const from = settingsOf(current);
      const to = settingsOf(input);
      if (JSON.stringify(from) === JSON.stringify(to)) return current;

      const saved = await repos.budgets.upsert(organizationId, to, actor.id);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'budget.updated',
        target_type: 'budget',
        target_id: organizationId,
        metadata: { from, to },
      });
      return saved;
    },
  };
}

export type BudgetService = ReturnType<typeof createBudgetService>;
