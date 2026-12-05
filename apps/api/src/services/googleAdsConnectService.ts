import type { Logger } from 'pino';
import type { Connection } from '@adnest/shared';
import { badRequest, conflict, notFound } from '../lib/errors';
import type { GoogleAdsClient } from '../lib/googleAds';
import { requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const PROVIDER = 'google_ads';
const STATE_LIFETIME_MS = 10 * 60 * 1000;

/** What the Connections page is told after the round trip to Google. */
export type ConnectOutcome = 'connected' | 'denied' | 'no_accounts' | 'failed';

export type GoogleAdsConnectDeps = {
  client: GoogleAdsClient;
  box: SecretBox;
  /** Must match a redirect URI registered on the OAuth client in Google Cloud. */
  redirectUri: string;
  logger: Pick<Logger, 'warn'>;
  now?: () => number;
};

type State = {
  provider: typeof PROVIDER;
  organizationId: string;
  userId: string;
  expiresAt: number;
};

/**
 * Links a Google Ads account to an organization with Google's sign-in flow:
 * start -> the owner consents at Google -> Google redirects to the callback ->
 * the refresh token is stored encrypted. Only owners can link, choose and unlink.
 */
export function createGoogleAdsConnectService(
  repos: Pick<Repositories, 'connections' | 'campaigns' | 'profiles' | 'auditLog'>,
  { client, box, redirectUri, logger, now = Date.now }: GoogleAdsConnectDeps,
) {
  function readState(raw: string): State | null {
    try {
      const state = JSON.parse(box.decrypt(raw)) as Partial<State>;
      if (
        // A state made for another provider's connection is not this one's.
        state.provider !== PROVIDER ||
        typeof state.organizationId !== 'string' ||
        typeof state.userId !== 'string' ||
        typeof state.expiresAt !== 'number' ||
        state.expiresAt < now()
      ) {
        return null;
      }
      return state as State;
    } catch {
      // Not ours, altered, or encrypted with another key.
      return null;
    }
  }

  return {
    /**
     * The Google page to send the owner to. `state` is encrypted, so the callback
     * can trust who started the flow and for which organization, and it expires.
     */
    start(actor: AuthUser): { url: string } {
      const organizationId = requireOrgOwner(actor);
      const state: State = {
        provider: PROVIDER,
        organizationId,
        userId: actor.id,
        expiresAt: now() + STATE_LIFETIME_MS,
      };
      return {
        url: client.authorizationUrl({ redirectUri, state: box.encrypt(JSON.stringify(state)) }),
      };
    },

    /**
     * Finishes what Google's redirect brought back. The redirect itself is a plain browser
     * navigation with no sign-in, so the public callback only passes it on (see
     * connectTicket.ts); this runs for the signed-in person, who must be the one the
     * encrypted state names. Never throws: the result is an outcome for the Connections page.
     */
    async complete(
      query: { code?: string; state?: string; error?: string },
      actor: AuthUser,
    ): Promise<ConnectOutcome> {
      const state = query.state ? readState(query.state) : null;
      if (!state) return 'failed';
      // Only the person who started the connection, signed in, can finish it: Google's
      // redirect proves nothing about whose browser it arrived in.
      if (actor.id !== state.userId) {
        logger.warn('A connection was not finished: somebody else started it');
        return 'failed';
      }
      if (query.error || !query.code) return 'denied';

      // They may have been removed, demoted or disabled while at Google.
      const profile = await repos.profiles.findById(state.userId);
      if (
        !profile ||
        profile.role !== 'customer' ||
        profile.disabled_at ||
        profile.organization_id !== state.organizationId ||
        profile.org_role !== 'owner'
      ) {
        return 'failed';
      }

      try {
        const tokens = await client.exchangeCode({ code: query.code, redirectUri });
        if (!tokens.refreshToken) {
          logger.warn('Google returned no refresh token; the connection was not saved');
          return 'failed';
        }
        // Nothing AdNest could use: do not leave the grant standing at Google.
        const withdraw = () =>
          client.revoke(tokens.refreshToken!).catch((error: unknown) => {
            logger.warn({ err: error }, 'Could not revoke a Google grant with no ad accounts');
          });
        const reachable = await client.listAccessibleCustomers(tokens.accessToken);
        if (reachable.length === 0) {
          await withdraw();
          return 'no_accounts';
        }
        // Managers are replaced by the client accounts inside them.
        const options = await client.listSelectableAccounts(tokens.accessToken, reachable);
        if (options.length === 0) {
          await withdraw();
          return 'no_accounts';
        }
        const accountIds = options.map((option) => option.id);
        const only = options.length === 1 ? options[0]! : null;

        const connection = await repos.connections.upsert(state.organizationId, {
          provider: PROVIDER,
          status: 'connected',
          // With several accounts the owner chooses one on the Connections page.
          external_account_id: only?.id ?? null,
          account_name: only?.name ?? null,
          login_account_id: only?.login_id ?? null,
          pending_account_ids: accountIds,
          account_options: options,
          credentials_encrypted: box.encrypt(
            JSON.stringify({ refresh_token: tokens.refreshToken }),
          ),
          connected_by: profile.id,
        });
        await repos.auditLog.insert({
          organization_id: state.organizationId,
          actor_id: profile.id,
          action: 'connection.connected',
          target_type: 'connection',
          target_id: connection.id,
          metadata: { provider: PROVIDER, accounts: accountIds.length },
        });
        return 'connected';
      } catch (error) {
        logger.warn({ err: error }, 'Connecting Google Ads failed');
        return 'failed';
      }
    },

    /** Chooses which of the reachable Google Ads accounts this organization uses. */
    async selectAccount(actor: AuthUser, customerId: string): Promise<Connection> {
      const organizationId = requireOrgOwner(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) throw notFound('Google Ads is not connected');
      if (!connection.pending_account_ids.includes(customerId)) {
        throw badRequest('That account is not one this connection can reach');
      }
      if (connection.external_account_id === customerId) return connection;

      const option = connection.account_options.find((candidate) => candidate.id === customerId);
      const updated = await repos.connections.setAccount(connection.id, {
        external_account_id: customerId,
        account_name: option?.name ?? null,
        login_account_id: option?.login_id ?? null,
      });
      // Campaigns copied from the previously chosen account no longer apply.
      await repos.campaigns.deleteBySource(organizationId, PROVIDER);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.account_selected',
        target_type: 'connection',
        target_id: connection.id,
        metadata: { provider: PROVIDER, account: customerId },
      });
      return updated;
    },

    /** Unlinks Google Ads: withdraws the grant at Google and deletes the stored credentials. */
    async disconnect(actor: AuthUser): Promise<void> {
      const organizationId = requireOrgOwner(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) throw conflict('Google Ads is not connected');

      const stored = await repos.connections.getCredentials(connection.id);
      if (stored) {
        try {
          const { refresh_token } = JSON.parse(box.decrypt(stored)) as { refresh_token?: string };
          if (refresh_token) await client.revoke(refresh_token);
        } catch (error) {
          // Our copy is deleted either way; the grant can also be removed in the Google account.
          logger.warn({ err: error }, 'Could not revoke the Google grant while disconnecting');
        }
      }

      await repos.connections.delete(connection.id);
      await repos.campaigns.deleteBySource(organizationId, PROVIDER);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'connection.disconnected',
        target_type: 'connection',
        target_id: connection.id,
        metadata: { provider: PROVIDER },
      });
    },
  };
}

export type GoogleAdsConnectService = ReturnType<typeof createGoogleAdsConnectService>;
