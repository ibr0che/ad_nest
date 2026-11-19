import type { RequestHandler } from 'express';
import type { MeService } from '../services/meService';
import type { OrganizationService } from '../services/organizationService';
import { currentUser } from './currentUser';

export function createMeController(services: {
  me: MeService;
  organizations: OrganizationService;
}): { getMe: RequestHandler; getOrg: RequestHandler } {
  return {
    async getMe(req, res) {
      res.json(await services.me.getMe(currentUser(req)));
    },
    async getOrg(req, res) {
      res.json(await services.organizations.getCurrentOrganization(currentUser(req)));
    },
  };
}
