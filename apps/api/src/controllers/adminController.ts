import type { RequestHandler } from 'express';
import { paginationQuerySchema, updateUserSchema, userIdParamsSchema } from '@adnest/shared';
import type { AdminService } from '../services/adminService';
import { currentUser } from './currentUser';

type AdminController = Record<
  'listOrganizations' | 'listUsers' | 'updateUser' | 'listAuditLog',
  RequestHandler
>;

export function createAdminController(admin: AdminService): AdminController {
  return {
    async listOrganizations(req, res) {
      res.json(await admin.listOrganizations(paginationQuerySchema.parse(req.query)));
    },
    async listUsers(req, res) {
      res.json(await admin.listUsers(paginationQuerySchema.parse(req.query)));
    },
    async updateUser(req, res) {
      const { id } = userIdParamsSchema.parse(req.params);
      const input = updateUserSchema.parse(req.body);
      res.json(await admin.updateUser(currentUser(req), id, input));
    },
    async listAuditLog(req, res) {
      res.json(await admin.listAuditLog(paginationQuerySchema.parse(req.query)));
    },
  };
}
