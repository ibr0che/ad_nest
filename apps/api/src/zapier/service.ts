import type { Logger } from 'pino';
import {
  ZAPIER_SCOPES,
  type AccountAudit,
  type ApprovalRequest,
  type ExternalEventPage,
  type ExternalEventSummary,
  type InboundEventInput,
  type InboundEventResult,
  type OAuthGrant,
  type OutboundEvent,
  type OutboundEventType,
  type PaginationQuery,
  type ZapierMe,
  type ZapierScope,
  type ZapierStatus,
} from '@adnest/shared';
import { notFound } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';
import type { ApiPrincipal } from './auth';
import { normalizeEvent } from './normalize';
import { OAUTH_CLIENT_NAME, type OAuthService } from './oauth';
import {
  alertEvents,
  APPLIED_KINDS,
  appliedEvents,
  OUTBOUND_LIMIT,
  recommendationEvents,
  type RequestAttempt,
} from './outbound';
import { SUMMARY_DAYS, summarizeEvents } from './summary';

const DAY_MS = 24 * 60 * 60 * 1000;
/** The API lists at most this many rows a page. */
const PAGE_SIZE = 100;
/** How many decided requests are looked through for applied changes, newest first. */
const DECIDED_SCANNED = 300;

export type ZapierDeps = {
  /** The account audit of one organization (the same one the Overview shows). */
  audit: (organizationId: string) => Promise<AccountAudit>;
  /** The web app's address, for the links in what AdNest tells other tools. */
  webOrigin: string;
  /** The connections themselves: whether Zapier can connect, and ending them. */
  oauth: Pick<OAuthService, 'available' | 'endGrant' | 'endAllGrants'>;
  logger: Pick<Logger, 'info' | 'warn'>;
  now?: () => number;
};

const isScope = (value: string): value is ZapierScope =>
  (ZAPIER_SCOPES as readonly string[]).includes(value);

/**
 * Zapier: the connections owners allowed, events other tools send in, and what AdNest tells
 * other tools. The organization always comes from the caller's profile or from the access
 * token's connection, never from a request. Nothing here applies, approves or changes anything in Google Ads or
 * Shopify. Open to every plan (the owner's decision).
 */
