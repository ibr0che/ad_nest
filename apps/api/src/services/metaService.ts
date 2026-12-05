import { randomBytes } from 'node:crypto';
import {
  ERROR_CODES,
  META_PERMISSIONS,
  type MetaAdAccount,
  type MetaCampaignsResponse,
  type MetaDataDeletionStatus,
  type MetaInsightRow,
  type MetaInsightsQuery,
  type MetaInsightsResponse,
  type MetaSelectAccountInput,
  type MetaStatus,
} from '@adnest/shared';
import type { Logger } from 'pino';
import { AppError, badRequest, conflict, notFound, rateLimited } from '../lib/errors';
import { MetaError, type MetaAdAccountRow, type MetaClient } from '../lib/meta';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { SecretBox } from '../lib/secretBox';
import type { Connection } from '@adnest/shared';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const PROVIDER = 'meta_ads';
const STATE_LIFETIME_MS = 10 * 60 * 1000;
const MAX_ERROR_LENGTH = 300;
/** Meta keeps insights for 37 months. */
const INSIGHTS_MONTHS_BACK = 37;

/** What the Connections page is told after the round trip to Meta. */
export type MetaConnectOutcome =
  'connected' | 'choose_account' | 'denied' | 'missing_permissions' | 'no_accounts' | 'failed';

export type MetaDeps = {
  client: Pick<
    MetaClient,
    | 'dialogUrl'
    | 'exchangeCode'
    | 'exchangeLongLived'
    | 'permissions'
    | 'adAccounts'
    | 'adAccount'
    | 'campaigns'
    | 'insights'
    | 'revoke'
    | 'me'
    | 'parseSignedRequest'
  >;
  box: SecretBox;
  /** The callback address registered on the Meta app (META_REDIRECT_URI). */
  redirectUri: string;
  /** The Facebook Login for Business configuration id (META_LOGIN_CONFIG_ID). */
  configId: string;
  logger: Pick<Logger, 'warn'>;
  now?: () => number;
};

type State = {
  provider: typeof PROVIDER;
  organizationId: string;
  userId: string;
  expiresAt: number;
};

/** Meta's account_status numbers, from the ad account reference (2026-12-04). */
const ACCOUNT_STATUS_LABELS: Record<number, string> = {
  1: 'Active',
  2: 'Disabled',
  3: 'Unsettled',
  7: 'Pending risk review',
  8: 'Pending settlement',
  9: 'In grace period',
  100: 'Pending closure',
  101: 'Closed',
};
const ACTIVE = 1;
const statusLabel = (status: number | null) =>
  status === null ? 'Unknown' : (ACCOUNT_STATUS_LABELS[status] ?? `Status ${status}`);

const metaError = (status: number, code: keyof typeof ERROR_CODES, message: string) =>
  new AppError(status, ERROR_CODES[code], message);

const TOKEN_EXPIRED = () =>
  metaError(
    409,
    'metaTokenExpired',
    'Your Meta sign-in has expired or was withdrawn. An owner needs to connect Meta again.',
  );
const PERMISSION_MISSING = (missing: string[]) =>
  metaError(
    403,
    'metaPermissionMissing',
    `Meta has not given AdNest the permission it needs${missing.length > 0 ? ` (${missing.join(', ')})` : ''}. An owner needs to connect Meta again and allow AdNest to read the ads.`,
  );
const ACCOUNT_UNAVAILABLE = (why: string) => metaError(409, 'metaAccountUnavailable', why);

/** "5339.5" (Meta's spend, in the currency's main unit) as micros, without floating point. */
export function decimalToMicros(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{1,12}(\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0').slice(0, 6));
}

const wholeNumber = (value: unknown): number | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};
const decimal = (value: unknown): number | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const stringOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

