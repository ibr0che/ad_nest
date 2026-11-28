import { Router, type RequestHandler } from 'express';
import type { Logger } from 'pino';
import { createAdminController } from '../controllers/adminController';
import { getHealth } from '../controllers/healthController';
import { createMeController } from '../controllers/meController';
import { requireRole } from '../middleware/requireRole';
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
  repos: Repositories;
  logger: Logger;
  authenticate: RequestHandler;
  /** Where invitation emails send people, e.g. http://localhost:5173 */
  webOrigin: string;
  googleAds?: GoogleAdsConnectDeps;
  shopify?: ShopifyDeps;
  ai: AiSuggestionDeps;
};

/** All `/api/v1` routes. Routes only wire middleware to controllers. */
export function createV1Router({
  repos,
  logger,
  authenticate,
  webOrigin,
  googleAds,
  shopify,
  ai,
}: Deps): Router {
  const shopifyService = shopify ? createShopifyService(repos, shopify) : null;
  const googleAdsConnect = googleAds ? createGoogleAdsConnectService(repos, googleAds) : null;
  const googleAdsSync = googleAds ? createGoogleAdsSyncService(repos, googleAds) : null;
  const invites = createInviteService(repos, { webOrigin });
  const campaigns = createCampaignService(repos);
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
    },
  );
  const me = createMeController({
    me: createMeService(repos),
    organizations: createOrganizationService(repos),
    invites,
    budgets: createBudgetService(repos),
    businessProfiles,
    campaigns,
    approvals,
    aiSuggestions: createAiSuggestionService(repos, {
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
    attention: createAttentionService(repos, { business: business.summaryFor }),
    audit,
    campaignPlans: createCampaignPlanService(repos, {
      ai: ai.ai,
      business: business.summaryFor,
      logger,
      resolveLocations: googleAdsSync?.resolveLocations,
    }),
    landingPages: createLandingPageService(repos, {
      ai: ai.ai,
      business: business.summaryFor,
      logger,
    }),
    adDrafts: createAdDraftService(repos, {
      ai: ai.ai,
      keywords: googleAdsSync?.keywordContext,
      business: business.summaryFor,
      logger,
    }),
    googleAds: googleAdsConnect,
  });
  const admin = createAdminController(createAdminService(repos), invites, campaigns);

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
    res.redirect(303, `${webOrigin}/app/connections?google_ads=${outcome}`);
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
    res.redirect(303, `${webOrigin}/app/connections?shopify=${outcome}`);
  });

  // Everything below requires a valid token.
  router.use(authenticate);
  router.get('/me', me.getMe);
  router.patch('/me', me.updateMe);
  router.get('/org', me.getOrg);
  router.patch('/org', me.updateOrg);
  router.get('/org/members', me.listMembers);
  router.post('/org/members/invite', me.inviteMember);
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
  router.post('/org/approvals/suggest', me.suggestApprovals);
  router.get('/org/approvals/ask', me.listAiRequests);
  router.post('/org/approvals/ask', me.askAi);
  router.post('/org/approvals/:id/decision', me.decideApproval);
  router.get('/org/connections', me.listConnections);
  router.post('/org/connections/google_ads/start', me.startGoogleAds);
  router.put('/org/connections/google_ads/account', me.selectGoogleAdsAccount);
  router.delete('/org/connections/google_ads', me.disconnectGoogleAds);
  router.post('/org/connections/google_ads/sync', me.syncGoogleAds);
  router.post('/org/connections/shopify/start', me.startShopify);
  router.post('/org/connections/shopify/sync', me.syncShopify);
  router.delete('/org/connections/shopify', me.disconnectShopify);
  router.get('/org/products', me.listProducts);
  router.get('/org/business', me.getBusiness);
  router.get('/org/attention', me.getAttention);
  router.get('/org/audit', me.getAudit);
  router.get('/org/ad-drafts', me.listAdDrafts);
  router.post('/org/ad-drafts/generate', me.generateAdDrafts);
  router.post('/org/ad-drafts/:id/discard', me.discardAdDraft);
  router.post('/org/ad-drafts/:id/propose', me.proposeAdDraft);
  router.get('/org/landing-pages', me.listLandingPages);
  router.post('/org/landing-pages/generate', me.generateLandingPages);
  router.post('/org/landing-pages/:id/discard', me.discardLandingPage);
  router.get('/org/campaign-plans', me.listCampaignPlans);
  router.post('/org/campaign-plans/generate', me.generateCampaignPlan);
  router.post('/org/campaign-plans/:id/discard', me.discardCampaignPlan);
  router.put('/org/campaign-plans/:id', me.editCampaignPlan);
  router.post('/org/campaign-plans/:id/propose', me.proposeCampaignPlan);

  const adminRouter = Router();
  adminRouter.use(requireRole('admin'));
  adminRouter.get('/organizations', admin.listOrganizations);
  adminRouter.post('/organizations', admin.createOrganization);
  adminRouter.delete('/organizations/:id', admin.deleteOrganization);
  adminRouter.post('/organizations/:id/sample-campaigns', admin.loadSampleCampaigns);
  adminRouter.get('/users', admin.listUsers);
  adminRouter.post('/users/invite', admin.inviteUser);
  adminRouter.patch('/users/:id', admin.updateUser);
  adminRouter.get('/audit-log', admin.listAuditLog);
  adminRouter.get('/ai-usage', admin.getAiUsage);
  router.use('/admin', adminRouter);

  return router;
}
