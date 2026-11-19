import { Router, type RequestHandler } from 'express';
import { createAdminController } from '../controllers/adminController';
import { getHealth } from '../controllers/healthController';
import { createMeController } from '../controllers/meController';
import { requireRole } from '../middleware/requireRole';
import type { Repositories } from '../repositories/types';
import { createAdminService } from '../services/adminService';
import { createMeService } from '../services/meService';
import { createOrganizationService } from '../services/organizationService';

type Deps = {
  repos: Repositories;
  authenticate: RequestHandler;
};

/** All `/api/v1` routes. Routes only wire middleware to controllers. */
export function createV1Router({ repos, authenticate }: Deps): Router {
  const me = createMeController({
    me: createMeService(repos),
    organizations: createOrganizationService(repos),
  });
  const admin = createAdminController(createAdminService(repos));

  const router = Router();

  // Public
  router.get('/health', getHealth);

  // Everything below requires a valid token.
  router.use(authenticate);
  router.get('/me', me.getMe);
  router.get('/org', me.getOrg);

  const adminRouter = Router();
  adminRouter.use(requireRole('admin'));
  adminRouter.get('/organizations', admin.listOrganizations);
  adminRouter.get('/users', admin.listUsers);
  adminRouter.patch('/users/:id', admin.updateUser);
  adminRouter.get('/audit-log', admin.listAuditLog);
  router.use('/admin', adminRouter);

  return router;
}
