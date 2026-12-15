import type { RequestHandler } from 'express';
import {
  generateLandingPagesSchema,
  performanceQuerySchema,
  landingPageIdParamsSchema,
  campaignPlanIdParamsSchema,
  generateCampaignPlanSchema,
  updateCampaignPlanSchema,
  adDraftIdParamsSchema,
  adDraftListQuerySchema,
  generateAdDraftsSchema,
  approvalIdParamsSchema,
  approvalListQuerySchema,
  aiChatFolderInputSchema,
  aiChatIdParamsSchema,
  aiChatSettingsSchema,
  askAiSchema,
  createAiChatSchema,
  suggestChangesSchema,
  updateAiChatSchema,
  campaignIdParamsSchema,
  createApprovalSchema,
  decideApprovalSchema,
  inviteMemberSchema,
  paginationQuerySchema,
  selectAccountSchema,
  startShopifySchema,
  updateBudgetSettingsSchema,
  updateBusinessProfileSchema,
  updateMemberSchema,
  updateOrganizationSchema,
  updateProfileSchema,
  userIdParamsSchema,
} from '@adnest/shared';
import { badRequest, conflict } from '../lib/errors';
import { requireOrganizationId } from '../lib/orgScope';
import type { EntitlementService } from '../entitlements/service';
import type { AiSuggestionService } from '../services/aiSuggestionService';
import type { AiChatService } from '../services/aiChatService';
import type { AdDraftService } from '../services/adDraftService';
import type { LandingPageService } from '../services/landingPageService';
import type { BusinessProfileService } from '../services/businessProfileService';
import type { AuditService } from '../services/auditService';
import type { PerformanceService } from '../services/performanceService';
import type { CampaignPlanService } from '../services/campaignPlanService';
import type { ApprovalService } from '../services/approvalService';
import type { AttentionService } from '../services/attentionService';
import type { BudgetService } from '../services/budgetService';
import type { BusinessService } from '../services/businessService';
import type { CampaignService } from '../services/campaignService';
import type { ConnectionService } from '../services/connectionService';
import type { GoogleAdsConnectService } from '../services/googleAdsConnectService';
import type { GoogleAdsSyncService } from '../services/googleAdsSyncService';
import type { InviteService } from '../services/inviteService';
import type { MeService } from '../services/meService';
import type { OrganizationService } from '../services/organizationService';
import type { ProductService, ShopifyService } from '../services/shopifyService';
import { currentUser } from './currentUser';

type MeController = Record<
  | 'getMe'
  | 'updateMe'
  | 'setAvatar'
  | 'removeAvatar'
  | 'getOrg'
  | 'updateOrg'
  | 'listMembers'
  | 'inviteMember'
  | 'updateMember'
  | 'removeMember'
  | 'listActivity'
  | 'getBudget'
  | 'updateBudget'
  | 'getBusinessProfile'
  | 'updateBusinessProfile'
  | 'readBusinessWebsite'
  | 'listCampaigns'
  | 'getCampaign'
  | 'getCampaignDetails'
  | 'listApprovals'
  | 'createApproval'
  | 'decideApproval'
  | 'suggestApprovals'
  | 'getSuggestionStatus'
  | 'askAi'
  | 'listAiRequests'
  | 'listAiChats'
  | 'createAiChat'
  | 'updateAiChat'
  | 'createAiChatFolder'
  | 'renameAiChatFolder'
  | 'deleteAiChatFolder'
  | 'saveAiChatSettings'
  | 'forgetAiChats'
  | 'listConnections'
  | 'startGoogleAds'
  | 'selectGoogleAdsAccount'
  | 'disconnectGoogleAds'
  | 'syncGoogleAds'
  | 'startShopify'
  | 'syncShopify'
  | 'disconnectShopify'
  | 'listProducts'
  | 'getBusiness'
  | 'getAttention'
  | 'getAudit'
  | 'getPerformance'
  | 'listAdDrafts'
  | 'generateAdDrafts'
  | 'discardAdDraft'
  | 'proposeAdDraft'
  | 'listLandingPages'
  | 'generateLandingPages'
  | 'discardLandingPage'
  | 'previewLandingPage'
  | 'listCampaignPlans'
  | 'generateCampaignPlan'
  | 'discardCampaignPlan'
  | 'editCampaignPlan'
  | 'proposeCampaignPlan'
  | 'getEntitlements',
  RequestHandler
