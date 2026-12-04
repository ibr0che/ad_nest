import { z } from 'zod';
import { currencyCodeSchema } from './budget';
import { paginationQuerySchema, timestampSchema, uuidSchema } from './common';

/**
 * Zapier: a supplementary way to bring business events into AdNest (leads, sales, bookings…)
 * and to tell other tools what happened in AdNest. It never applies or approves anything:
 * Google Ads and Shopify stay AdNest's own connections, and nothing here writes to them.
 *
 * Zapier connects with OAuth 2.0 (authorization code; see the end of this file) and calls
 * `/api/v1/zapier/*` with the access token (`Authorization: Bearer adn_at_…`). There are no
 * API keys. People see and end connections through `/api/v1/org/zapier`.
 */

/** What a connection may do. Zapier asks for both; a token never carries anything else. */
export const ZAPIER_SCOPES = ['events:write', 'events:read'] as const;
export const zapierScopeSchema = z.enum(ZAPIER_SCOPES);
export type ZapierScope = z.infer<typeof zapierScopeSchema>;

/** What other tools may tell AdNest about, through Zapier. */
export const INBOUND_EVENT_TYPES = [
  'lead',
  'sale',
  'conversion',
  'revenue',
  'expense',
  'booking',
  'customer',
  'inventory',
] as const;
export const inboundEventTypeSchema = z.enum(INBOUND_EVENT_TYPES);
export type InboundEventType = z.infer<typeof inboundEventTypeSchema>;

const shortText = (max: number) => z.string().trim().min(1).max(max);

/**
 * Where an event came from, exactly as the sending tool gave it. AdNest stores what it is
 * given and never fills a gap: an event with none of these has no attribution.
 */
export const inboundAttributionSchema = z.object({
  /** Google's click id from the landing page address. */
  gclid: shortText(200).optional(),
  utm_source: shortText(200).optional(),
  utm_medium: shortText(200).optional(),
  utm_campaign: shortText(200).optional(),
  /** The Google Ads campaign id (digits), when the sending tool knows it. */
  google_campaign_id: z
    .string()
    .trim()
    .regex(/^\d{1,20}$/)
    .optional(),
});
export type InboundAttribution = z.infer<typeof inboundAttributionSchema>;

/** POST /zapier/events (access token). Unknown fields are ignored. */
export const inboundEventSchema = z.object({
  type: inboundEventTypeSchema,
  /**
   * The record's id in the sending tool. With `source_app` it identifies the event: sending
   * the same one again changes nothing and answers `duplicate: true`.
   */
  external_id: shortText(200),
  /** The tool the event comes from ("HubSpot", "Typeform", "Calendly"). */
  source_app: shortText(80),
  /** When it happened (ISO 8601 with a time zone). Absent: when AdNest received it. */
  occurred_at: z.iso.datetime({ offset: true }).optional(),
  /**
   * Money as a decimal in the currency's main unit ("49.90"), never negative. Needs
   * `currency`. The API turns it into micros without floating point.
   */
  amount: z
    .union([
      z
        .string()
        .trim()
        .regex(/^\d{1,12}(\.\d{1,6})?$/),
      z.number().nonnegative().finite(),
    ])
    .optional(),
  currency: currencyCodeSchema.optional(),
  /** For inventory: units in stock now. For sales: units sold. */
  quantity: z.number().int().min(0).max(1_000_000_000).optional(),
  sku: shortText(120).optional(),
  /** A short label: the deal, product or service ("Annual plan", "Haircut"). */
  title: shortText(200).optional(),
  /**
   * The sending tool's id for the customer. AdNest keeps only a one-way hash of it (to count
   * repeat customers); never a name, email address or phone number.
   */
  customer_ref: shortText(200).optional(),
  attribution: inboundAttributionSchema.optional(),
});
export type InboundEventInput = z.infer<typeof inboundEventSchema>;

/**
 * How firmly an event is tied to advertising, from what was sent and nothing else:
 * `campaign` (its Google campaign id is one of this organization's synced campaigns),
 * `click_id` (a gclid, campaign not known), `utm` (only utm fields), `none`.
 */
export const EVENT_ATTRIBUTIONS = ['campaign', 'click_id', 'utm', 'none'] as const;
export const eventAttributionSchema = z.enum(EVENT_ATTRIBUTIONS);
export type EventAttribution = z.infer<typeof eventAttributionSchema>;

