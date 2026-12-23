import { Router } from 'express';
import { requireAuth, requireOrgContext } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  getOverviewController,
  getPipelineController,
  getRecentActivityController,
} from './dashboard.controller.js';
import { dashboardQuerySchema } from './dashboard.schema.js';

export const dashboardRouter = Router();

// Figures reveal something about the records behind them, so they need the same permissions.
dashboardRouter.use(
  requireAuth,
  requireOrgContext,
  requirePermission('customers:read'),
  requirePermission('contacts:read'),
  requirePermission('deals:read'),
  requirePermission('activities:read'),
);

const validateQuery = validateRequest({ query: dashboardQuerySchema });

dashboardRouter.get('/overview', validateQuery, getOverviewController);
dashboardRouter.get('/pipeline', validateQuery, getPipelineController);
dashboardRouter.get('/recent-activity', validateQuery, getRecentActivityController);