export function createZapierService(
  repos: Pick<
    Repositories,
    | 'oauthGrants'
    | 'profiles'
    | 'externalEvents'
    | 'campaigns'
    | 'organizations'
    | 'auditLog'
    | 'approvals'
    | 'changeActions'
  >,
  { audit, webOrigin, oauth, logger, now = Date.now }: ZapierDeps,
) {
  /** What arrived in the last 30 days, by type and currency. Also given to the AI. */
  async function summaryFor(organizationId: string): Promise<ExternalEventSummary> {
    const since = new Date(now() - SUMMARY_DAYS * DAY_MS).toISOString();
    return summarizeEvents(
      await repos.externalEvents.listSince(organizationId, since),
      SUMMARY_DAYS,
    );
  }

  /** Approved requests of one kind with a successful apply attempt, newest first. */
  async function applied(
    organizationId: string,
    type: keyof typeof APPLIED_KINDS,
  ): Promise<OutboundEvent[]> {
    const events: OutboundEvent[] = [];
    for (let offset = 0; offset < DECIDED_SCANNED; offset += PAGE_SIZE) {
      const page = await repos.approvals.listByOrganization(organizationId, {
        state: 'decided',
        limit: PAGE_SIZE,
        offset,
      });
      const candidates: ApprovalRequest[] = page.data.filter(
        (request) => request.status === 'approved' && request.kind === APPLIED_KINDS[type],
      );
      if (candidates.length > 0) {
        const attempts: RequestAttempt[] = await repos.changeActions.listByRequests(
          organizationId,
          candidates.map((request) => request.id),
        );
        events.push(...appliedEvents(type, candidates, attempts, webOrigin));
      }
      if (
        events.length >= OUTBOUND_LIMIT ||
        page.data.length < PAGE_SIZE ||
        offset + PAGE_SIZE >= page.total
      ) {
        break;
      }
    }
    return events
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || a.id.localeCompare(b.id))
      .slice(0, OUTBOUND_LIMIT);
  }

  return {
    summaryFor,

    /** Any member: whether Zapier is connected, its connections, and what arrived. */
    async status(user: AuthUser): Promise<ZapierStatus> {
      const organizationId = requireOrganizationId(user);
      const [stored, lastEventAt, summary] = await Promise.all([
        repos.oauthGrants.listActive(organizationId),
        repos.externalEvents.latestReceivedAt(organizationId),
        summaryFor(organizationId),
      ]);
      // Who allowed each one: a name only while that person is still on this team.
      const names = new Map<string, string | null>();
      for (const id of new Set(stored.flatMap((g) => (g.authorized_by ? [g.authorized_by] : [])))) {
        const profile = await repos.profiles.findById(id);
        names.set(id, profile?.organization_id === organizationId ? profile.full_name : null);
      }
      const grants: OAuthGrant[] = stored.map((grant) => ({
        id: grant.id,
        client_name: OAUTH_CLIENT_NAME,
        authorized_by_name: (grant.authorized_by && names.get(grant.authorized_by)) || null,
        scopes: grant.scopes.filter(isScope),
        created_at: grant.created_at,
        last_used_at: grant.last_used_at,
      }));
      return {
        connected: grants.length > 0,
        grants,
        oauth_available: oauth.available,
        last_event_at: lastEventAt,
        summary,
      };
    },

    /**
     * Owners only: ends one connection; its tokens stop working at once. Another
     * organization's connection is reported exactly like a missing one.
     */
    async revokeGrant(user: AuthUser, id: string): Promise<void> {
      const organizationId = requireOrgOwner(user);
      if (!(await oauth.endGrant(organizationId, id, user.id))) {
        throw notFound('Connection not found');
      }
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: user.id,
        action: 'zapier.connection_revoked',
        target_type: 'oauth_grant',
        target_id: id,
        metadata: { client: OAUTH_CLIENT_NAME },
      });
    },

    /** Owners only: ends every connection. The events already received are kept. */
    async disconnect(user: AuthUser): Promise<void> {
      const organizationId = requireOrgOwner(user);
      const ended = await oauth.endAllGrants(organizationId, user.id);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: user.id,
        action: 'zapier.disconnected',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { connections_revoked: ended },
      });
    },

    /** Any member: the events received, newest first. */
    async listEvents(user: AuthUser, page: PaginationQuery): Promise<ExternalEventPage> {
      return repos.externalEvents.listByOrganization(requireOrganizationId(user), page);
    },

    /**
     * One event from another tool, for the connection's organization. Sending the same one again
     * (same source_app and external_id) stores nothing and answers `duplicate: true`.
     * Automatic work: logged, not audited; amounts and the customer reference are not logged.
     */
    async ingest(principal: ApiPrincipal, input: InboundEventInput): Promise<InboundEventResult> {
      const organizationId = principal.organizationId;
      const googleCampaigns =
        input.attribution?.google_campaign_id === undefined
          ? []
          : await repos.campaigns.listExternalIds(organizationId, 'google_ads');
      const row = normalizeEvent(input, {
        organizationId,
        oauthGrantId: principal.grantId,
        googleCampaigns,
        now: now(),
      });
      const { event, duplicate } = await repos.externalEvents.insert(row);
      logger.info(
        {
          organizationId,
          grantId: principal.grantId,
          type: event.type,
          source_app: event.source_app,
          duplicate,
          attribution: event.attribution,
        },
        'Received an event through Zapier',
      );
      return { id: event.id, duplicate, attribution: event.attribution };
    },

    /** Zapier's connection test, and the label it shows for the connection. */
    async me(principal: ApiPrincipal): Promise<ZapierMe> {
      const organization = await repos.organizations.findById(principal.organizationId);
      return {
        organization_id: principal.organizationId,
        organization_name: organization?.name ?? '',
      };
    },

    /** What happened in AdNest, for one trigger: newest first, at most 50, stable ids. */
    async triggers(principal: ApiPrincipal, type: OutboundEventType): Promise<OutboundEvent[]> {
      const organizationId = principal.organizationId;
      if (type === 'recommendation_created') {
        const waiting = await repos.approvals.listByOrganization(organizationId, {
          state: 'pending',
          limit: PAGE_SIZE,
          offset: 0,
        });
        return recommendationEvents(waiting.data, webOrigin);
      }
      if (type === 'performance_alert') {
        const found = await audit(organizationId);
        const names = new Map<string, string>();
        for (const finding of found.findings) {
          const id = finding.campaign_id;
          if (!id || names.has(id)) continue;
          const campaign = await repos.campaigns.findById(id);
          if (campaign?.organization_id === organizationId) names.set(id, campaign.name);
        }
        return alertEvents(found, names, now(), webOrigin);
      }
      return applied(organizationId, type);
    },
  };
}

export type ZapierService = ReturnType<typeof createZapierService>;
