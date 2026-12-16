import type { Logger } from 'pino';
import type { Repositories } from '../repositories/types';
import {
  OUTCOME_LOOKBACK_DAYS,
  dueOutcomes,
  measureOutcome,
  shiftDate,
} from '../metrics/decisionOutcome';

/**
 * Measures the 7- and 30-day outcomes of changes applied in Google Ads, from the daily
 * figures the sync stored. Run by the worker after a Google sync. Returns how many it stored.
 */
export function createDecisionOutcomeService(
  repos: Pick<Repositories, 'changeActions' | 'decisionOutcomes' | 'metricsDaily' | 'connections'>,
  { logger, now = Date.now }: { logger: Pick<Logger, 'error'>; now?: () => number },
) {
  return {
    async measureDue(organizationId: string): Promise<number> {
      const connection = await repos.connections.findByProvider(organizationId, 'google_ads');
      if (!connection?.last_synced_at) return 0;
      const today = new Date(now()).toISOString().slice(0, 10);
      // Further back than the lookback, so changes just before a measured one count as overlaps.
      const changes = await repos.changeActions.listSucceededSince(
        organizationId,
        `${shiftDate(today, -OUTCOME_LOOKBACK_DAYS - 60)}T00:00:00Z`,
      );
      const measured = await repos.decisionOutcomes.listByRequests(organizationId, [
        ...new Set(changes.map((change) => change.approval_request_id)),
      ]);
      const due = dueOutcomes(
        changes,
        new Set(measured.map((o) => `${o.approval_request_id}|${o.window_days}`)),
        today,
        connection.last_synced_at.slice(0, 10),
      );
      if (due.length === 0) return 0;

      const earliest = due.reduce((min, d) => (d.before.from < min ? d.before.from : min), today);
      const rows = await repos.metricsDaily.listSince(organizationId, earliest);
      let stored = 0;
      for (const item of due) {
        try {
          await repos.decisionOutcomes.create({
            organization_id: organizationId,
            approval_request_id: item.change.approval_request_id,
            change_action_id: item.change.id,
            campaign_id: item.change.campaign_id,
            window_days: item.window_days,
            applied_on: item.applied_on,
            ...measureOutcome(rows, item, changes),
            measured_at: new Date(now()).toISOString(),
          });
          stored += 1;
        } catch (error) {
          logger.error(
            { err: error, approval: item.change.approval_request_id },
            'Could not store a decision outcome',
          );
        }
      }
      return stored;
    },
  };
}
