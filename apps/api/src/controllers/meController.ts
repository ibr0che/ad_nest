import type { RequestHandler } from 'express';
import {
  inviteMemberSchema,
  paginationQuerySchema,
  updateBudgetSettingsSchema,
  updateMemberSchema,
  userIdParamsSchema,
} from '@adnest/shared';
import { requireOrganizationId } from '../lib/orgScope';
import type { BudgetService } from '../services/budgetService';
import type { InviteService } from '../services/inviteService';
import type { MeService } from '../services/meService';
import type { OrganizationService } from '../services/organizationService';
import { currentUser } from './currentUser';

type MeController = Record<
  | 'getMe'
  | 'getOrg'
  | 'listMembers'
  | 'inviteMember'
  | 'updateMember'
  | 'listActivity'
  | 'getBudget'
  | 'updateBudget',
  RequestHandler
>;

export function createMeController(services: {
  me: MeService;
  organizations: OrganizationService;
  invites: InviteService;
  budgets: BudgetService;
}): MeController {
  return {
    async getMe(req, res) {
      res.json(await services.me.getMe(currentUser(req)));
    },
    async getOrg(req, res) {
      res.json(await services.organizations.getCurrentOrganization(currentUser(req)));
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
    async getBudget(req, res) {
      res.json(await services.budgets.getBudget(currentUser(req)));
    },
    async updateBudget(req, res) {
      const input = updateBudgetSettingsSchema.parse(req.body);
      res.json(await services.budgets.updateBudget(currentUser(req), input));
    },
    async listActivity(req, res) {
      const page = paginationQuerySchema.parse(req.query);
      res.json(await services.organizations.listActivity(currentUser(req), page));
    },
  };
}
