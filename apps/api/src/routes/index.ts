import express, { Router, type RequestHandler } from 'express';
import type { Logger } from 'pino';
import { createAdminController } from '../controllers/adminController';
import { getHealth } from '../controllers/healthController';
import { createMeController } from '../controllers/meController';
import { requireRole } from '../middleware/requireRole';
import { createEntitlementAdminService } from '../entitlements/adminService';
import { createAiContextAdmin, recordingAiRuns } from '../billing/aiContextRecording';
import { meteredAiRuns, type AiPrices } from '../billing/aiMetering';
import { createBillingOverviewService } from '../billing/overview';
import { createAutopilotService, type AutopilotRunner } from '../autopilot/service';
import type { EmailSender } from '../lib/email';
import { createWriterStack } from '../autopilot/stack';
import type { AutopilotWriter } from '../autopilot/writerService';
import { createApprovalEmailService } from '../services/approvalEmailService';
import { createZapierService } from '../zapier/service';
import {
  createAccessTokenAuth,
  createFailedTokenLimiter,
  createGrantRateLimiter,
  createOAuthEndpointLimiter,
  currentPrincipal,
  requireScope,
} from '../zapier/auth';
import { createOAuthService, OAuthProblem, type ZapierOAuthConfig } from '../zapier/oauth';
import { planCatalog } from '../entitlements/catalog';
import {
  updateAutopilotSchema,
  updateApprovalEmailsSchema,
  updateAiContextRecordingSchema,
  organizationIdParamsSchema,
  oauthAuthorizeRequestSchema,
  oauthDecisionSchema,
  oauthGrantIdParamsSchema,
  externalEventListQuerySchema,
  inboundEventSchema,
  outboundEventParamsSchema,
  metaSelectAccountSchema,
  metaInsightsQuerySchema,
  stripeRevenueQuerySchema,
  connectFinishSchema,
  type ConnectFinishProvider,
  type ConnectFinishResponse,
  ERROR_CODES,
} from '@adnest/shared';
import { AppError, badRequest, conflict, notFound } from '../lib/errors';
import type { SandboxService } from '../services/sandboxService';
import { currentUser } from '../controllers/currentUser';
import type { EntitlementService } from '../entitlements/service';
import type { Repositories } from '../repositories/types';
import { createAdminService } from '../services/adminService';
import { createAiSuggestionService, type AiSuggestionDeps } from '../services/aiSuggestionService';
import { createApprovalService } from '../services/approvalService';
import { createAttentionService } from '../services/attentionService';
import { createAdDraftService } from '../services/adDraftService';
import { createLandingPageService } from '../services/landingPageService';
import { createAccountBrainService } from '../services/accountBrainService';
import { createMarketResearchService } from '../services/marketResearchService';
import { createCompetitiveMapService } from '../services/competitiveMapService';
import { createBudgetService } from '../services/budgetService';
import { createBusinessProfileService } from '../services/businessProfileService';
import { createAuditService } from '../services/auditService';
import { createOpportunityService } from '../services/opportunityService';
import { createPerformanceService } from '../services/performanceService';
import { createPulseService } from '../services/pulseService';
import { createBusinessOutcomeService } from '../services/businessOutcomeService';
import { createCampaignPlanService } from '../services/campaignPlanService';
import { createBusinessService } from '../services/businessService';
import { createCampaignService } from '../services/campaignService';
import { createConnectionService } from '../services/connectionService';
import { createConnectTickets } from '../services/connectTicket';
import {
  createGoogleAdsConnectService,
  type GoogleAdsConnectDeps,
} from '../services/googleAdsConnectService';
import { createGoogleAdsSyncService } from '../services/googleAdsSyncService';
import { createInviteService } from '../services/inviteService';
import { createMeService } from '../services/meService';
import { createOrganizationService } from '../services/organizationService';
import {
  createProductService,
  createShopifyService,
  type ShopifyDeps,
} from '../services/shopifyService';
import { createTikTokAccountService } from '../services/tiktokAccountService';
import { createMetaService, type MetaDeps } from '../services/metaService';
import { createStripeService, type StripeDeps } from '../services/stripeService';
import {
  createTikTokConnectService,
  type TikTokConnectDeps,
} from '../services/tiktokConnectService';

