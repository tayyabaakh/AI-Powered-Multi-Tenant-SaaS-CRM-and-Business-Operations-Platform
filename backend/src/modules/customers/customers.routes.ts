import { Router } from 'express';
import { requireAuth, requireOrgContext } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createCustomerController,
  deleteCustomerController,
  getCustomerController,
  listCustomersController,
  updateCustomerController,
} from './customers.controller.js';
import {
  createCustomerSchema,
  customerParamsSchema,
  listCustomersQuerySchema,
  updateCustomerSchema,
} from './customers.schema.js';

export const customersRouter = Router();

customersRouter.use(requireAuth, requireOrgContext);

customersRouter.get(
  '/',
  requirePermission('customers:read'),
  validateRequest({ query: listCustomersQuerySchema }),
  listCustomersController,
);

customersRouter.post(
  '/',
  requirePermission('customers:create'),
  validateRequest({ body: createCustomerSchema }),
  createCustomerController,
);

customersRouter.get(
  '/:id',
  requirePermission('customers:read'),
  validateRequest({ params: customerParamsSchema }),
  getCustomerController,
);

customersRouter.patch(
  '/:id',
  requirePermission('customers:update'),
  validateRequest({ params: customerParamsSchema, body: updateCustomerSchema }),
  updateCustomerController,
);

customersRouter.delete(
  '/:id',
  requirePermission('customers:delete'),
  validateRequest({ params: customerParamsSchema }),
  deleteCustomerController,
);
