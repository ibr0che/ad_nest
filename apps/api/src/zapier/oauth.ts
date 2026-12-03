import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import {
  OAUTH_ACCESS_TOKEN_SECONDS,
  OAUTH_CODE_SECONDS,
  OAUTH_REFRESH_GRACE_SECONDS,
  ZAPIER_SCOPES,
  oauthRevokeRequestSchema,
  oauthTokenRequestSchema,
  type OAuthAuthorizeRequest,
  type OAuthConsent,
  type OAuthDecisionInput,
  type OAuthDecisionResult,
  type OAuthError,
  type OAuthTokenResponse,
  type ZapierScope,
} from '@adnest/shared';
import { badRequest, conflict } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { Repositories, StoredOAuthGrant } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import {
  generateAccessToken,
  generateAuthorizationCode,
  generateRefreshToken,
  hashSecret,
  looksLikeAccessToken,
  looksLikeAuthorizationCode,
  looksLikeRefreshToken,
  pkceChallenge,
  sameSecret,
} from './tokens';

/**
 * The one OAuth client AdNest lets in, from the server's environment
 * (ZAPIER_OAUTH_CLIENT_ID, _CLIENT_SECRET, _REDIRECT_URIS). Absent: nothing can connect.
 */
export type ZapierOAuthConfig = {
  clientId: string;
  clientSecret: string;
  /** The only addresses a browser is ever sent back to, compared as exact text. */
  redirectUris: string[];
};

/** What people see as the tool being let in. */
export const OAUTH_CLIENT_NAME = 'Zapier';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A refusal of /oauth/token or /oauth/revoke, answered in RFC 6749's shape (section 5.2). */
export class OAuthProblem extends Error {
  constructor(
    public readonly error: OAuthError['error'],
    description: string,
  ) {
    super(description);
    this.name = 'OAuthProblem';
  }
  /** A wrong client is 401; every other refusal is 400. */
  get status(): 400 | 401 {
    return this.error === 'invalid_client' ? 401 : 400;
  }
}

const invalidGrant = (description: string) => new OAuthProblem('invalid_grant', description);
const BAD_CODE = 'The authorization code is wrong, expired or was already used';
const BAD_REFRESH_TOKEN = 'The refresh token is wrong or its connection was ended';

const isScope = (value: string): value is ZapierScope =>
  (ZAPIER_SCOPES as readonly string[]).includes(value);

const fields = (body: unknown): Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};

/**
 * The client id and secret a request carries: HTTP Basic when present (each part
 * form-encoded, RFC 6749 section 2.3.1), otherwise the body's `client_id` / `client_secret`.
 */
