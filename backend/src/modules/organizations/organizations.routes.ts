import { Router } from 'express';
import { requireAuth, requireOrgContext } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createOrganizationController,
  getCurrentOrganizationController,
  listCurrentOrganizationMembersController,
  listMyOrganizationsController,
  selectOrganizationController,
  updateCurrentOrganizationController,
} from './organizations.controller.js';
import {
  createOrganizationSchema,
  selectOrganizationSchema,
  updateOrganizationSchema,
} from './organizations.schema.js';

export const organizationsRouter = Router();

organizationsRouter.get('/', requireAuth, listMyOrganizationsController);

organizationsRouter.post(
  '/',
  requireAuth,
  validateRequest({ body: createOrganizationSchema }),
  createOrganizationController,
);

organizationsRouter.post(
  '/select',
  requireAuth,
  validateRequest({ body: selectOrganizationSchema }),
  selectOrganizationController,
);

organizationsRouter.get(
  '/current',
  requireAuth,
  requireOrgContext,
  requirePermission('org:read'),
  getCurrentOrganizationController,
);

organizationsRouter.patch(
  '/current',
  requireAuth,
  requireOrgContext,
  requirePermission('org:update'),
  validateRequest({ body: updateOrganizationSchema }),
  updateCurrentOrganizationController,
);

organizationsRouter.get(
  '/current/members',
  requireAuth,
  requireOrgContext,
  requirePermission('members:read'),
  listCurrentOrganizationMembersController,
);