/** An event as AdNest stores and lists it. */
export const externalEventSchema = z.object({
  id: uuidSchema,
  type: inboundEventTypeSchema,
  source_app: z.string(),
  external_id: z.string(),
  occurred_at: timestampSchema,
  received_at: timestampSchema,
  amount_micros: z.number().int().nullable(),
  currency: currencyCodeSchema.nullable(),
  quantity: z.number().int().nullable(),
  sku: z.string().nullable(),
  title: z.string().nullable(),
  /** Whether a customer reference came with it (the reference itself is never returned). */
  has_customer: z.boolean(),
  attribution: eventAttributionSchema,
  /** AdNest's campaign, only when `attribution` is `campaign`. */
  campaign_id: uuidSchema.nullable(),
  utm_source: z.string().nullable(),
  utm_medium: z.string().nullable(),
  utm_campaign: z.string().nullable(),
});
export type ExternalEvent = z.infer<typeof externalEventSchema>;

/** The answer to POST /zapier/events: 201 when stored, 200 when it was already there. */
export const inboundEventResultSchema = z.object({
  id: uuidSchema,
  duplicate: z.boolean(),
  attribution: eventAttributionSchema,
});
export type InboundEventResult = z.infer<typeof inboundEventResultSchema>;

/**
 * Events of one type in one currency over the summary's days. Amounts in different
 * currencies are never added together; events without an amount have `currency` null.
 */
export const externalEventSummaryRowSchema = z.object({
  type: inboundEventTypeSchema,
  currency: currencyCodeSchema.nullable(),
  count: z.number().int(),
  /** Null when none of them carried an amount. */
  amount_micros: z.number().int().nullable(),
  /** How many are tied to one of this organization's campaigns (`attribution: campaign`). */
  attributed_to_campaign: z.number().int(),
  /** How many came with no attribution at all. */
  unattributed: z.number().int(),
});
export type ExternalEventSummaryRow = z.infer<typeof externalEventSummaryRowSchema>;

export const externalEventSummarySchema = z.object({
  days: z.number().int(),
  total: z.number().int(),
  rows: z.array(externalEventSummaryRowSchema),
});
export type ExternalEventSummary = z.infer<typeof externalEventSummarySchema>;

/**
 * A connection an owner made by signing in to AdNest from Zapier and allowing it. It speaks
 * for the organization on /zapier/* only, and an owner can end it.
 */
export const oauthGrantSchema = z.object({
  id: uuidSchema,
  /** The tool that was let in ("Zapier"). */
  client_name: z.string(),
  /** The owner who allowed it; null when they are no longer on the team or have no name. */
  authorized_by_name: z.string().nullable(),
  scopes: z.array(zapierScopeSchema),
  created_at: timestampSchema,
  last_used_at: timestampSchema.nullable(),
});
export type OAuthGrant = z.infer<typeof oauthGrantSchema>;

export const oauthGrantIdParamsSchema = z.object({ id: uuidSchema });

/**
 * GET /org/zapier. Any member. DELETE /org/zapier/grants/:id ends one connection and
 * DELETE /org/zapier ends all of them (owners; 204; events already received are kept).
 */
export const zapierStatusSchema = z.object({
  /** True while the organization has a connection that is not ended. */
  connected: z.boolean(),
  /** Connections that are not ended, newest first. */
  grants: z.array(oauthGrantSchema),
  /** Whether this server lets Zapier connect at all (its OAuth client is configured). */
  oauth_available: z.boolean(),
  /** When the newest event arrived; null when none has. */
  last_event_at: timestampSchema.nullable(),
  /** What arrived in the last 30 days. */
  summary: externalEventSummarySchema,
});
export type ZapierStatus = z.infer<typeof zapierStatusSchema>;

/** GET /org/zapier/events. Any member; newest first. */
export const externalEventListQuerySchema = paginationQuerySchema;
export const externalEventPageSchema = z.object({
  data: z.array(externalEventSchema),
  total: z.number().int(),
});
export type ExternalEventPage = z.infer<typeof externalEventPageSchema>;

/** GET /zapier/me (access token): Zapier's connection test and the connection's label. */
export const zapierMeSchema = z.object({
  organization_id: uuidSchema,
  organization_name: z.string(),
});
export type ZapierMe = z.infer<typeof zapierMeSchema>;