>;

/** Everything a signed-in customer does for themselves and their own organization. */
export function createMeController(services: {
  me: MeService;
  organizations: OrganizationService;
  invites: InviteService;
  budgets: BudgetService;
  businessProfiles: BusinessProfileService;
  campaigns: CampaignService;
  approvals: ApprovalService;
  aiSuggestions: AiSuggestionService;
  aiChats: AiChatService;
  connections: ConnectionService;
  /** Null when this server is not configured to link Google Ads. */
  googleAds: GoogleAdsConnectService | null;
  googleAdsSync: GoogleAdsSyncService | null;
  /** Null when this server is not configured to link Shopify. */
  shopify: ShopifyService | null;
  products: ProductService;
  business: BusinessService;
  attention: AttentionService;
  audit: AuditService;
  performance: PerformanceService;
  adDrafts: AdDraftService;
  landingPages: LandingPageService;
  campaignPlans: CampaignPlanService;
  entitlements: EntitlementService;
}): MeController {
  const shopify = (): ShopifyService => {
    if (!services.shopify) throw conflict('Connecting Shopify is not set up on this server');
    return services.shopify;
  };
  const googleAds = (): GoogleAdsConnectService => {
    if (!services.googleAds) throw conflict('Connecting Google Ads is not set up on this server');
    return services.googleAds;
  };

  return {
    async getEntitlements(req, res) {
      // Any member: the organization's own plan, limits and usage, from its profile.
      const organizationId = requireOrganizationId(currentUser(req));
      res.json(await services.entitlements.describe(organizationId));
    },
    async getMe(req, res) {
      res.json(await services.me.getMe(currentUser(req)));
    },
    async updateMe(req, res) {
      const input = updateProfileSchema.parse(req.body);
      res.json(await services.me.updateProfile(currentUser(req), input));
    },
    async setAvatar(req, res) {
      // The raw file (app.ts parses this path's image bodies as bytes); anything else is not.
      if (!Buffer.isBuffer(req.body)) {
        throw badRequest('The picture must be a PNG, JPEG or WebP image');
      }
      res.json(await services.me.setAvatar(currentUser(req), new Uint8Array(req.body)));
    },
    async removeAvatar(req, res) {
      res.json(await services.me.removeAvatar(currentUser(req)));
    },
    async getOrg(req, res) {
      res.json(await services.organizations.getCurrentOrganization(currentUser(req)));
    },
    async updateOrg(req, res) {
      const { name } = updateOrganizationSchema.parse(req.body);
      res.json(await services.organizations.renameOrganization(currentUser(req), name));
    },
    async listMembers(req, res) {
      const page = paginationQuerySchema.parse(req.query);
      res.json(await services.organizations.listMembers(currentUser(req), page));
    },
    async inviteMember(req, res) {
      const user = currentUser(req);
      const input = inviteMemberSchema.parse(req.body);
      // The organization comes from the caller's profile, never from the request.
      const organizationId = requireOrganizationId(user);
      res
        .status(201)
        .json(await services.invites.inviteToOrganization(user, organizationId, input));
    },
    async updateMember(req, res) {
      const { id } = userIdParamsSchema.parse(req.params);
      const { org_role } = updateMemberSchema.parse(req.body);
      res.json(await services.organizations.updateMemberRole(currentUser(req), id, org_role));
    },
    async removeMember(req, res) {
      const { id } = userIdParamsSchema.parse(req.params);
      await services.organizations.removeMember(currentUser(req), id);
      res.status(204).end();
    },
    async listActivity(req, res) {
      const page = paginationQuerySchema.parse(req.query);
      res.json(await services.organizations.listActivity(currentUser(req), page));
    },
    async getBudget(req, res) {
      res.json(await services.budgets.getBudget(currentUser(req)));
    },
    async updateBudget(req, res) {
      const input = updateBudgetSettingsSchema.parse(req.body);
      res.json(await services.budgets.updateBudget(currentUser(req), input));
    },
    async getBusinessProfile(req, res) {
      res.json(await services.businessProfiles.getProfile(currentUser(req)));
    },
    async updateBusinessProfile(req, res) {
      const input = updateBusinessProfileSchema.parse(req.body);
      res.json(await services.businessProfiles.updateProfile(currentUser(req), input));
    },
    async readBusinessWebsite(req, res) {
      res.json(await services.businessProfiles.readWebsite(currentUser(req)));
    },
    async listCampaigns(req, res) {
      const page = paginationQuerySchema.parse(req.query);
      res.json(await services.campaigns.listCampaigns(currentUser(req), page));
    },
    async getCampaign(req, res) {
      const { id } = campaignIdParamsSchema.parse(req.params);
      res.json(await services.campaigns.getCampaign(currentUser(req), id));
    },
    async getCampaignDetails(req, res) {
      const { id } = campaignIdParamsSchema.parse(req.params);
      // Scoped to the caller's organization: someone else's campaign is a 404 here.
      const campaign = await services.campaigns.getCampaign(currentUser(req), id);
      // Present only for a campaign AdNest created without conversion tracking.
      const tracking = (await services.campaignPlans.conversionTrackingFor(
        currentUser(req),
        campaign,
      ))
        ? {}
        : { conversion_tracking_enabled: false };
      if (!services.googleAdsSync) {
        const unavailable =
          campaign.source === 'google_ads'
            ? 'Connecting Google Ads is not set up on this server.'
            : 'More details are only available for campaigns synced from Google Ads.';
        res.json({ campaign, google: null, unavailable, ...tracking });
        return;
      }
      res.json({
        campaign,
        ...(await services.googleAdsSync.campaignDetails(campaign)),
        ...tracking,
      });
    },
    async listApprovals(req, res) {
      const query = approvalListQuerySchema.parse(req.query);
      res.json(await services.approvals.listApprovals(currentUser(req), query));
    },
    async createApproval(req, res) {
      const input = createApprovalSchema.parse(req.body);
      res.status(201).json(await services.approvals.createApproval(currentUser(req), input));
    },
    async decideApproval(req, res) {
      const { id } = approvalIdParamsSchema.parse(req.params);
      const input = decideApprovalSchema.parse(req.body);
      res.json(await services.approvals.decideApproval(currentUser(req), id, input));
    },
    async suggestApprovals(req, res) {
      const { chat_id } = suggestChangesSchema.parse(req.body ?? {});
      res.json(await services.aiSuggestions.suggest(currentUser(req), chat_id));
    },
    async getSuggestionStatus(req, res) {
      res.json(await services.aiSuggestions.status(currentUser(req)));
    },
    async askAi(req, res) {
      const input = askAiSchema.parse(req.body);
      res.json(await services.aiSuggestions.ask(currentUser(req), input));
    },
    async listAiRequests(req, res) {
      const { id } = aiChatIdParamsSchema.parse(req.params);
      res.json(await services.aiChats.conversation(currentUser(req), id));
    },
    async listAiChats(req, res) {
      res.json(await services.aiChats.list(currentUser(req)));
    },
    async createAiChat(req, res) {
      const input = createAiChatSchema.parse(req.body);
      res.status(201).json(await services.aiChats.create(currentUser(req), input));
    },
    async updateAiChat(req, res) {
      const { id } = aiChatIdParamsSchema.parse(req.params);
      const input = updateAiChatSchema.parse(req.body);
      res.json(await services.aiChats.update(currentUser(req), id, input));
    },
    async createAiChatFolder(req, res) {
      const { name } = aiChatFolderInputSchema.parse(req.body);
      res.status(201).json(await services.aiChats.createFolder(currentUser(req), name));
    },
    async renameAiChatFolder(req, res) {
      const { id } = aiChatIdParamsSchema.parse(req.params);
      const { name } = aiChatFolderInputSchema.parse(req.body);
      res.json(await services.aiChats.renameFolder(currentUser(req), id, name));
    },
    async deleteAiChatFolder(req, res) {
      const { id } = aiChatIdParamsSchema.parse(req.params);
      await services.aiChats.deleteFolder(currentUser(req), id);
      res.status(204).end();
    },
    async saveAiChatSettings(req, res) {
      const input = aiChatSettingsSchema.parse(req.body);
      res.json(await services.aiChats.saveSettings(currentUser(req), input));
    },
    async forgetAiChats(req, res) {
      res.json(await services.aiChats.forget(currentUser(req)));
    },
    async listConnections(req, res) {
      res.json(await services.connections.listConnections(currentUser(req)));
    },
    async startGoogleAds(req, res) {
      res.json(googleAds().start(currentUser(req)));
    },
    async selectGoogleAdsAccount(req, res) {
      const { customer_id } = selectAccountSchema.parse(req.body);
      res.json(await googleAds().selectAccount(currentUser(req), customer_id));
    },
    async disconnectGoogleAds(req, res) {
      await googleAds().disconnect(currentUser(req));
      res.status(204).end();
    },
    async syncGoogleAds(req, res) {
      if (!services.googleAdsSync) {
        throw conflict('Connecting Google Ads is not set up on this server');
      }
      res.json(await services.googleAdsSync.syncCampaigns(currentUser(req)));
    },
    async startShopify(req, res) {
      const { shop } = startShopifySchema.parse(req.body);
      res.json(shopify().start(currentUser(req), shop));
    },
    async syncShopify(req, res) {
      res.json(await shopify().syncProducts(currentUser(req)));
    },
    async disconnectShopify(req, res) {
      await shopify().disconnect(currentUser(req));
      res.status(204).end();
    },
    async listProducts(req, res) {
      const page = paginationQuerySchema.parse(req.query);
      res.json(await services.products.listProducts(currentUser(req), page));
    },
    async getBusiness(req, res) {
      res.json(await services.business.summary(currentUser(req)));
    },
    async getAudit(req, res) {
      res.json(await services.audit.audit(currentUser(req)));
    },
    async getPerformance(req, res) {
      const { period } = performanceQuerySchema.parse(req.query);
      res.json(await services.performance.performance(currentUser(req), period));
    },
    async getAttention(req, res) {
      res.json(await services.attention.attention(currentUser(req)));
    },
    async listAdDrafts(req, res) {
      const { campaign_id } = adDraftListQuerySchema.parse(req.query);
      res.json({ data: await services.adDrafts.list(currentUser(req), campaign_id) });
    },
    async generateAdDrafts(req, res) {
      const input = generateAdDraftsSchema.parse(req.body);
      res.status(201).json(await services.adDrafts.generate(currentUser(req), input));
    },
    async discardAdDraft(req, res) {
      const { id } = adDraftIdParamsSchema.parse(req.params);
      res.json(await services.adDrafts.discard(currentUser(req), id));
    },
    async listLandingPages(req, res) {
      res.json({
        data: await services.landingPages.list(currentUser(req)),
        sandbox_preview: services.landingPages.sandboxPreview,
      });
    },
    async previewLandingPage(req, res) {
      const { id } = landingPageIdParamsSchema.parse(req.params);
      res.json(await services.landingPages.previewInSandbox(currentUser(req), id));
    },
    async generateLandingPages(req, res) {
      const input = generateLandingPagesSchema.parse(req.body);
      res.status(201).json(await services.landingPages.generate(currentUser(req), input));
    },
    async discardLandingPage(req, res) {
      const { id } = landingPageIdParamsSchema.parse(req.params);
      res.json(await services.landingPages.discard(currentUser(req), id));
    },
    async listCampaignPlans(req, res) {
      res.json({ data: await services.campaignPlans.list(currentUser(req)) });
    },
    async generateCampaignPlan(req, res) {
      const input = generateCampaignPlanSchema.parse(req.body);
      res.status(201).json(await services.campaignPlans.generate(currentUser(req), input));
    },
    async proposeCampaignPlan(req, res) {
      const { id } = campaignPlanIdParamsSchema.parse(req.params);
      res.status(201).json(await services.campaignPlans.propose(currentUser(req), id));
    },
    async editCampaignPlan(req, res) {
      const { id } = campaignPlanIdParamsSchema.parse(req.params);
      const input = updateCampaignPlanSchema.parse(req.body);
      res.json(await services.campaignPlans.edit(currentUser(req), id, input));
    },
    async discardCampaignPlan(req, res) {
      const { id } = campaignPlanIdParamsSchema.parse(req.params);
      res.json(await services.campaignPlans.discard(currentUser(req), id));
    },
    async proposeAdDraft(req, res) {
      const { id } = adDraftIdParamsSchema.parse(req.params);
      res.status(201).json(await services.adDrafts.propose(currentUser(req), id));
    },
  };
}
