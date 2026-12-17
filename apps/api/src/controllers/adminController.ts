import type { RequestHandler } from 'express';
import {
  adminAuditLogQuerySchema,
  aiUsageQuerySchema,
  adminInviteUserSchema,
  createOrganizationSchema,
  organizationIdParamsSchema,
  paginationQuerySchema,
  updateUserSchema,
  userIdParamsSchema,
  createEntitlementOverrideSchema,
  overrideIdParamsSchema,
  updateSubscriptionSchema,
} from '@adnest/shared';
import type { createEntitlementAdminService } from '../entitlements/adminService';
import type { createBillingOverviewService } from '../billing/overview';
import type { CampaignService } from '../services/campaignService';
import type { AdminService } from '../services/adminService';
import type { InviteService } from '../services/inviteService';
import { currentUser } from './currentUser';

type AdminController = Record<
  | 'listOrganizations'
  | 'createOrganization'
  | 'deleteOrganization'
  | 'listUsers'
  | 'inviteUser'
  | 'updateUser'
  | 'deleteUser'
  | 'listAuditLog'
  | 'listShopifyStores'
  | 'listAutomaticChanges'
  | 'getAiUsage'
  | 'loadSampleCampaigns'
  | 'removeSampleCampaigns'
  | 'getEntitlements'
  | 'setSubscription'
  | 'addEntitlementOverride'
  | 'removeEntitlementOverride'
  | 'getBillingOverview',
  RequestHandler
>;

export function createAdminController(
  admin: AdminService,
  invites: InviteService,
  campaigns: CampaignService,
  plans: ReturnType<typeof createEntitlementAdminService>,
  billing: ReturnType<typeof createBillingOverviewService>,
): AdminController {
  return {
    async getBillingOverview(req, res) {
      const { days } = aiUsageQuerySchema.parse(req.query);
      res.json(await billing.overview(days));
    },
    async getEntitlements(req, res) {
      const { id } = organizationIdParamsSchema.parse(req.params);
      res.json(await plans.get(id));
    },
    async setSubscription(req, res) {
      const { id } = organizationIdParamsSchema.parse(req.params);
      const input = updateSubscriptionSchema.parse(req.body);
      res.json(await plans.setSubscription(currentUser(req), id, input));
    },
    async addEntitlementOverride(req, res) {
      const { id } = organizationIdParamsSchema.parse(req.params);
      const input = createEntitlementOverrideSchema.parse(req.body);
      res.status(201).json(await plans.addOverride(currentUser(req), id, input));
    },
    async removeEntitlementOverride(req, res) {
      const { id, overrideId } = overrideIdParamsSchema.parse(req.params);
      await plans.removeOverride(currentUser(req), id, overrideId);
      res.status(204).end();
    },
    async getAiUsage(req, res) {
      const { days } = aiUsageQuerySchema.parse(req.query);
      res.json(await admin.aiUsage(days));
    },
    async listOrganizations(req, res) {
      res.json(await admin.listOrganizations(paginationQuerySchema.parse(req.query)));
    },
    async createOrganization(req, res) {
      const input = createOrganizationSchema.parse(req.body);
      res.status(201).json(await admin.createOrganization(currentUser(req), input));
    },
    async deleteOrganization(req, res) {
      const { id } = organizationIdParamsSchema.parse(req.params);
      await admin.deleteOrganization(currentUser(req), id);
      res.status(204).end();
    },
    async inviteUser(req, res) {
      const { organization_id, ...input } = adminInviteUserSchema.parse(req.body);
      res
        .status(201)
        .json(await invites.inviteToOrganization(currentUser(req), organization_id, input));
    },
    async listUsers(req, res) {
      res.json(await admin.listUsers(paginationQuerySchema.parse(req.query)));
    },
    async updateUser(req, res) {
      const { id } = userIdParamsSchema.parse(req.params);
      const input = updateUserSchema.parse(req.body);
      res.json(await admin.updateUser(currentUser(req), id, input));
    },
    async deleteUser(req, res) {
      const { id } = userIdParamsSchema.parse(req.params);
      await admin.deleteUser(currentUser(req), id);
      res.status(204).end();
    },
    async loadSampleCampaigns(req, res) {
      const { id } = organizationIdParamsSchema.parse(req.params);
      res.json(await campaigns.loadSampleCampaigns(currentUser(req), id));
    },
    async removeSampleCampaigns(req, res) {
      const { id } = organizationIdParamsSchema.parse(req.params);
      res.json(await campaigns.removeSampleCampaigns(currentUser(req), id));
    },
    async listAuditLog(req, res) {
      const { by, ...page } = adminAuditLogQuerySchema.parse(req.query);
      res.json(await admin.listAuditLog(page, by));
    },
    async listAutomaticChanges(req, res) {
      res.json(await admin.listAutomaticChanges(paginationQuerySchema.parse(req.query)));
    },
    async listShopifyStores(req, res) {
      res.json(await admin.listShopifyStores(paginationQuerySchema.parse(req.query)));
    },
  };
}