/**
 * What AdNest tells other tools about. Zapier asks for these (GET /zapier/triggers/:type,
 * newest first, at most 50) and acts on the ones it has not seen. They are read from what
 * AdNest already recorded; asking never changes anything.
 */
export const OUTBOUND_EVENT_TYPES = [
  /** AdNest created a campaign in Google Ads (paused) after an owner approved it. */
  'campaign_created',
  /** An approved pause or resume was applied. */
  'campaign_status_changed',
  /** An approved budget change was applied. */
  'campaign_budget_changed',
  /** A finding of AdNest's account audit (high or medium impact). */
  'performance_alert',
  /** AdNest's AI or rules proposed a change that waits for an owner. */
  'recommendation_created',
] as const;
export const outboundEventTypeSchema = z.enum(OUTBOUND_EVENT_TYPES);
export type OutboundEventType = z.infer<typeof outboundEventTypeSchema>;

export const outboundEventParamsSchema = z.object({ type: outboundEventTypeSchema });

export const outboundEventSchema = z.object({
  /** Stable for the same happening, so Zapier acts on it once. */
  id: z.string(),
  type: outboundEventTypeSchema,
  occurred_at: timestampSchema,
  /** One plain sentence saying what happened. */
  summary: z.string(),
  campaign_id: uuidSchema.nullable(),
  campaign_name: z.string().nullable(),
  /** Budget changes: micros before and after, with the currency. */
  previous_daily_budget_micros: z.number().int().nullable(),
  daily_budget_micros: z.number().int().nullable(),
  currency: currencyCodeSchema.nullable(),
  /** Status changes: "enabled" or "paused". */
  status: z.string().nullable(),
  /** Recommendations: "ai" or "rule". Alerts: the finding's impact ("high", "medium"). */
  source: z.string().nullable(),
  /** Where a person reviews it in AdNest. */
  url: z.string(),
});
export type OutboundEvent = z.infer<typeof outboundEventSchema>;
export const outboundEventListSchema = z.array(outboundEventSchema);

/*
 * OAuth 2.0 (authorization code, with refresh tokens): Zapier connects by "Sign in to AdNest
 * and allow". AdNest is the authorization server for exactly one client, Zapier, set by the
 * server's environment (ZAPIER_OAUTH_CLIENT_ID, _CLIENT_SECRET, _REDIRECT_URIS). A token
 * speaks for an organization with the scopes above, works only on /zapier/*, and can never
 * approve, propose or change anything.
 *
 *  1. Zapier sends the person's browser to the WEB app: /oauth/authorize?response_type=code
 *     &client_id&redirect_uri&state[&scope][&code_challenge&code_challenge_method=S256].
 *  2. The page (signed in, an owner) asks GET /org/oauth/authorize what is being asked, shows
 *     it, and sends the decision to POST /org/oauth/authorize, which answers where to send the
 *     browser: back to Zapier with ?code&state, or with ?error=access_denied&state.
 *  3. Zapier's server exchanges the code at POST /oauth/token (public; the client id and
 *     secret are the credential) and later refreshes there. POST /oauth/revoke (RFC 7009)
 *     ends the connection a token belongs to.
 *
 * Tokens are random, stored only as SHA-256 hashes. A code works once, for 5 minutes. An
 * access token works for an hour. Every refresh returns a new refresh token; the one used
 * keeps working for OAUTH_REFRESH_GRACE_SECONDS (a lost answer or two refreshes at once must
 * not break the connection) and using it after that ends the whole connection.
 */

/** How access and refresh tokens start, so each is recognised (and never mistaken for a session). */
export const OAUTH_ACCESS_TOKEN_PREFIX = 'adn_at_';
export const OAUTH_REFRESH_TOKEN_PREFIX = 'adn_rt_';
/** How long an access token works, in seconds. */
export const OAUTH_ACCESS_TOKEN_SECONDS = 3600;
/** How long an authorization code may wait to be exchanged, in seconds. */
export const OAUTH_CODE_SECONDS = 300;
/** How long the refresh token before the newest one still works, in seconds. */
export const OAUTH_REFRESH_GRACE_SECONDS = 120;

