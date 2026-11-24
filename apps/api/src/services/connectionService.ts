import type { ConnectionProvider, ConnectionsResponse } from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

export function createConnectionService(
  repos: Pick<Repositories, 'connections'>,
  /** The providers this server is configured to link. */
  connectable: ConnectionProvider[] = [],
) {
  return {
    /**
     * The accounts linked to the caller's own organization. Stored credentials are
     * never part of the result: the repository does not even select them.
     */
    async listConnections(user: AuthUser): Promise<ConnectionsResponse> {
      const data = await repos.connections.listByOrganization(requireOrganizationId(user));
      return { data, total: data.length, connectable };
    },
  };
}

export type ConnectionService = ReturnType<typeof createConnectionService>;
