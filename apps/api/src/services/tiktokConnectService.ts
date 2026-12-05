import type { Logger } from 'pino';
import { conflict } from '../lib/errors';
import { requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import { tiktokAuthorizationUrl, type TikTokClient } from '../lib/tiktok';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import { createTikTokAccountService } from './tiktokAccountService';

const PROVIDER = 'tiktok_ads';
const STATE_LIFETIME_MS = 10 * 60 * 1000;

/** What the Connections page is told after the round trip to TikTok. */
export type TikTokConnectOutcome = 'connected' | 'denied' | 'no_accounts' | 'failed';

export type TikTokConnectDeps = {
  client: Pick<TikTokClient, 'exchangeCode' | 'revoke'>;
  box: SecretBox;
  /** The developer app's "Advertiser authorization URL", as TikTok's portal shows it. */
  authorizationUrl: string;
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
 * Links an organization's TikTok ad accounts: the owner is sent to TikTok's authorization
 * page -> approves -> TikTok redirects to the callback with a code -> the code is swapped
 * for a long-term access token, stored encrypted. Only owners can link and unlink. Nothing
 * is read from or changed in TikTok ads yet; this only keeps the grant.
 */
export function createTikTokConnectService(
  repos: Pick<Repositories, 'connections' | 'profiles' | 'auditLog' | 'tiktokAccounts'>,
  { client, box, authorizationUrl, logger, now = Date.now }: TikTokConnectDeps,
) {
  const accounts = createTikTokAccountService(repos, { logger, now });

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
    /** The grant's details: permissions, expiry, ad accounts, sync and error records. */
    accounts,

    /**
     * TikTok's page to send the owner to. `state` is encrypted, so the callback can trust
     * who started the flow and for which organization, and it expires.
     */
    start(actor: AuthUser): { url: string } {
      const organizationId = requireOrgOwner(actor);
      const state: State = {
        provider: PROVIDER,
        organizationId,
        userId: actor.id,
        expiresAt: now() + STATE_LIFETIME_MS,
      };
      return { url: tiktokAuthorizationUrl(authorizationUrl, box.encrypt(JSON.stringify(state))) };
    },

    /**
     * Finishes what TikTok's redirect brought back. The redirect itself is a plain browser
     * navigation with no sign-in, so the public callback only passes it on (see
     * connectTicket.ts); this runs for the signed-in person, who must be the one the
     * encrypted state names. Never throws: the result is an outcome for the Connections page.
     */
    async complete(
      query: { authCode?: string; state?: string },
      actor: AuthUser,
    ): Promise<TikTokConnectOutcome> {
      const state = query.state ? readState(query.state) : null;
      if (!state) return 'failed';
      // Only the person who started the connection, signed in, can finish it: TikTok's
      // redirect proves nothing about whose browser it arrived in.
      if (actor.id !== state.userId) {
        logger.warn('A connection was not finished: somebody else started it');
        return 'failed';
      }
      if (!query.authCode) return 'denied';

      // They may have been removed, demoted or disabled while at TikTok.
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
        const grant = await client.exchangeCode(query.authCode);
        if (grant.advertiserIds.length === 0) {
          // Nothing AdNest could ever use; do not leave the grant standing at TikTok.
          await client.revoke(grant.accessToken).catch((error: unknown) => {
            logger.warn({ err: error }, 'Could not revoke a TikTok grant with no ad accounts');
          });
          return 'no_accounts';
        }
        const only = grant.advertiserIds.length === 1 ? grant.advertiserIds[0]! : null;
        const connection = await repos.connections.upsert(state.organizationId, {
          provider: PROVIDER,
          status: 'connected',
          // With several ad accounts none is chosen yet (nothing uses the choice so far).
          external_account_id: only,
          account_name: null,
          login_account_id: null,
          pending_account_ids: grant.advertiserIds,
          account_options: grant.advertiserIds.map((id) => ({ id, name: null, login_id: null })),
          // A refresh token is kept only if TikTok sent one (its long-term token has none).
          credentials_encrypted: box.encrypt(
            JSON.stringify({
              access_token: grant.accessToken,
              ...(grant.refreshToken ? { refresh_token: grant.refreshToken } : {}),
            }),
          ),
          connected_by: profile.id,
        });
        // The permissions, expiry and one row per ad account. The connection stands without
        // them (as before the database has the tables): they are details, not the grant.
        await accounts
          .saveGrant({
            organizationId: state.organizationId,
            connectionId: connection.id,
            userId: profile.id,
            grant,
          })
          .catch((error: unknown) => {
            logger.warn({ err: error }, 'Could not save the TikTok grant details');
          });
        await repos.auditLog.insert({
          organization_id: state.organizationId,
          actor_id: profile.id,
          action: 'connection.connected',
          target_type: 'connection',
          target_id: connection.id,
          metadata: { provider: PROVIDER, accounts: grant.advertiserIds.length },
        });
        return 'connected';
      } catch (error) {
        logger.warn({ err: error }, 'Connecting TikTok failed');
        return 'failed';
      }
    },

    /** Unlinks TikTok: withdraws the token at TikTok and deletes the stored one. */
    async disconnect(actor: AuthUser): Promise<void> {
      const organizationId = requireOrgOwner(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) throw conflict('TikTok is not connected');

      const stored = await repos.connections.getCredentials(connection.id);
      if (stored) {
        try {
          const { access_token } = JSON.parse(box.decrypt(stored)) as { access_token?: string };
          if (access_token) await client.revoke(access_token);
        } catch (error) {
          // Our copy is deleted either way; access can also be removed in TikTok Ads Manager.
          logger.warn({ err: error }, 'Could not revoke the TikTok grant while disconnecting');
        }
      }

      // The database removes these with the connection; done here too so nothing depends on it.
      await accounts.forget(connection.id).catch((error: unknown) => {
        logger.warn({ err: error }, 'Could not remove the TikTok grant details');
      });
      await repos.connections.delete(connection.id);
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

export type TikTokConnectService = ReturnType<typeof createTikTokConnectService>;
