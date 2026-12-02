import { Router, type RequestHandler } from 'express';
import type { Logger } from 'pino';
import { createAdminController } from '../controllers/adminController';
import { getHealth } from '../controllers/healthController';
import { createMeController } from '../controllers/meController';
import { requireRole } from '../middleware/requireRole';
import { createEntitlementAdminService } from '../entitlements/adminService';
import { createAiContextAdmin, recordingAiRuns } from '../billing/aiContextRecording';
import { meteredAiRuns, type AiPrices } from '../billing/aiMetering';
import { adSpendSince, overPlan } from '../billing/adSpend';
import { createBillingOverviewService } from '../billing/overview';
import { createBillingService, type BillingDeps } from '../billing/billingService';
import { createAutopilotService, type AutopilotRunner } from '../autopilot/service';
import type { EmailSender } from '../lib/email';
import { createWriterStack } from '../autopilot/stack';
import type { AutopilotWriter } from '../autopilot/writerService';
import { createApprovalEmailService } from '../services/approvalEmailService';
import { planCatalog } from '../entitlements/catalog';
import {
  adReportPlatformParamsSchema,
  updateAutopilotSchema,
  updateApprovalEmailsSchema,
  updateAiContextRecordingSchema,
  organizationIdParamsSchema,
  uploadAdReportSchema,
} from '@adnest/shared';
import { conflict } from '../lib/errors';
import { createAdReportService } from '../services/adReportService';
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
import { createBudgetService } from '../services/budgetService';
import { createBusinessProfileService } from '../services/businessProfileService';
import { createAuditService } from '../services/auditService';
import { createPerformanceService } from '../services/performanceService';
import { createCampaignPlanService } from '../services/campaignPlanService';
import { createBusinessService } from '../services/businessService';
import { createCampaignService } from '../services/campaignService';
import { createConnectionService } from '../services/connectionService';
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
  ai: AiSuggestionDeps;
  /** Model prices for the AI cost estimate (AI_PRICES); empty: costs unknown. */
  aiPrices?: AiPrices;
  /** Save each AI call's prompt and answer to ai_contexts (AI_CONTEXT_RECORDING). */
  aiContextRecording?: boolean;
  /** Present only when Stripe billing is configured. */
  stripe?: Omit<BillingDeps, 'webOrigin'>;
  /** The email service; absent, approval emails are not sent (the setting is still kept). */
  email?: EmailSender;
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
  ai,
  aiPrices = new Map(),
  aiContextRecording = false,
  stripe,
  email,
  sandboxes,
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
  const adReports = createAdReportService(repos);
  const business = createBusinessService(repos);
  const audit = createAuditService(repos, { business: business.summaryFor });
  const businessProfiles = createBusinessProfileService(repos, {
    summaryFor: business.summaryFor,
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
      // The chat rejects through the same service as the Reject button: owners only, and
      // recorded in the activity log. It has no way to approve.
      rejectApproval: (actor, approvalId) =>
        approvals.decideApproval(actor, approvalId, { decision: 'reject' }),
      // Sales, costs, stock and ad spend, worked out by code for the owner's organization.
      business: business.summaryFor,
      // AdNest's own audit, the same the Overview shows.
      audit: audit.auditFor,
      // Meta / TikTok figures the owner uploaded: read-only context for the model.
      adReports: adReports.forAi,
      onProposed: (organizationId) => runAutopilot(organizationId),
    }),
    googleAdsSync,
    connections: createConnectionService(
      repos,
      [
        ...(googleAdsConnect ? (['google_ads'] as const) : []),
        ...(shopifyService ? (['shopify'] as const) : []),
      ],
      logger,
    ),
    shopify: shopifyService,
    products: createProductService(repos),
    business,
    attention: createAttentionService(repos, {
      business: business.summaryFor,
      // Ad spend against the plan's threshold: a notice only, never a change in Google Ads.
      adSpend: async (organizationId) => {
        const plan = await entitlements.forOrganization(organizationId);
        const limit = plan.limits.maxMonthlyAdSpend;
        const spend = await adSpendSince(repos, organizationId, plan.usagePeriod.start);
        return {
          ...spend,
          limit,
          over: plan.active && overPlan(spend, limit) === true,
          planName: plan.planName,
        };
      },
    }),
    audit,
    performance: createPerformanceService(repos),
    campaignPlans: createCampaignPlanService(aiRepos, {
      ai: ai.ai,
      business: business.summaryFor,
      logger,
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
    adDrafts: createAdDraftService(aiRepos, {
      ai: ai.ai,
      keywords: googleAdsSync?.keywordContext,
      business: business.summaryFor,
      logger,
    }),
    googleAds: googleAdsConnect,
    entitlements,
    billing: createBillingService(repos, stripe ? { ...stripe, webOrigin } : null),
  });
  const admin = createAdminController(
    createAdminService(repos),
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

  // Google sends the owner's browser back here after they grant (or refuse) access.
  // There is no bearer token on a browser navigation; the encrypted `state` says who
  // started the flow. The outcome is shown by the Connections page.
  router.get('/connections/google-ads/callback', async (req, res) => {
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
    const outcome = googleAdsConnect
      ? await googleAdsConnect.complete({
          code: text(req.query.code),
          state: text(req.query.state),
          error: text(req.query.error),
        })
      : 'failed';
    res.redirect(303, `${webOrigin}/settings/connections?google_ads=${outcome}`);
  });

  // Shopify sends the owner's browser back here after they install the app on their store.
  // Trusted only with Shopify's signature and our own encrypted `state`.
  router.get('/connections/shopify/callback', async (req, res) => {
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.query)) {
      if (typeof value === 'string') query[key] = value;
    }
    const rawQuery = req.originalUrl.split('?')[1] ?? '';
    const outcome = shopifyService ? await shopifyService.complete(query, rawQuery) : 'failed';
    res.redirect(303, `${webOrigin}/settings/connections?shopify=${outcome}`);
  });

  // The plan catalog for the pricing page: public, from the plan module, no customer data.
  router.get('/plans', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(planCatalog());
  });

  // Everything below requires a valid token.
  router.use(authenticate);
  router.get('/me', me.getMe);
  router.patch('/me', me.updateMe);
  router.put('/me/avatar', me.setAvatar);
  router.delete('/me/avatar', me.removeAvatar);
  router.get('/org', me.getOrg);
  router.patch('/org', me.updateOrg);
  router.get('/org/members', me.listMembers);
  router.get('/org/entitlements', me.getEntitlements);
  // Billing: the plan changes only through Stripe's webhook, never from these.
  router.get('/org/billing', me.getBilling);
  // Autopilot: anyone in the organization reads; owners save (turning it on needs the plan).
  router.get('/org/approval-emails', async (req, res) => {
    res.json(await approvalEmails.status(currentUser(req)));
  });
  router.put('/org/approval-emails', async (req, res) => {
    res.json(
      await approvalEmails.update(currentUser(req), updateApprovalEmailsSchema.parse(req.body)),
    );
  });
  router.get('/org/autopilot', async (req, res) => {
    res.json(await autopilot.status(currentUser(req)));
  });
  router.put('/org/autopilot', async (req, res) => {
    res.json(await autopilot.update(currentUser(req), updateAutopilotSchema.parse(req.body)));
  });
  // Meta and TikTok figures from uploaded reports: anyone in the organization reads; owners
  // upload and remove. Read-only figures, never a way to change those platforms.
  router.get('/org/ad-reports', async (req, res) => {
    res.json(await adReports.list(currentUser(req)));
  });
  router.post('/org/ad-reports/preview', async (req, res) => {
    res.json(await adReports.preview(currentUser(req), uploadAdReportSchema.parse(req.body)));
  });
  router.post('/org/ad-reports', async (req, res) => {
    res
      .status(201)
      .json(await adReports.upload(currentUser(req), uploadAdReportSchema.parse(req.body)));
  });
  router.delete('/org/ad-reports/:platform', async (req, res) => {
    const { platform } = adReportPlatformParamsSchema.parse(req.params);
    await adReports.remove(currentUser(req), platform);
    res.status(204).end();
  });
  router.post('/org/billing/checkout', me.startCheckout);
  router.post('/org/billing/portal', me.openBillingPortal);
  router.post('/org/members/invite', quota('maxTeamMembers'), me.inviteMember);
  router.patch('/org/members/:id', me.updateMember);
  router.delete('/org/members/:id', me.removeMember);
  router.get('/org/activity', me.listActivity);
  router.get('/org/budget', me.getBudget);
  router.put('/org/budget', me.updateBudget);
  router.get('/org/business-profile', me.getBusinessProfile);
  router.put('/org/business-profile', me.updateBusinessProfile);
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
  router.get('/org/approvals/ask', me.listAiRequests);
  router.post('/org/approvals/ask', can('AI_ADVISOR'), meter('ai_question'), me.askAi);
  router.post('/org/approvals/:id/decision', me.decideApproval);
  router.get('/org/connections', me.listConnections);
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
  router.get('/org/products', me.listProducts);
  router.get('/org/business', can('SHOPIFY_INTELLIGENCE'), me.getBusiness);
  router.get('/org/attention', can('RECOMMENDATIONS'), me.getAttention);
  router.get('/org/audit', can('GOOGLE_ADS_ANALYSIS'), me.getAudit);
  router.get('/org/performance', can('GOOGLE_ADS_ANALYSIS'), me.getPerformance);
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