type Deps = {
  /** Sandboxes for running generated code; absent or unconfigured, the test route refuses. */
  sandboxes?: SandboxService;
  repos: Repositories;
  logger: Logger;
  authenticate: RequestHandler;
  /** The plan check every protected feature goes through. */
  entitlements: EntitlementService;
  /** Where invitation emails send people, e.g. http://localhost:5173 */
  webOrigin: string;
  googleAds?: GoogleAdsConnectDeps;
  shopify?: ShopifyDeps;
  tiktok?: TikTokConnectDeps;
  meta?: MetaDeps;
  stripe?: StripeDeps;
  ai: AiSuggestionDeps;
  /** Model prices for the AI cost estimate (AI_PRICES); empty: costs unknown. */
  aiPrices?: AiPrices;
  /** Save each AI call's prompt and answer to ai_contexts (AI_CONTEXT_RECORDING). */
  aiContextRecording?: boolean;
  /** The email service; absent, approval emails are not sent (the setting is still kept). */
  email?: EmailSender;
  /** Requests one Zapier connection may make a minute; absent, the default. */
  zapierRateLimitPerMinute?: number;
  /** The OAuth client Zapier connects as; absent, nothing can connect. */
  zapierOAuth?: ZapierOAuthConfig;
  now?: () => number;
};