/** What Zapier puts in the address of the consent page. Unknown fields are ignored. */
export const oauthAuthorizeRequestSchema = z.object({
  response_type: z.literal('code'),
  client_id: z.string().min(1).max(200),
  /** Must be exactly one of the addresses registered for the client. */
  redirect_uri: z.string().min(1).max(2000),
  /** Zapier's own value, handed back untouched. */
  state: z.string().max(2000).optional(),
  /** Space-separated scopes; absent means every scope the client may have. */
  scope: z.string().max(200).optional(),
  /** PKCE (RFC 7636), optional; only S256. */
  code_challenge: z
    .string()
    .regex(/^[A-Za-z0-9\-._~]{43,128}$/)
    .optional(),
  code_challenge_method: z.literal('S256').optional(),
});
export type OAuthAuthorizeRequest = z.infer<typeof oauthAuthorizeRequestSchema>;

/**
 * GET /org/oauth/authorize (session; the request above as the query). What the consent page
 * shows. 400 when the client or redirect address is not the registered one: the page then
 * shows the error and sends the browser nowhere.
 */
export const oauthConsentSchema = z.object({
  client_name: z.string(),
  organization_name: z.string(),
  scopes: z.array(zapierScopeSchema),
  /** False for a member: only an owner may allow it. */
  can_authorize: z.boolean(),
});
export type OAuthConsent = z.infer<typeof oauthConsentSchema>;

/** POST /org/oauth/authorize (session, owners only for "allow"; anyone may deny). */
export const oauthDecisionSchema = oauthAuthorizeRequestSchema.extend({
  decision: z.enum(['allow', 'deny']),
});
export type OAuthDecisionInput = z.infer<typeof oauthDecisionSchema>;

/** Where the page sends the browser next: always the client's registered address. */
export const oauthDecisionResultSchema = z.object({ redirect_to: z.string() });
export type OAuthDecisionResult = z.infer<typeof oauthDecisionResultSchema>;

/**
 * POST /oauth/token (public). Body as application/x-www-form-urlencoded or JSON; the client
 * id and secret in the body or as HTTP Basic. Errors follow RFC 6749 section 5.2
 * (`{ "error": "invalid_grant", "error_description": "…" }`), not AdNest's usual shape,
 * because that is what OAuth clients read.
 */
export const oauthTokenRequestSchema = z.discriminatedUnion('grant_type', [
  z.object({
    grant_type: z.literal('authorization_code'),
    code: z.string().min(1).max(500),
    redirect_uri: z.string().min(1).max(2000),
    client_id: z.string().max(200).optional(),
    client_secret: z.string().max(500).optional(),
    code_verifier: z.string().min(43).max(128).optional(),
  }),
  z.object({
    grant_type: z.literal('refresh_token'),
    refresh_token: z.string().min(1).max(500),
    client_id: z.string().max(200).optional(),
    client_secret: z.string().max(500).optional(),
  }),
]);
export type OAuthTokenRequest = z.infer<typeof oauthTokenRequestSchema>;

export const oauthTokenResponseSchema = z.object({
  access_token: z.string(),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int(),
  /** A new one every time; the one that was used stops working after the grace time. */
  refresh_token: z.string(),
  scope: z.string(),
});
export type OAuthTokenResponse = z.infer<typeof oauthTokenResponseSchema>;

/**
 * POST /oauth/revoke (public; RFC 7009). Body and client credential as for /oauth/token.
 * Always 200 with an empty object for a known client, whether or not the token was found:
 * an access or refresh token ends its whole connection.
 */
export const oauthRevokeRequestSchema = z.object({
  token: z.string().min(1).max(500),
  token_type_hint: z.string().max(40).optional(),
  client_id: z.string().max(200).optional(),
  client_secret: z.string().max(500).optional(),
});
export type OAuthRevokeRequest = z.infer<typeof oauthRevokeRequestSchema>;

/** The `error` values of /oauth/token and /oauth/revoke (RFC 6749 section 5.2). */
export const OAUTH_ERRORS = [
  'invalid_request',
  'invalid_client',
  'invalid_grant',
  'unsupported_grant_type',
  'invalid_scope',
  'temporarily_unavailable',
] as const;
export const oauthErrorSchema = z.object({
  error: z.enum(OAUTH_ERRORS),
  error_description: z.string().optional(),
});
export type OAuthError = z.infer<typeof oauthErrorSchema>;
