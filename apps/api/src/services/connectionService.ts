import type { ConnectionProvider, ConnectionsResponse, SyncRun } from '@adnest/shared';
import type { Logger } from 'pino';
import { requireOrganizationId } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

export function createConnectionService(
  repos: Pick<Repositories, 'connections' | 'syncRuns'>,
  /** The providers this server is configured to link. */
  connectable: ConnectionProvider[] = [],
  logger?: Pick<Logger, 'warn'>,
) {
  return {
    /**
     * The accounts linked to the caller's own organization, with each one's latest sync.
     * Stored credentials are never part of the result: the repository does not even
     * select them.
     */
    async listConnections(user: AuthUser): Promise<ConnectionsResponse> {
      const data = await repos.connections.listByOrganization(requireOrganizationId(user));
      // The sync history is extra: the page still works, without it, if it cannot be
      // read (as before the database has the table).
      let latestRuns: SyncRun[] = [];
      try {
        latestRuns = await repos.syncRuns.latestByConnections(data.map((c) => c.id));
      } catch (error) {
        logger?.warn({ err: error }, 'Could not read the latest syncs for the Connections page');
      }
      return { data, total: data.length, connectable, latest_runs: latestRuns };
    },
  };
}

export type ConnectionService = ReturnType<typeof createConnectionService>;