/** All `/api/v1` routes. Routes only wire middleware to controllers. */
export function createV1Router({
  repos,
  logger,
  authenticate,
  entitlements,
  webOrigin,
  googleAds,
  shopify,
  tiktok,
  meta,
  stripe,
  ai,
  aiPrices = new Map(),
  aiContextRecording = false,
  email,
  sandboxes,
  zapierRateLimitPerMinute,
  zapierOAuth,
  now,
}: Deps): Router {
  const approvalEmails = createApprovalEmailService(repos, { email, webOrigin, logger });
  // Autopilot runs after proposals appear; bound once the approval service exists below.
  let runAutopilot: AutopilotRunner = async () => 0;
  // Autopilot's writing (ad ideas, campaign plans for approval), bound further down. A person
  // pressed Sync here, so it is started and not waited for: the button answers at once.
  let runWriter: AutopilotWriter = async () => 'none';
  const afterSync = async (organizationId: string) => {
    await runAutopilot(organizationId);
    void runWriter(organizationId);
  };
  const shopifyService = shopify
    ? createShopifyService(repos, { ...shopify, afterRules: afterSync })
    : null;
  const autopilot = createAutopilotService(repos);
  const googleAdsConnect = googleAds ? createGoogleAdsConnectService(repos, googleAds) : null;
  const tiktokConnect = tiktok ? createTikTokConnectService(repos, tiktok) : null;
  // Reading what is stored needs no TikTok settings, so this exists either way.
  const tiktokAccounts = createTikTokAccountService(repos, { logger, now });
  // Meta ads, read only. Status works without Meta settings; everything else refuses.
  const metaService = createMetaService(repos, meta ?? null, { logger, now });
  // Customers' own Stripe accounts, read only. Stored figures are shown without Stripe settings.
  const stripeService = createStripeService(repos, stripe ?? null, { logger, now });
  const googleAdsSync = googleAds
    ? createGoogleAdsSyncService(repos, {
        ...googleAds,
        afterRules: afterSync,
      })
    : null;
  runWriter = createWriterStack({
    repos,
    ai: ai.ai,
    aiPrices,
    aiContextRecording,
    entitlements,
    logger,
    googleAds: googleAdsSync,
  });
  const invites = createInviteService(repos, { webOrigin });
  // Every AI run is recorded with its provider, feature, failure and estimated cost, and,
  // when recording is on and the organization is not opted out, its prompt and answer.
  const aiRepos = {
    ...repos,
    aiRuns: recordingAiRuns(
      meteredAiRuns(repos.aiRuns, { provider: ai.ai?.provider ?? null, prices: aiPrices }),
      repos.aiContexts,
      { enabled: aiContextRecording, logger },
    ),
  };
  const campaigns = createCampaignService(repos);
  const business = createBusinessService(repos);
  const audit = createAuditService(repos, { business: business.summaryFor });
  const oauth = createOAuthService(repos, { config: zapierOAuth, logger, now });
  const zapier = createZapierService(repos, {
    audit: audit.auditFor,
    webOrigin,
    oauth,
    logger,
    now,
  });
  const attention = createAttentionService(repos, { business: business.summaryFor });
  const performance = createPerformanceService(repos);
  const businessProfiles = createBusinessProfileService(repos, {
    summaryFor: business.summaryFor,
  });
  const adDrafts = createAdDraftService(aiRepos, {
    ai: ai.ai,
    keywords: googleAdsSync?.keywordContext,
    business: business.summaryFor,
    logger,
    entitlements,
  });
  const approvals = createApprovalService(
    repos,
    googleAdsSync ? { google_ads: googleAdsSync.pushCampaignChange } : {},
    googleAdsSync ? { google_ads: googleAdsSync.pushKeywordChange } : {},
    {
      logger,
      adPushers: googleAdsSync ? { google_ads: googleAdsSync.pushAdCreate } : {},
      createCampaign: googleAdsSync?.pushCampaignCreate,
      entitlements,
    },
  );
  runAutopilot = autopilot.createRunner(approvals, logger);
  const accountBrain = createAccountBrainService(repos, {
    logger,
    business: business.summaryFor,
    otherEvents: zapier.summaryFor,
    autopilot: (organizationId) => autopilot.statusFor(organizationId),
  });
  const competitiveMap = createCompetitiveMapService(repos, { audit });
  const opportunities = createOpportunityService(repos, { attention, audit });
  const marketResearch = createMarketResearchService(aiRepos, {
    ai: ai.ai,
    brain: accountBrain.brainFor,
    keywords: googleAdsSync?.keywordContext,
    logger,
  });
  const me = createMeController({
    me: createMeService(repos),
    organizations: createOrganizationService(repos),
    invites,
    budgets: createBudgetService(repos),
    businessProfiles,
    campaigns,
    approvals,
    aiSuggestions: createAiSuggestionService(aiRepos, {
      ...ai,
      keywords: googleAdsSync?.keywordContext,
      // Sales, costs, stock and ad spend, worked out by code for the owner's organization.
      business: business.summaryFor,
      // AdNest's own audit, the same the Overview shows.
      audit: audit.auditFor,
      // What other tools sent in through Zapier over 30 days, counted by code.
      otherEvents: zapier.summaryFor,
      onProposed: (organizationId) => runAutopilot(organizationId),
    }),
    googleAdsSync,
    connections: createConnectionService(
      repos,
      [
        ...(googleAdsConnect ? (['google_ads'] as const) : []),
        ...(shopifyService ? (['shopify'] as const) : []),
        ...(tiktokConnect ? (['tiktok_ads'] as const) : []),
        ...(meta ? (['meta_ads'] as const) : []),
        ...(stripe ? (['stripe'] as const) : []),
      ],
      logger,
    ),
    shopify: shopifyService,
    products: createProductService(repos),
    business,
    attention,
    audit,
    performance,
    pulse: createPulseService(repos, { performance, attention, audit }),
    businessOutcome: createBusinessOutcomeService(repos, {
      performance,
      business: business.summaryFor,
      events: zapier.summaryFor,
      canReadStore: async (organizationId) =>
        (await entitlements.forOrganization(organizationId)).capabilities.has(
          'SHOPIFY_INTELLIGENCE',
        ),
    }),
    opportunities,
    campaignPlans: createCampaignPlanService(aiRepos, {
      ai: ai.ai,
      business: business.summaryFor,
      logger,
      // Flight Plan evidence; plans are written for owners.
      brain: accountBrain.brainFor,
      opportunities: async (organizationId) =>
        (await opportunities.opportunitiesFor(organizationId, true)).opportunities,
      resolveLocations: googleAdsSync?.resolveLocations,
      rejectRequest: (actor, approvalId, note) =>
        approvals.decideApproval(actor, approvalId, { decision: 'reject', note }),
      // The same two capabilities the propose route asks for.
      canCreateCampaigns: async (organizationId) => {
        const { capabilities } = await entitlements.forOrganization(organizationId);
        return capabilities.has('CAMPAIGN_CREATION') && capabilities.has('GOOGLE_ADS_WRITE');
      },
    }),
    landingPages: createLandingPageService(aiRepos, {
      ai: ai.ai,
      // Ten minutes to look at the served page, within the sandbox's lifetime limit.
      sandbox: sandboxes?.enabled
        ? {
            previewSite: sandboxes.previewSite,
            keepSeconds: Math.min(600, sandboxes.maxKeepSeconds),
          }
        : undefined,
      business: business.summaryFor,
      logger,
    }),
    adDrafts,
    googleAds: googleAdsConnect,
    entitlements,
  });
  const admin = createAdminController(
    createAdminService(repos, { invites }),
    invites,
    campaigns,
    createEntitlementAdminService(repos, entitlements),
    createBillingOverviewService(repos),
  );
  // Plan checks, by capability or limit. Owner checks and the organization stay in services.
  const can = entitlements.capability;
  const quota = entitlements.quota;
  const meter = entitlements.meter;

  const router = Router();

  // Public
  router.get('/health', getHealth);

  // Google, Shopify, TikTok, Meta and Stripe send the owner's browser back to these addresses
  // after they grant (or refuse) access. A browser navigation carries no AdNest sign-in, and the
  // encrypted `state` only says who started the flow, not whose browser this is. So nothing
  // is stored here: what the provider sent is sealed into a short-lived ticket and handed to
  // the web app, which finishes through POST /org/connections/finish, signed in. The query is
  // never logged.
  const connectBox = googleAds?.box ?? shopify?.box ?? tiktok?.box ?? meta?.box ?? stripe?.box;
  const connectTickets = connectBox ? createConnectTickets(connectBox, now) : null;
  const connectCallback =
    (provider: ConnectFinishProvider, configured: boolean): RequestHandler =>
    (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!configured || !connectTickets) {
        res.redirect(303, `${webOrigin}/settings/connections?${provider}=failed`);
        return;
      }
      const ticket = connectTickets.issue(provider, {
        // TikTok's guide names `auth_code`; its example address carries `code` as well.
        code: provider === 'tiktok' ? (req.query.auth_code ?? req.query.code) : req.query.code,
        state: req.query.state,
        error: req.query.error,
      });
      res.redirect(303, `${webOrigin}/settings/connections?finish=${encodeURIComponent(ticket)}`);
    };
  router.get('/connections/google-ads/callback', connectCallback('google_ads', !!googleAdsConnect));

  // Shopify sends the owner's browser back here after they install the app on their store.
  // Shopify signs the whole query, so all of it goes into the ticket as it arrived; the
  // signature, the encrypted `state` and who is signed in are checked when it is finished.
  router.get('/connections/shopify/callback', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!shopifyService || !connectTickets) {
      res.redirect(303, `${webOrigin}/settings/connections?shopify=failed`);
      return;
    }
    const ticket = connectTickets.issue('shopify', {
      rawQuery: req.originalUrl.split('?')[1] ?? '',
    });
    res.redirect(303, `${webOrigin}/settings/connections?finish=${encodeURIComponent(ticket)}`);
  });

  // /api/tiktok/callback (app.ts) is the address registered on the TikTok developer app;
  // /connections/tiktok/callback is the address first given out.
  router.get('/tiktok/callback', connectCallback('tiktok', !!tiktokConnect));
  router.get('/connections/tiktok/callback', connectCallback('tiktok', !!tiktokConnect));
  // Also reachable as /api/integrations/meta/callback (app.ts), the address to register on
  // the Meta app as META_REDIRECT_URI.
  router.get('/integrations/meta/callback', connectCallback('meta', !!meta));
  // Also /api/integrations/stripe/callback, the address in the Stripe App's manifest.
  router.get('/integrations/stripe/callback', connectCallback('stripe', !!stripe));

  // Meta's data deletion request callback (the "Data Deletion Request URL" in the Meta app's
  // settings): Meta POSTs a form with `signed_request` when a person removes AdNest in
  // Facebook and asks for their data to be deleted. Public; trusted only through the
  // signature (the app secret). Also reachable as /api/meta/data-deletion (app.ts). The body
  // is never logged, nor the Meta user id.
  router.post(
    '/meta/data-deletion',
    express.urlencoded({ extended: false, limit: '10kb' }),
    async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const answer = await metaService.deleteForMetaUser(
        body.signed_request,
        (code) => `${webOrigin}/data-deletion?code=${encodeURIComponent(code)}`,
      );
      logger.info(
        { connectionsDeleted: answer.connections_deleted },
        'Meta data deletion request completed',
      );
      res.set('Cache-Control', 'no-store');
      res.json({ url: answer.url, confirmation_code: answer.confirmation_code });
    },
  );
  // Where the address given to Meta leads: the request's status, by its confirmation code.
  router.get('/meta/data-deletion/:code', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await metaService.deletionStatus(String(req.params.code)));
  });

  // The plan catalog for the pricing page: public, from the plan module, no customer data.
  router.get('/plans', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(planCatalog());
  });

  // OAuth's token endpoints: public, called by Zapier's servers with the client id and
  // secret, never a session. Bodies arrive form-encoded (read only here) or as JSON. Every
  // answer says not to keep it, and refusals use OAuth's own error shape (RFC 6749 5.2),
  // which is what OAuth clients read. Nothing sent here is ever logged.
  const oauthRouter = Router();
  oauthRouter.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');
    next();
  });
  oauthRouter.use(express.urlencoded({ extended: false, limit: '10kb' }));
  oauthRouter.use(createOAuthEndpointLimiter());
  const oauthAnswer =
    (work: (authorization: string | undefined, body: unknown) => Promise<object>): RequestHandler =>
    async (req, res) => {
      try {
        res.json(await work(req.headers.authorization, req.body));
      } catch (error) {
        if (!(error instanceof OAuthProblem)) throw error;
        if (error.status === 401) res.set('WWW-Authenticate', 'Basic realm="AdNest OAuth"');
        res.status(error.status).json({ error: error.error, error_description: error.message });
      }
    };
  oauthRouter.post('/token', oauthAnswer(oauth.token));
  oauthRouter.post(
    '/revoke',
    oauthAnswer(async (authorization, body) => {
      await oauth.revoke(authorization, body);
      return {};
    }),
  );
  // Nothing else under /oauth falls through to the session routes.
  oauthRouter.use((req) => {
    throw notFound(`No route for ${req.method} ${req.originalUrl.split('?')[0]}`);
  });
  router.use('/oauth', oauthRouter);

  // Zapier: called with an access token of a connection an owner allowed, never a session.
  // Wrong tokens are slowed per address, working ones limited per connection. The
  // organization comes from the connection.
  const zapierRouter = Router();
  zapierRouter.use(createFailedTokenLimiter());
  zapierRouter.use(
    createAccessTokenAuth({
      oauthTokens: repos.oauthTokens,
      oauthGrants: repos.oauthGrants,
      logger,
      now,
    }),
  );
  zapierRouter.use(createGrantRateLimiter(zapierRateLimitPerMinute));
  zapierRouter.get('/me', requireScope('events:read'), async (req, res) => {
    res.json(await zapier.me(currentPrincipal(req)));
  });
  zapierRouter.post('/events', requireScope('events:write'), async (req, res) => {
    if (Array.isArray(req.body)) throw badRequest('Send one event per request, not a list');
    const result = await zapier.ingest(currentPrincipal(req), inboundEventSchema.parse(req.body));
    res.status(result.duplicate ? 200 : 201).json(result);
  });
  zapierRouter.get('/triggers/:type', requireScope('events:read'), async (req, res) => {
    const { type } = outboundEventParamsSchema.parse(req.params);
    res.json(await zapier.triggers(currentPrincipal(req), type));
  });
  // Nothing else under /zapier falls through to the session routes.
  zapierRouter.use((req) => {
    throw notFound(`No route for ${req.method} ${req.originalUrl.split('?')[0]}`);
  });
  router.use('/zapier', zapierRouter);

  // Everything below requires a valid token.
  router.use(authenticate);
  router.get('/me', me.getMe);
  router.patch('/me', me.updateMe);
  router.put('/me/avatar', me.setAvatar);
  router.delete('/me/avatar', me.removeAvatar);
  router.get('/org', me.getOrg);
  router.patch('/org', me.updateOrg);
  router.post('/org/business-setup/complete', me.completeBusinessSetup);
  router.get('/org/members', me.listMembers);
  router.get('/org/entitlements', me.getEntitlements);
  // Autopilot: anyone in the organization reads; owners save (turning it on needs the plan).
  router.get('/org/approval-emails', async (req, res) => {
    res.json(await approvalEmails.status(currentUser(req)));
  });
  router.put('/org/approval-emails', async (req, res) => {
    res.json(
      await approvalEmails.update(currentUser(req), updateApprovalEmailsSchema.parse(req.body)),
    );
  });
  // The consent page of "Connect Zapier" (the web app's /oauth/authorize) asks what is being
  // asked for, then sends the decision. Any member may look and deny; only an owner allows.
  // The answers carry a one-time code, so they are never kept by a browser or proxy.
  router.get('/org/oauth/authorize', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await oauth.consent(currentUser(req), oauthAuthorizeRequestSchema.parse(req.query)));
  });
  router.post('/org/oauth/authorize', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await oauth.decide(currentUser(req), oauthDecisionSchema.parse(req.body)));
  });
  // Zapier: any member reads; owners end connections. Every plan may use it.
  router.get('/org/zapier', async (req, res) => {
    res.json(await zapier.status(currentUser(req)));
  });
  router.delete('/org/zapier/grants/:id', async (req, res) => {
    const { id } = oauthGrantIdParamsSchema.parse(req.params);
    await zapier.revokeGrant(currentUser(req), id);
    res.status(204).end();
  });
  router.delete('/org/zapier', async (req, res) => {
    await zapier.disconnect(currentUser(req));
    res.status(204).end();
  });
  router.get('/org/zapier/events', async (req, res) => {
    res.json(
      await zapier.listEvents(currentUser(req), externalEventListQuerySchema.parse(req.query)),
    );
  });
  router.get('/org/autopilot', async (req, res) => {
    res.json(await autopilot.status(currentUser(req)));
  });
  router.put('/org/autopilot', async (req, res) => {
    res.json(await autopilot.update(currentUser(req), updateAutopilotSchema.parse(req.body)));
  });
  router.post('/org/members/invite', quota('maxTeamMembers'), me.inviteMember);
  router.patch('/org/members/:id', me.updateMember);
  router.delete('/org/members/:id', me.removeMember);
  router.get('/org/activity', me.listActivity);
  router.get('/org/budget', me.getBudget);
  router.put('/org/budget', me.updateBudget);
  router.get('/org/business-profile', me.getBusinessProfile);
  router.put('/org/business-profile', me.updateBusinessProfile);
  router.post('/org/business-profile/website', me.readBusinessWebsite);
  router.get('/org/campaigns', me.listCampaigns);
  router.get('/org/campaigns/:id', me.getCampaign);
  router.get('/org/campaigns/:id/details', me.getCampaignDetails);
  router.get('/org/approvals', me.listApprovals);
  router.post('/org/approvals', me.createApproval);
  router.get('/org/approvals/suggest', me.getSuggestionStatus);
  router.post(
    '/org/approvals/suggest',
    can('AI_ADVISOR'),
    meter('ai_analysis'),
    me.suggestApprovals,
  );
  router.post('/org/approvals/:id/decision', me.decideApproval);
  router.get('/org/connections', me.listConnections);
  // Finishes a Google Ads, Shopify, TikTok, Meta or Stripe connection with the ticket the public
  // callback handed to the web app. Only the signed-in person who started it can: each service
  // compares the caller with the person its encrypted state names.
  router.post('/org/connections/finish', async (req, res) => {
    const actor = currentUser(req);
    const ticket = connectTickets?.read(connectFinishSchema.parse(req.body).ticket) ?? null;
    if (!ticket) throw badRequest('This connection link has expired. Start connecting again.');
    const { code, state, error } = ticket;
    let outcome: string;
    if (ticket.provider === 'google_ads') {
      outcome = googleAdsConnect
        ? await googleAdsConnect.complete({ code, state, error }, actor)
        : 'failed';
    } else if (ticket.provider === 'shopify') {
      // The parameters as Shopify sent them; one sent twice is left out, as it always was.
      const rawQuery = ticket.rawQuery ?? '';
      const query: Record<string, string> = {};
      const repeated = new Set<string>();
      for (const [key, value] of new URLSearchParams(rawQuery)) {
        if (key in query) repeated.add(key);
        query[key] = value;
      }
      for (const key of repeated) delete query[key];
      outcome = shopifyService ? await shopifyService.complete(query, rawQuery, actor) : 'failed';
    } else if (ticket.provider === 'tiktok') {
      outcome = tiktokConnect
        ? await tiktokConnect.complete({ authCode: code, state }, actor)
        : 'failed';
    } else if (ticket.provider === 'stripe') {
      outcome = await stripeService.complete({ code, state, error }, actor);
    } else {
      outcome = await metaService.complete({ code, state, error }, actor);
    }
    res.set('Cache-Control', 'no-store');
    res.json({ provider: ticket.provider, outcome } satisfies ConnectFinishResponse);
  });
  router.post(
    '/org/connections/google_ads/start',
    quota('maxGoogleAdsAccounts'),
    me.startGoogleAds,
  );
  router.put('/org/connections/google_ads/account', me.selectGoogleAdsAccount);
  router.delete('/org/connections/google_ads', me.disconnectGoogleAds);
  router.post('/org/connections/google_ads/sync', me.syncGoogleAds);
  router.post('/org/connections/shopify/start', quota('maxShopifyStores'), me.startShopify);
  router.post('/org/connections/shopify/sync', me.syncShopify);
  router.delete('/org/connections/shopify', me.disconnectShopify);
  // TikTok (also /api/tiktok/connect and /api/tiktok/disconnect, see app.ts). Owners only,
  // checked in the service. Connect answers with TikTok's page for the web app to open: a
  // plain browser navigation carries no sign-in, so it cannot redirect there itself.
  const tiktokOrRefuse = () => {
    if (!tiktokConnect) throw conflict('Connecting TikTok is not set up on this server');
    return tiktokConnect;
  };
  router.get('/tiktok/connect', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(tiktokOrRefuse().start(currentUser(req)));
  });
  // Any member: the grant's permissions and expiry, and each ad account's status, last
  // successful sync and last API error. Never a token.
  router.get('/tiktok/status', async (req, res) => {
    res.json(await tiktokAccounts.status(currentUser(req)));
  });
  router.post('/tiktok/disconnect', async (req, res) => {
    await tiktokOrRefuse().disconnect(currentUser(req));
    res.status(204).end();
  });
  // Meta ads, read only (also /api/integrations/meta/* and /api/meta/*, see app.ts).
  // Connecting, listing and choosing accounts and disconnecting are for owners; status,
  // campaigns and figures for any member. Checked in the service.
  router.get('/integrations/meta/connect', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(metaService.start(currentUser(req)));
  });
  router.get('/integrations/meta/status', async (req, res) => {
    res.json(await metaService.status(currentUser(req)));
  });
  router.get('/integrations/meta/accounts', async (req, res) => {
    res.json({ data: await metaService.listAccounts(currentUser(req)) });
  });
  router.post('/integrations/meta/select-account', async (req, res) => {
    res.json(
      await metaService.selectAccount(currentUser(req), metaSelectAccountSchema.parse(req.body)),
    );
  });
  router.delete('/integrations/meta/disconnect', async (req, res) => {
    await metaService.disconnect(currentUser(req));
    res.status(204).end();
  });
  // Customers' own Stripe accounts, read only (also /api/integrations/stripe/*, see app.ts).
  // Connecting, syncing and disconnecting are for owners; the figures for any member. Checked
  // in the service.
  router.get('/integrations/stripe/connect', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(stripeService.start(currentUser(req)));
  });
  router.post('/integrations/stripe/sync', async (req, res) => {
    res.json(await stripeService.sync(currentUser(req)));
  });
  router.post('/integrations/stripe/disconnect', async (req, res) => {
    await stripeService.disconnect(currentUser(req));
    res.status(204).end();
  });
  router.get('/integrations/stripe/revenue', async (req, res) => {
    res.json(
      await stripeService.revenue(currentUser(req), stripeRevenueQuerySchema.parse(req.query)),
    );
  });
  router.get('/meta/campaigns', async (req, res) => {
    res.json(await metaService.campaigns(currentUser(req)));
  });
  router.get('/meta/insights', async (req, res) => {
    res.json(
      await metaService.insights(currentUser(req), metaInsightsQuerySchema.parse(req.query)),
    );
  });
  // Changing Meta campaigns is not built: every change to an ad platform goes through the
  // approval list (an owner approves; created paused; read back), which Meta does not have yet.
  const metaChangesNotBuilt: RequestHandler = () => {
    throw new AppError(
      501,
      ERROR_CODES.notImplemented,
      "Changing Meta campaigns from AdNest is not built yet. Campaigns can be read; changes will wait for an owner's approval like Google Ads changes.",
    );
  };
  router.post('/meta/campaigns', metaChangesNotBuilt);
  router.patch('/meta/campaigns/:campaignId', metaChangesNotBuilt);
  router.delete('/meta/campaigns/:campaignId', metaChangesNotBuilt);
  router.get('/org/products', me.listProducts);
  router.get('/org/business', can('SHOPIFY_INTELLIGENCE'), me.getBusiness);
  router.get('/org/attention', can('RECOMMENDATIONS'), me.getAttention);
  router.get('/org/audit', can('GOOGLE_ADS_ANALYSIS'), me.getAudit);
  router.get('/org/opportunities', can('GOOGLE_ADS_ANALYSIS'), me.getOpportunities);
  router.get('/org/performance', can('GOOGLE_ADS_ANALYSIS'), me.getPerformance);
  router.get('/org/pulse', can('GOOGLE_ADS_ANALYSIS'), me.getPulse);
  router.get('/org/business-outcome', can('GOOGLE_ADS_ANALYSIS'), me.getBusinessOutcome);
  // Niche Intelligence: the stored snapshot, and an owner's refresh (web research, metered).
  router.get('/org/market-research', can('GOOGLE_ADS_ANALYSIS'), async (req, res) => {
    res.json(await marketResearch.latest(currentUser(req)));
  });
  // Competitive Map: read only, from the synced copies and the newest Niche Intelligence.
  router.get('/org/competitive-map', can('GOOGLE_ADS_ANALYSIS'), async (req, res) => {
    res.json(await competitiveMap.competitiveMap(currentUser(req)));
  });
  router.post(
    '/org/market-research/refresh',
    can('AI_ADVISOR'),
    meter('ai_analysis'),
    async (req, res) => {
      res.status(202).json(await marketResearch.refresh(currentUser(req)));
    },
  );
  router.get('/org/ad-drafts', me.listAdDrafts);
  router.post(
    '/org/ad-drafts/generate',
    can('CREATIVE_STUDIO'),
    meter('creative_generation'),
    me.generateAdDrafts,
  );
  router.post('/org/ad-drafts/:id/discard', me.discardAdDraft);
  router.post(
    '/org/ad-drafts/:id/propose',
    can('CREATIVE_STUDIO', 'GOOGLE_ADS_WRITE'),
    me.proposeAdDraft,
  );
  router.get('/org/landing-pages', me.listLandingPages);
  router.post(
    '/org/landing-pages/generate',
    can('LANDING_PAGE_BUILDER'),
    meter('landing_page_generation'),
    me.generateLandingPages,
  );
  router.post('/org/landing-pages/:id/discard', me.discardLandingPage);
  router.post('/org/landing-pages/:id/preview', can('LANDING_PAGE_BUILDER'), me.previewLandingPage);
  router.get('/org/campaign-plans', me.listCampaignPlans);
  router.post(
    '/org/campaign-plans/generate',
    can('CAMPAIGN_PLANNING'),
    meter('campaign_plan_generation'),
    me.generateCampaignPlan,
  );
  router.post('/org/campaign-plans/:id/discard', me.discardCampaignPlan);
  router.put('/org/campaign-plans/:id', can('CAMPAIGN_PLANNING'), me.editCampaignPlan);
  router.post(
    '/org/campaign-plans/:id/propose',
    can('CAMPAIGN_CREATION', 'GOOGLE_ADS_WRITE'),
    me.proposeCampaignPlan,
  );

  const adminRouter = Router();
  adminRouter.use(requireRole('admin'));
  adminRouter.get('/organizations', admin.listOrganizations);
  adminRouter.post('/organizations', admin.createOrganization);
  adminRouter.delete('/organizations/:id', admin.deleteOrganization);
  adminRouter.post('/organizations/:id/sample-campaigns', admin.loadSampleCampaigns);
  adminRouter.delete('/organizations/:id/sample-campaigns', admin.removeSampleCampaigns);
  adminRouter.get('/users', admin.listUsers);
  adminRouter.post('/users/invite', admin.inviteUser);
  adminRouter.patch('/users/:id', admin.updateUser);
  adminRouter.delete('/users/:id', admin.deleteUser);
  adminRouter.get('/audit-log', admin.listAuditLog);
  adminRouter.get('/automatic-changes', admin.listAutomaticChanges);
  adminRouter.get('/shopify-stores', admin.listShopifyStores);
  adminRouter.get('/ai-usage', admin.getAiUsage);
  adminRouter.get('/billing', admin.getBillingOverview);
  adminRouter.get('/organizations/:id/entitlements', admin.getEntitlements);
  adminRouter.put('/organizations/:id/subscription', admin.setSubscription);
  adminRouter.post('/organizations/:id/entitlement-overrides', admin.addEntitlementOverride);
  adminRouter.delete(
    '/organizations/:id/entitlement-overrides/:overrideId',
    admin.removeEntitlementOverride,
  );
  // Whether an organization's AI calls are recorded (admin-only switch, audited).
  const aiContextAdmin = createAiContextAdmin(repos, { enabled: aiContextRecording });
  adminRouter.get('/organizations/:id/ai-context-recording', async (req, res) => {
    const { id } = organizationIdParamsSchema.parse(req.params);
    res.json(await aiContextAdmin.status(id));
  });
  adminRouter.put('/organizations/:id/ai-context-recording', async (req, res) => {
    const { id } = organizationIdParamsSchema.parse(req.params);
    res.json(
      await aiContextAdmin.update(
        currentUser(req),
        id,
        updateAiContextRecordingSchema.parse(req.body),
      ),
    );
  });
  // Proves the sandbox path end to end (create, command, file, web server, preview, delete).
  // Admins only: every call starts a real, billed sandbox.
  adminRouter.post('/sandbox/preview-check', async (req, res) => {
    if (!sandboxes) throw conflict('Sandboxes are not configured on this server');
    res.json(await sandboxes.previewCheck(req.body ?? {}));
  });
  router.use('/admin', adminRouter);

  return router;
}
