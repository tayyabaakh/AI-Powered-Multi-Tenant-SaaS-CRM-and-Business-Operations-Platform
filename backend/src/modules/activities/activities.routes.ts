import { Router } from 'express';
import { requireAuth, requireOrgContext } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createActivityController,
  deleteActivityController,
  getActivityController,
  listActivitiesController,
  updateActivityController,
} from './activities.controller.js';
import {
  activityParamsSchema,
  createActivitySchema,
  listActivitiesQuerySchema,
  updateActivitySchema,
} from './activities.schema.js';

export const activitiesRouter = Router();

activitiesRouter.use(requireAuth, requireOrgContext);

activitiesRouter.get(
  '/',
  requirePermission('activities:read'),
  validateRequest({ query: listActivitiesQuerySchema }),
  listActivitiesController,
);

activitiesRouter.post(
  '/',
  requirePermission('activities:manage'),
  validateRequest({ body: createActivitySchema }),
  createActivityController,
);

activitiesRouter.get(
  '/:id',
  requirePermission('activities:read'),
  validateRequest({ params: activityParamsSchema }),
  getActivityController,
);

activitiesRouter.patch(
  '/:id',
  requirePermission('activities:manage'),
  validateRequest({ params: activityParamsSchema, body: updateActivitySchema }),
  updateActivityController,
);

activitiesRouter.delete(
  '/:id',
  requirePermission('activities:manage'),
  validateRequest({ params: activityParamsSchema }),
  deleteActivityController,
);