export function insightRow(raw: Record<string, unknown>): MetaInsightRow {
  const actions = Array.isArray(raw.actions) ? raw.actions : [];
  return {
    campaign_id: stringOrNull(raw.campaign_id),
    campaign_name: stringOrNull(raw.campaign_name),
    date_start: stringOrNull(raw.date_start),
    date_stop: stringOrNull(raw.date_stop),
    spend_micros: decimalToMicros(raw.spend),
    impressions: wholeNumber(raw.impressions),
    clicks: wholeNumber(raw.clicks),
    ctr: decimal(raw.ctr),
    cpc: decimal(raw.cpc),
    actions: actions.flatMap((action: unknown) => {
      if (typeof action !== 'object' || action === null) return [];
      const { action_type, value } = action as { action_type?: unknown; value?: unknown };
      const amount = decimal(value);
      return typeof action_type === 'string' && amount !== null
        ? [{ action_type, value: amount }]
        : [];
    }),
  };
}

/**
 * Meta (Facebook / Instagram) ads, read only. The owner is sent to Meta's Login for Business
 * dialog -> approves -> Meta redirects to the callback with a code -> the code becomes a
 * long-lived user token (about 60 days), stored encrypted in the connection. The owner
 * picks one ad account; campaigns and figures are read live from it. Nothing is changed in
 * Meta: changes are not built (they will go through the approval list).
 */
