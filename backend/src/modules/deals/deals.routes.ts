import { Router } from 'express';
import { requireAuth, requireOrgContext } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createDealController,
  deleteDealController,
  getDealController,
  getDealSummaryController,
  listDealsController,
  updateDealController,
} from './deals.controller.js';
import {
  createDealSchema,
  dealParamsSchema,
  dealSummaryQuerySchema,
  listDealsQuerySchema,
  moveDealSchema,
  updateDealSchema,
} from './deals.schema.js';

export const dealsRouter = Router();

dealsRouter.use(requireAuth, requireOrgContext);

dealsRouter.get(
  '/',
  requirePermission('deals:read'),
  validateRequest({ query: listDealsQuerySchema }),
  listDealsController,
);

dealsRouter.post(
  '/',
  requirePermission('deals:manage'),
  validateRequest({ body: createDealSchema }),
  createDealController,
);

// Before `/:id`, which would take "summary" for an ID.
dealsRouter.get(
  '/summary',
  requirePermission('deals:read'),
  validateRequest({ query: dealSummaryQuerySchema }),
  getDealSummaryController,
);

dealsRouter.get(
  '/:id',
  requirePermission('deals:read'),
  validateRequest({ params: dealParamsSchema }),
  getDealController,
);

dealsRouter.patch(
  '/:id',
  requirePermission('deals:manage'),
  validateRequest({ params: dealParamsSchema, body: updateDealSchema }),
  updateDealController,
);

dealsRouter.patch(
  '/:id/stage',
  requirePermission('deals:manage'),
  validateRequest({ params: dealParamsSchema, body: moveDealSchema }),
  updateDealController,
);

dealsRouter.delete(
  '/:id',
  requirePermission('deals:delete'),
  validateRequest({ params: dealParamsSchema }),
  deleteDealController,
);
