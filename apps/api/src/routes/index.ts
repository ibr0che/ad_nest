import { Router, type RequestHandler } from 'express';
import { createAdminController } from '../controllers/adminController';
import { getHealth } from '../controllers/healthController';
import { createMeController } from '../controllers/meController';
import { requireRole } from '../middleware/requireRole';
import type { Repositories } from '../repositories/types';
import { createAdminService } from '../services/adminService';
import { createBudgetService } from '../services/budgetService';
import { createInviteService } from '../services/inviteService';
import { createMeService } from '../services/meService';
import { createOrganizationService } from '../services/organizationService';

type Deps = {
  repos: Repositories;
  authenticate: RequestHandler;
  /** Where invitation emails send people, e.g. http://localhost:5173 */
  webOrigin: string;
};

/** All `/api/v1` routes. Routes only wire middleware to controllers. */
export function createV1Router({ repos, authenticate, webOrigin }: Deps): Router {
  const invites = createInviteService(repos, { webOrigin });
  const me = createMeController({
    me: createMeService(repos),
    organizations: createOrganizationService(repos),
    invites,
    budgets: createBudgetService(repos),
  });
  const admin = createAdminController(createAdminService(repos), invites);

  const router = Router();

  // Public
  router.get('/health', getHealth);

  // Everything below requires a valid token.
  router.use(authenticate);
  router.get('/me', me.getMe);
  router.get('/org', me.getOrg);
  router.get('/org/members', me.listMembers);
  router.post('/org/members/invite', me.inviteMember);
  router.patch('/org/members/:id', me.updateMember);
  router.get('/org/activity', me.listActivity);
  router.get('/org/budget', me.getBudget);
  router.put('/org/budget', me.updateBudget);

  const adminRouter = Router();
  adminRouter.use(requireRole('admin'));
  adminRouter.get('/organizations', admin.listOrganizations);
  adminRouter.post('/organizations', admin.createOrganization);
  adminRouter.delete('/organizations/:id', admin.deleteOrganization);
  adminRouter.get('/users', admin.listUsers);
  adminRouter.post('/users/invite', admin.inviteUser);
  adminRouter.patch('/users/:id', admin.updateUser);
  adminRouter.get('/audit-log', admin.listAuditLog);
  router.use('/admin', adminRouter);

  return router;
}