export function createMetaService(
  repos: Pick<
    Repositories,
    'connections' | 'profiles' | 'auditLog' | 'metaGrants' | 'metaDataDeletions'
  >,
  deps: MetaDeps | null,
  { logger, now = Date.now }: { logger: Pick<Logger, 'warn'>; now?: () => number },
) {
  const at = () => new Date(now()).toISOString();

  function configured(): MetaDeps {
    if (!deps) throw conflict('Connecting Meta is not set up on this server');
    return deps;
  }

  function readState(raw: string): State | null {
    try {
      const state = JSON.parse(configured().box.decrypt(raw)) as Partial<State>;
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

  /** Keeps what Meta refused on the grant; a refused token marks the connection as failing. */
  async function record(connectionId: string, error: MetaError): Promise<void> {
    try {
      await repos.metaGrants.recordError(connectionId, {
        message:
          error.kind === 'token'
            ? 'Meta no longer accepts the sign-in. Connect Meta again.'
            : error.message.replace(/\s+/g, ' ').slice(0, MAX_ERROR_LENGTH),
        code: error.code ?? null,
        at: at(),
      });
      if (error.kind === 'token') await repos.connections.setStatus(connectionId, 'error');
    } catch (recordError) {
      logger.warn({ err: recordError }, 'Could not record a Meta API error');
    }
  }

  type Session = { organizationId: string; connection: Connection; token: string };

  /**
   * Turns a Meta refusal into an error that says what to do. A permission refusal on an ad
   * account is either a missing permission or an account the sign-in no longer reaches;
   * Meta's code does not tell them apart, so the granted permissions are read to decide.
   */
  async function refused(session: Session, error: unknown, onAccount: boolean): Promise<never> {
    if (!(error instanceof MetaError)) throw error;
    logger.warn({ err: error }, 'Meta refused a request');
    await record(session.connection.id, error);
    switch (error.kind) {
      case 'token':
        throw TOKEN_EXPIRED();
      case 'rate_limited':
        throw rateLimited('Meta is limiting requests right now. Try again in a few minutes.');
      case 'permission': {
        const granted = await configured()
          .client.permissions(session.token)
          .then((p) => p.granted)
          .catch(() => null);
        const missing = granted ? META_PERMISSIONS.filter((p) => !granted.includes(p)) : [];
        if (onAccount && granted && missing.length === 0) {
          throw ACCOUNT_UNAVAILABLE(
            'This Meta sign-in no longer has access to the chosen ad account. Choose another ad account, or ask its admin in Meta Business Manager for access.',
          );
        }
        throw PERMISSION_MISSING(missing);
      }
      case 'invalid':
        if (onAccount) {
          throw ACCOUNT_UNAVAILABLE(
            'Meta says the chosen ad account is not available to this sign-in. Choose another ad account.',
          );
        }
        throw metaError(502, 'metaApiFailed', 'Meta did not accept the request. Try again later.');
      default:
        throw metaError(
          502,
          'metaApiFailed',
          'Meta could not be reached or did not answer as expected. Try again in a minute.',
        );
    }
  }

  /** The organization's Meta connection and its token, refusing early when it ran out. */
  async function session(actor: AuthUser, ownersOnly: boolean): Promise<Session> {
    const organizationId = ownersOnly ? requireOrgOwner(actor) : requireOrganizationId(actor);
    const { box } = configured();
    const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
    if (!connection) throw conflict('Meta is not connected');
    const grant = await repos.metaGrants.find(organizationId);
    const expiresAt = grant?.access_token_expires_at;
    if (expiresAt && Date.parse(expiresAt) <= now()) {
      if (connection.status !== 'error') {
        await repos.connections.setStatus(connection.id, 'error').catch(() => undefined);
      }
      throw TOKEN_EXPIRED();
    }
    const stored = await repos.connections.getCredentials(connection.id);
    let token: string | undefined;
    try {
      token = stored
        ? (JSON.parse(box.decrypt(stored)) as { access_token?: string }).access_token
        : undefined;
    } catch {
      token = undefined;
    }
    if (!token) throw TOKEN_EXPIRED();
    return { organizationId, connection, token };
  }

  function chosenAccount(connection: Connection): string {
    if (!connection.external_account_id) {
      throw ACCOUNT_UNAVAILABLE(
        'No Meta ad account is chosen yet. An owner can choose one on Connections.',
      );
    }
    return connection.external_account_id;
  }

  async function readSucceeded(connectionId: string): Promise<void> {
    const when = at();
    await repos.connections.markSynced(connectionId, when);
    await repos.metaGrants.clearError(connectionId, when).catch(() => undefined);
  }

  function toAccount(row: MetaAdAccountRow, selectedId: string | null): MetaAdAccount {
    return {
      id: row.accountId,
      name: row.name,
      currency: row.currency,
      timezone_name: row.timezoneName,
      account_status: row.accountStatus,
      status_label: statusLabel(row.accountStatus),
      usable: row.accountStatus === ACTIVE,
      selected: row.accountId === selectedId,
    };
  }

  /** Meta's time_range from the query, checked against what Meta keeps. */
  function timeRange(query: MetaInsightsQuery): { since: string; until: string } | undefined {
    if (!query.since || !query.until) return undefined;
    const since = Date.parse(`${query.since}T00:00:00Z`);
    const until = Date.parse(`${query.until}T00:00:00Z`);
    if (Number.isNaN(since) || Number.isNaN(until))
      throw badRequest('Use real dates as YYYY-MM-DD');
    if (since > until) throw badRequest('since must not be after until');
    const today = new Date(now());
    if (until > Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1)) {
      throw badRequest('until must not be in the future');
    }
    const earliest = new Date(now());
    earliest.setUTCMonth(earliest.getUTCMonth() - INSIGHTS_MONTHS_BACK);
    if (since < earliest.getTime()) {
      throw badRequest(
        `Meta keeps figures for ${INSIGHTS_MONTHS_BACK} months; choose a later since`,
      );
    }
    return { since: query.since, until: query.until };
  }

  const service = {
    /** Meta's login dialog for this owner. `state` is encrypted and expires. */
    start(actor: AuthUser): { url: string } {
      const organizationId = requireOrgOwner(actor);
      const { client, box, redirectUri, configId } = configured();
      const state: State = {
        provider: PROVIDER,
        organizationId,
        userId: actor.id,
        expiresAt: now() + STATE_LIFETIME_MS,
      };
      return {
        url: client.dialogUrl({ redirectUri, configId, state: box.encrypt(JSON.stringify(state)) }),
      };
    },

    /**
     * Finishes what Meta's redirect brought back. The redirect itself is a plain browser
     * navigation with no sign-in, so the public callback only passes it on (see
     * connectTicket.ts); this runs for the signed-in person, who must be the one the
     * encrypted state names. Never throws: the result is an outcome for the page.
     */
    async complete(
      query: { code?: string; state?: string; error?: string },
      actor: AuthUser,
    ): Promise<MetaConnectOutcome> {
      if (!deps) return 'failed';
      const state = query.state ? readState(query.state) : null;
      if (!state) return 'failed';
      // Only the person who started the connection, signed in, can finish it: Meta's
      // redirect proves nothing about whose browser it arrived in.
      if (actor.id !== state.userId) {
        logger.warn('A connection was not finished: somebody else started it');
        return 'failed';
      }
      if (query.error || !query.code) return 'denied';

      // They may have been removed, demoted or disabled while at Meta.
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

      const { client, box, redirectUri } = deps;
      try {
        const short = await client.exchangeCode(query.code, redirectUri);
        const token = await client.exchangeLongLived(short.accessToken);
        const permissions = await client.permissions(token.accessToken);
        const missing = META_PERMISSIONS.filter((p) => !permissions.granted.includes(p));
        if (missing.length > 0) {
          // Nothing is kept, so do not leave the partial access standing at Meta.
          await client.revoke(token.accessToken).catch((error: unknown) => {
            logger.warn({ err: error }, 'Could not withdraw a Meta grant missing a permission');
          });
          return 'missing_permissions';
        }
        // Kept so a data deletion request from Meta can find what this sign-in connected.
        const metaUser = await client.me(token.accessToken);

        const accounts = await client.adAccounts(token.accessToken);
        if (accounts.length === 0) {
          // Nothing AdNest could use; do not leave the access standing at Meta.
          await client.revoke(token.accessToken).catch((error: unknown) => {
            logger.warn({ err: error }, 'Could not withdraw a Meta grant with no ad accounts');
          });
          return 'no_accounts';
        }

        // Connecting again keeps the chosen account while it is still reachable and active;
        // otherwise the only active account is chosen, or the owner picks one.
        const earlier = await repos.connections.findByProvider(state.organizationId, PROVIDER);
        const active = accounts.filter((a) => a.accountStatus === ACTIVE);
        const kept = active.find((a) => a.accountId === earlier?.external_account_id);
        const chosen = kept ?? (active.length === 1 && accounts.length === 1 ? active[0]! : null);

        const connection = await repos.connections.upsert(state.organizationId, {
          provider: PROVIDER,
          status: 'connected',
          external_account_id: chosen?.accountId ?? null,
          account_name: chosen?.name ?? null,
          login_account_id: null,
          pending_account_ids: accounts.map((a) => a.accountId),
          account_options: accounts.map((a) => ({ id: a.accountId, name: a.name, login_id: null })),
          credentials_encrypted: box.encrypt(JSON.stringify({ access_token: token.accessToken })),
          connected_by: profile.id,
        });
        await repos.metaGrants.save(
          {
            connection_id: connection.id,
            organization_id: state.organizationId,
            granted_by: profile.id,
            meta_user_id: metaUser.id,
            granted_scopes: permissions.granted,
            declined_scopes: permissions.declined,
            access_token_expires_at:
              token.expiresInSeconds === null
                ? null
                : new Date(now() + token.expiresInSeconds * 1000).toISOString(),
          },
          at(),
        );
        await repos.auditLog.insert({
          organization_id: state.organizationId,
          actor_id: profile.id,
          action: 'connection.connected',
          target_type: 'connection',
          target_id: connection.id,
          metadata: { provider: PROVIDER, accounts: accounts.length },
        });
        return chosen ? 'connected' : 'choose_account';
      } catch (error) {
        logger.warn({ err: error }, 'Connecting Meta failed');
        return 'failed';
      }
    },

    /** The organization's Meta connection, for any member. Never a token. */
    async status(actor: AuthUser): Promise<MetaStatus> {
      const organizationId = requireOrganizationId(actor);
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) {
        return {
          connected: false,
          status: null,
          ad_account_id: null,
          account_name: null,
          account_count: 0,
          token_expires_at: null,
          token_expired: false,
          missing_permissions: [],
          last_synced_at: null,
          last_error: null,
          last_error_at: null,
        };
      }
      const grant = await repos.metaGrants.find(organizationId);
      const expiresAt = grant?.access_token_expires_at ?? null;
      return {
        connected: true,
        status: connection.status,
        ad_account_id: connection.external_account_id,
        account_name: connection.account_name,
        account_count: connection.pending_account_ids.length,
        token_expires_at: expiresAt,
        token_expired: expiresAt !== null && Date.parse(expiresAt) <= now(),
        missing_permissions: grant
          ? META_PERMISSIONS.filter((p) => !grant.granted_scopes.includes(p))
          : [],
        last_synced_at: connection.last_synced_at,
        last_error: grant?.last_error ?? null,
        last_error_at: grant?.last_error_at ?? null,
      };
    },

    /** Every ad account the owner's Meta sign-in reaches, read live. */
    async listAccounts(actor: AuthUser): Promise<MetaAdAccount[]> {
      const current = await session(actor, true);
      try {
        const accounts = await configured().client.adAccounts(current.token);
        return accounts.map((a) => toAccount(a, current.connection.external_account_id));
      } catch (error) {
        return refused(current, error, false);
      }
    },

    /** Chooses the ad account AdNest reads; it must be reachable and active at Meta. */
    async selectAccount(actor: AuthUser, input: MetaSelectAccountInput): Promise<MetaStatus> {
      const current = await session(actor, true);
      let accounts: MetaAdAccountRow[];
      try {
        accounts = await configured().client.adAccounts(current.token);
      } catch (error) {
        return refused(current, error, false);
      }
      const account = accounts.find((a) => a.accountId === input.ad_account_id);
      if (!account) {
        throw ACCOUNT_UNAVAILABLE(
          'That ad account is not reachable with this Meta sign-in. Choose one from the list, or connect Meta again with an account that can reach it.',
        );
      }
      if (account.accountStatus !== ACTIVE) {
        throw ACCOUNT_UNAVAILABLE(
          `That ad account is "${statusLabel(account.accountStatus)}" at Meta, so it cannot be chosen. Choose an active account.`,
        );
      }
      await repos.connections.setAccount(current.connection.id, {
        external_account_id: account.accountId,
        account_name: account.name,
        login_account_id: null,
      });
      await repos.auditLog.insert({
        organization_id: current.organizationId,
        actor_id: actor.id,
        action: 'connection.account_selected',
        target_type: 'connection',
        target_id: current.connection.id,
        metadata: { provider: PROVIDER, account: account.accountId },
      });
      return service.status(actor);
    },

    /** The chosen account's campaigns that are not archived or deleted, read live. */
    async campaigns(actor: AuthUser): Promise<MetaCampaignsResponse> {
      const current = await session(actor, false);
      const accountId = chosenAccount(current.connection);
      const { client } = configured();
      try {
        const account = await client.adAccount(current.token, accountId);
        const campaigns = await client.campaigns(current.token, accountId);
        await readSucceeded(current.connection.id);
        return { ad_account_id: accountId, currency: account.currency, data: campaigns };
      } catch (error) {
        return refused(current, error, true);
      }
    },

    /** The chosen account's figures, read live from Meta's insights. */
    async insights(actor: AuthUser, query: MetaInsightsQuery): Promise<MetaInsightsResponse> {
      const range = timeRange(query);
      const current = await session(actor, false);
      const accountId = chosenAccount(current.connection);
      const { client } = configured();
      try {
        const account = await client.adAccount(current.token, accountId);
        const rows = await client.insights(current.token, accountId, {
          level: query.level,
          datePreset: range ? undefined : (query.date_preset ?? 'last_30d'),
          timeRange: range,
          daily: query.daily === 'true',
        });
        await readSucceeded(current.connection.id);
        return { ad_account_id: accountId, currency: account.currency, data: rows.map(insightRow) };
      } catch (error) {
        return refused(current, error, true);
      }
    },

    /**
     * Meta's data deletion request callback: a person removed AdNest in Facebook and asked
     * for their data to be deleted. Every Meta connection that person's sign-in made (in any
     * organization) is deleted with its token, ad account list and grant details; nothing is
     * kept about the person. Automatic work: logged by the route, not audited. Answers what
     * Meta expects: a status address and a confirmation code.
     */
    async deleteForMetaUser(
      signedRequest: unknown,
      statusUrl: (confirmationCode: string) => string,
    ): Promise<{ url: string; confirmation_code: string; connections_deleted: number }> {
      const { client } = configured();
      const request = client.parseSignedRequest(signedRequest, now());
      if (!request) throw badRequest('The signed request is missing or not signed by this app');

      const grants = await repos.metaGrants.findByMetaUserId(request.userId);
      let deleted = 0;
      for (const grant of grants) {
        // The connection (with its token) goes first. If that fails, the grant row is still
        // there, so Meta's retry finds the connection again instead of reporting it done.
        const connection = await repos.connections.findByProvider(grant.organization_id, PROVIDER);
        if (connection && connection.id === grant.connection_id) {
          await repos.connections.delete(connection.id);
          deleted += 1;
        }
        // The database removes this with the connection; done here too so nothing depends on it.
        await repos.metaGrants.deleteByConnection(grant.connection_id);
      }

      const confirmationCode = randomBytes(10).toString('hex').toUpperCase();
      const when = at();
      await repos.metaDataDeletions.insert({
        confirmation_code: confirmationCode,
        status: 'completed',
        connections_deleted: deleted,
        requested_at: when,
        completed_at: when,
      });
      return {
        url: statusUrl(confirmationCode),
        confirmation_code: confirmationCode,
        connections_deleted: deleted,
      };
    },

    /** A data deletion request's status, for the public status page. Nothing about the person. */
    async deletionStatus(confirmationCode: string): Promise<MetaDataDeletionStatus> {
      const code = confirmationCode.trim().toUpperCase();
      const found = /^[A-Z0-9]{8,64}$/.test(code) ? await repos.metaDataDeletions.find(code) : null;
      if (!found) throw notFound('No data deletion request has that confirmation code');
      return {
        confirmation_code: found.confirmation_code,
        status: found.status,
        requested_at: found.requested_at,
        completed_at: found.completed_at,
      };
    },

    /** Unlinks Meta: withdraws the access at Meta and deletes the stored token. */
    async disconnect(actor: AuthUser): Promise<void> {
      const organizationId = requireOrgOwner(actor);
      const { client, box } = configured();
      const connection = await repos.connections.findByProvider(organizationId, PROVIDER);
      if (!connection) throw conflict('Meta is not connected');

      const stored = await repos.connections.getCredentials(connection.id);
      if (stored) {
        try {
          const { access_token } = JSON.parse(box.decrypt(stored)) as { access_token?: string };
          if (access_token) await client.revoke(access_token);
        } catch (error) {
          // Our copy is deleted either way; access can also be removed in Meta's settings.
          logger.warn({ err: error }, 'Could not withdraw the Meta grant while disconnecting');
        }
      }
      await repos.metaGrants.deleteByConnection(connection.id).catch((error: unknown) => {
        logger.warn({ err: error }, 'Could not remove the Meta grant details');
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
  return service;
}

export type MetaService = ReturnType<typeof createMetaService>;
