import type { TikTokStatus } from '@adnest/shared';
import type { Logger } from 'pino';
import { requireOrganizationId } from '../lib/orgScope';
import { TikTokError, type TikTokGrant } from '../lib/tiktok';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const PROVIDER = 'tiktok_ads';
const MAX_ERROR_LENGTH = 300;

/**
 * What AdNest keeps about a TikTok grant beside the connection itself: what was approved,
 * when the tokens run out, each ad account's status and last successful sync, and what
 * TikTok's API last refused. The tokens are not here: they are encrypted in the connection.
 */
export function createTikTokAccountService(
  repos: Pick<Repositories, 'connections' | 'tiktokAccounts'>,
  { logger, now = Date.now }: { logger: Pick<Logger, 'warn'>; now?: () => number },
) {
  const at = () => new Date(now()).toISOString();
  const after = (secondsFromNow: number | null) =>
    secondsFromNow === null ? null : new Date(now() + secondsFromNow * 1000).toISOString();

  /** TikTok's own sentence and return code; anything else becomes a plain sentence. */
  function failureOf(error: unknown) {
    if (error instanceof TikTokError) {
      return {
        message: error.message.replace(/\s+/g, ' ').slice(0, MAX_ERROR_LENGTH),
        code: error.code ?? null,
        at: at(),
      };
    }
    // Other errors can carry request details; only TikTok's own words are kept.
    return { message: 'TikTok could not be reached. AdNest will try again.', code: null, at: at() };
  }

  return {
    /**
     * Records a grant TikTok just gave: who approved, the permissions, the expiry, and one
     * row per ad account. Called after the connection (with its encrypted tokens) is saved.
     */
    async saveGrant(input: {
      organizationId: string;
      connectionId: string;
      userId: string;
      grant: Pick<
        TikTokGrant,
        'advertiserIds' | 'scopes' | 'refreshToken' | 'expiresInSeconds' | 'refreshExpiresInSeconds'
      >;
    }): Promise<void> {
      await repos.tiktokAccounts.saveGrant(
        {
          connection_id: input.connectionId,
          organization_id: input.organizationId,
          granted_by: input.userId,
          scopes: input.grant.scopes,
          access_token_expires_at: after(input.grant.expiresInSeconds),
          has_refresh_token: input.grant.refreshToken !== null,
          refresh_token_expires_at:
            input.grant.refreshToken === null ? null : after(input.grant.refreshExpiresInSeconds),
        },
        input.grant.advertiserIds,
        at(),
      );
    },

    /** The caller's organization's TikTok grant and ad accounts. Any member may look. */
    async status(actor: AuthUser): Promise<TikTokStatus> {
      const organizationId = requireOrganizationId(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) return { connected: false, status: null, grant: null, accounts: [] };
      const [grant, accounts] = await Promise.all([
        repos.tiktokAccounts.findGrant(organizationId),
        repos.tiktokAccounts.listAccounts(organizationId),
      ]);
      return { connected: true, status: connection.status, grant, accounts };
    },

    /** Whether the access token has run out (never, for TikTok's long-term token). */
    async tokenExpired(organizationId: string): Promise<boolean> {
      const grant = await repos.tiktokAccounts.findGrant(organizationId);
      const expiresAt = grant?.access_token_expires_at;
      return expiresAt != null && Date.parse(expiresAt) <= now();
    },

    /** A sync of one ad account finished without an error. For the sync that will read TikTok. */
    async recordSynced(connectionId: string, advertiserId: string): Promise<void> {
      const when = at();
      await repos.tiktokAccounts.markSynced(connectionId, advertiserId, when);
      await repos.connections.markSynced(connectionId, when);
    },

    /**
     * TikTok's API refused something. With an advertiser id the ad account is marked as
     * failing; without one the error is kept on the grant. `tokenRejected` (TikTok said the
     * token no longer works) also marks the connection as needing to be connected again.
     * Never throws: recording an error must not hide the error itself.
     */
    async recordApiError(
      connectionId: string,
      advertiserId: string | null,
      error: unknown,
      options: { tokenRejected?: boolean } = {},
    ): Promise<void> {
      const failure = failureOf(error);
      try {
        if (advertiserId) {
          await repos.tiktokAccounts.recordAccountError(connectionId, advertiserId, failure);
        }
        if (!advertiserId || options.tokenRejected) {
          await repos.tiktokAccounts.recordGrantError(connectionId, failure);
        }
        if (options.tokenRejected) await repos.connections.setStatus(connectionId, 'error');
      } catch (recordError) {
        logger.warn({ err: recordError }, 'Could not record a TikTok API error');
      }
    },

    /** Removes what is kept about a connection's grant, before the connection goes. */
    async forget(connectionId: string): Promise<void> {
      await repos.tiktokAccounts.deleteByConnection(connectionId);
    },
  };
}

export type TikTokAccountService = ReturnType<typeof createTikTokAccountService>;