export function readClientCredentials(
  authorization: string | undefined,
  body: unknown,
): { id: string; secret: string } | null {
  const [scheme, value, ...rest] = (authorization ?? '').trim().split(/\s+/);
  if (scheme?.toLowerCase() === 'basic') {
    if (!value || rest.length > 0) return null;
    const decoded = Buffer.from(value, 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    if (colon < 0) return null;
    const part = (text: string) => {
      try {
        return decodeURIComponent(text.replace(/\+/g, ' '));
      } catch {
        return text;
      }
    };
    return { id: part(decoded.slice(0, colon)), secret: part(decoded.slice(colon + 1)) };
  }
  const { client_id: id, client_secret: secret } = fields(body);
  return typeof id === 'string' && typeof secret === 'string' ? { id, secret } : null;
}

type Deps = {
  /** Absent: OAuth is not set up on this server and every request is refused. */
  config?: ZapierOAuthConfig;
  logger: Pick<Logger, 'info' | 'warn'>;
  now?: () => number;
};

/**
 * AdNest as an OAuth 2.0 authorization server for one client, Zapier (authorization code,
 * with refresh tokens; the flow is described in packages/shared/src/schemas/zapier.ts).
 *
 * A connection (grant) is made when Zapier exchanges the code, not when the owner presses
 * Allow: a code nobody exchanges leaves nothing behind that shows as connected. The owner's
 * decision is audited when it is made. Codes, tokens, their hashes and the client secret
 * are never logged, audited or returned anywhere but the one answer that hands them over.
 */
export function createOAuthService(
  repos: Pick<
    Repositories,
    'oauthGrants' | 'oauthCodes' | 'oauthTokens' | 'organizations' | 'auditLog'
  >,
  { config, logger, now = Date.now }: Deps,
) {
  const iso = (ms: number) => new Date(ms).toISOString();

  /**
   * What is being asked, checked against the registered client. Throws a 400 in AdNest's
   * own shape: the browser must never be sent to an address that is not registered.
   */
  function checked(input: OAuthAuthorizeRequest): { scopes: ZapierScope[]; redirect: URL } {
    if (!config) throw conflict('Connecting other tools is not set up on this server');
    if (!sameSecret(input.client_id, config.clientId)) {
      throw badRequest('client_id: this is not a tool AdNest knows');
    }
    if (!config.redirectUris.includes(input.redirect_uri) || !URL.canParse(input.redirect_uri)) {
      throw badRequest('redirect_uri: this address is not registered for the tool');
    }
    if (input.code_challenge !== undefined && input.code_challenge_method !== 'S256') {
      throw badRequest('code_challenge_method: must be S256 when a code_challenge is sent');
    }
    const asked = (input.scope ?? ZAPIER_SCOPES.join(' ')).split(/\s+/).filter(Boolean);
    if (asked.length === 0 || !asked.every(isScope)) {
      throw badRequest(`scope: only ${ZAPIER_SCOPES.join(' and ')} can be asked for`);
    }
    return {
      scopes: ZAPIER_SCOPES.filter((scope) => asked.includes(scope)),
      redirect: new URL(input.redirect_uri),
    };
  }

  /** Ends connections that were just marked ended: their tokens are removed at once. */
  async function dropTokens(grantIds: string[]): Promise<void> {
    await repos.oauthTokens.deleteByGrants(grantIds);
  }

  /** Ends one connection without a person asking (Zapier revoked it, or a value was reused). */
  async function endWithoutPerson(grant: { organization_id: string; id: string }, why: string) {
    const ended = await repos.oauthGrants.revoke(grant.organization_id, grant.id, null, iso(now()));
    await dropTokens([grant.id]);
    if (ended) {
      logger.warn(
        { organizationId: grant.organization_id, grantId: grant.id },
        `A Zapier connection was ended: ${why}`,
      );
    }
  }

  /** A new access token and refresh token for a connection. Only their hashes are stored. */
  async function issue(grant: StoredOAuthGrant): Promise<OAuthTokenResponse> {
    const access = generateAccessToken();
    const refresh = generateRefreshToken();
    await repos.oauthTokens.create([
      {
        grant_id: grant.id,
        kind: 'access',
        token_hash: access.hash,
        expires_at: iso(now() + OAUTH_ACCESS_TOKEN_SECONDS * 1000),
      },
      { grant_id: grant.id, kind: 'refresh', token_hash: refresh.hash, expires_at: null },
    ]);
    return {
      access_token: access.value,
      token_type: 'Bearer',
      expires_in: OAUTH_ACCESS_TOKEN_SECONDS,
      refresh_token: refresh.value,
      scope: grant.scopes.join(' '),
    };
  }

  /** The registered client, or `invalid_client`. Both parts are always compared. */
  function requireClient(authorization: string | undefined, body: unknown): ZapierOAuthConfig {
    if (!config) {
      throw new OAuthProblem('invalid_client', 'OAuth is not set up on this server');
    }
    const sent = readClientCredentials(authorization, body);
    const idMatches = sameSecret(sent?.id ?? '', config.clientId);
    const secretMatches = sameSecret(sent?.secret ?? '', config.clientSecret);
    if (!sent || !idMatches || !secretMatches) {
      throw new OAuthProblem('invalid_client', 'The client id or secret is wrong');
    }
    // With Basic, a different client named in the body is a mistake worth refusing.
    const { client_id: named } = fields(body);
    if (typeof named === 'string' && named !== '' && !sameSecret(named, config.clientId)) {
      throw new OAuthProblem('invalid_client', 'The client id or secret is wrong');
    }
    return config;
  }

  async function exchangeCode(
    client: ZapierOAuthConfig,
    input: { code: string; redirect_uri: string; code_verifier?: string },
  ): Promise<OAuthTokenResponse> {
    if (!looksLikeAuthorizationCode(input.code)) throw invalidGrant(BAD_CODE);
    const codeHash = hashSecret(input.code);
    const stored = await repos.oauthCodes.findByHash(codeHash);
    if (!stored) throw invalidGrant(BAD_CODE);
    if (stored.used_at !== null) {
      // A code that comes a second time may have been stolen: what it made is ended.
      if (stored.grant_id) {
        await endWithoutPerson(
          { organization_id: stored.organization_id, id: stored.grant_id },
          'its authorization code was used a second time',
        );
      }
      throw invalidGrant(BAD_CODE);
    }
    const nowMs = now();
    if (Date.parse(stored.expires_at) <= nowMs) throw invalidGrant(BAD_CODE);
    if (stored.client_id !== client.clientId) throw invalidGrant(BAD_CODE);
    if (stored.redirect_uri !== input.redirect_uri) {
      throw invalidGrant('redirect_uri is not the one the code was given for');
    }
    if (stored.code_challenge !== null) {
      if (
        input.code_verifier === undefined ||
        !sameSecret(pkceChallenge(input.code_verifier), stored.code_challenge)
      ) {
        throw invalidGrant('code_verifier is missing or does not match');
      }
    } else if (input.code_verifier !== undefined) {
      throw invalidGrant('code_verifier was sent for a code that has no code_challenge');
    }

    // Everything matches: take the code. Exactly one caller gets it, and the code records
    // the connection it is about to make so that a later second use can end it.
    const grantId = randomUUID();
    if (!(await repos.oauthCodes.consume(codeHash, grantId, iso(nowMs)))) {
      const taken = await repos.oauthCodes.findByHash(codeHash);
      if (taken?.grant_id) {
        await endWithoutPerson(
          { organization_id: taken.organization_id, id: taken.grant_id },
          'its authorization code was used a second time',
        );
      }
      throw invalidGrant(BAD_CODE);
    }
    const grant = await repos.oauthGrants.create({
      id: grantId,
      organization_id: stored.organization_id,
      client_id: stored.client_id,
      authorized_by: stored.user_id,
      scopes: stored.scopes,
    });
    logger.info(
      { organizationId: grant.organization_id, grantId: grant.id },
      'Zapier connected (authorization code exchanged)',
    );
    return issue(grant);
  }

  async function refresh(
    client: ZapierOAuthConfig,
    input: { refresh_token: string },
  ): Promise<OAuthTokenResponse> {
    if (!looksLikeRefreshToken(input.refresh_token)) throw invalidGrant(BAD_REFRESH_TOKEN);
    const token = await repos.oauthTokens.findByHash(hashSecret(input.refresh_token));
    if (!token || token.kind !== 'refresh') throw invalidGrant(BAD_REFRESH_TOKEN);
    const grant = await repos.oauthGrants.findById(token.grant_id);
    if (!grant || grant.revoked_at !== null || grant.client_id !== client.clientId) {
      throw invalidGrant(BAD_REFRESH_TOKEN);
    }
    const nowMs = now();
    if (token.superseded_at === null) {
      // Losing this to a refresh made at the same moment is fine: it is inside the grace time.
      await repos.oauthTokens.supersede(token.id, iso(nowMs));
    } else if (nowMs - Date.parse(token.superseded_at) > OAUTH_REFRESH_GRACE_SECONDS * 1000) {
      // An old refresh token long after its successor was handed out: somebody else may
      // hold a copy, so the whole connection ends and the owner connects again.
      await endWithoutPerson(grant, 'a refresh token was used again after it was replaced');
      throw invalidGrant(BAD_REFRESH_TOKEN);
    }
    // Housekeeping, never a reason to fail the refresh.
    await repos.oauthTokens.deleteExpired(grant.id, iso(nowMs)).catch((error: unknown) => {
      logger.warn({ err: error, grantId: grant.id }, 'Could not remove expired access tokens');
    });
    return issue(grant);
  }

  return {
    /** Whether this server lets Zapier connect at all. */
    available: config !== undefined,

    /** Any member: what the consent page shows. */
    async consent(user: AuthUser, input: OAuthAuthorizeRequest): Promise<OAuthConsent> {
      const organizationId = requireOrganizationId(user);
      const { scopes } = checked(input);
      const organization = await repos.organizations.findById(organizationId);
      return {
        client_name: OAUTH_CLIENT_NAME,
        organization_name: organization?.name ?? '',
        scopes,
        can_authorize: user.orgRole === 'owner',
      };
    },

    /**
     * The decision on the consent page. Anyone in the organization may deny; only an owner
     * may allow. Either way the browser goes to the registered address and nowhere else.
     */
    async decide(user: AuthUser, input: OAuthDecisionInput): Promise<OAuthDecisionResult> {
      const organizationId = requireOrganizationId(user);
      const { scopes, redirect } = checked(input);
      if (input.decision === 'deny') {
        redirect.searchParams.set('error', 'access_denied');
        if (input.state !== undefined) redirect.searchParams.set('state', input.state);
        return { redirect_to: redirect.toString() };
      }
      requireOrgOwner(user);

      const nowMs = now();
      const code = generateAuthorizationCode();
      await repos.oauthCodes.create({
        code_hash: code.hash,
        organization_id: organizationId,
        user_id: user.id,
        client_id: input.client_id,
        redirect_uri: input.redirect_uri,
        scopes,
        code_challenge: input.code_challenge ?? null,
        expires_at: iso(nowMs + OAUTH_CODE_SECONDS * 1000),
      });
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: user.id,
        action: 'zapier.connected',
        target_type: 'organization',
        target_id: organizationId,
        // Never the code, a token or the address with its state.
        metadata: { client: OAUTH_CLIENT_NAME, scopes },
      });
      // Housekeeping: codes that expired over a day ago are of no use to anyone.
      void repos.oauthCodes.deleteExpired(iso(nowMs - DAY_MS)).catch((error: unknown) => {
        logger.warn({ err: error }, 'Could not remove expired authorization codes');
      });

      redirect.searchParams.set('code', code.value);
      if (input.state !== undefined) redirect.searchParams.set('state', input.state);
      return { redirect_to: redirect.toString() };
    },

    /** POST /oauth/token. Throws `OAuthProblem` for every refusal. */
    async token(authorization: string | undefined, body: unknown): Promise<OAuthTokenResponse> {
      const client = requireClient(authorization, body);
      const grantType = fields(body).grant_type;
      if (typeof grantType !== 'string' || grantType === '') {
        throw new OAuthProblem('invalid_request', 'grant_type is required');
      }
      if (grantType !== 'authorization_code' && grantType !== 'refresh_token') {
        throw new OAuthProblem(
          'unsupported_grant_type',
          'Only authorization_code and refresh_token are supported',
        );
      }
      const parsed = oauthTokenRequestSchema.safeParse(body);
      if (!parsed.success) {
        // The names of what is wrong, never the values that were sent.
        const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
        throw new OAuthProblem(
          'invalid_request',
          `Missing or malformed: ${names.filter(Boolean).join(', ') || 'the request body'}`,
        );
      }
      return parsed.data.grant_type === 'authorization_code'
        ? exchangeCode(client, parsed.data)
        : refresh(client, parsed.data);
    },

    /**
     * POST /oauth/revoke (RFC 7009): an access or refresh token ends its whole connection.
     * A token that is unknown, already ended or of another client changes nothing and is
     * answered the same way.
     */
    async revoke(authorization: string | undefined, body: unknown): Promise<void> {
      const client = requireClient(authorization, body);
      const parsed = oauthRevokeRequestSchema.safeParse(body);
      if (!parsed.success) throw new OAuthProblem('invalid_request', 'token is required');
      const sent = parsed.data.token;
      if (!looksLikeAccessToken(sent) && !looksLikeRefreshToken(sent)) return;
      const token = await repos.oauthTokens.findByHash(hashSecret(sent));
      if (!token) return;
      const grant = await repos.oauthGrants.findById(token.grant_id);
      if (!grant || grant.revoked_at !== null || grant.client_id !== client.clientId) return;
      await endWithoutPerson(grant, 'Zapier revoked it');
    },

    /** Ends one connection for an owner. False when the organization has no such one. */
    async endGrant(organizationId: string, id: string, userId: string): Promise<boolean> {
      const ended = await repos.oauthGrants.revoke(organizationId, id, userId, iso(now()));
      if (ended) await dropTokens([id]);
      return ended;
    },

    /** Ends every connection of an organization for an owner. Returns how many. */
    async endAllGrants(organizationId: string, userId: string): Promise<number> {
      const ended = await repos.oauthGrants.revokeAll(organizationId, userId, iso(now()));
      await dropTokens(ended);
      return ended.length;
    },
  };
}

export type OAuthService = ReturnType<typeof createOAuthService>;
