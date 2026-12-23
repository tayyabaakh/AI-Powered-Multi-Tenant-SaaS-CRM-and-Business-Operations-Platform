import { Router } from 'express';
import { requireAuth, requireOrgContext } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createContactController,
  deleteContactController,
  listContactsController,
  updateContactController,
} from './contacts.controller.js';
import {
  contactParamsSchema,
  createContactSchema,
  customerContactsParamsSchema,
  listContactsQuerySchema,
  updateContactSchema,
} from './contacts.schema.js';

/** Mounted at `/customers/:customerId/contacts`. */
export const customerContactsRouter = Router({ mergeParams: true });

customerContactsRouter.use(requireAuth, requireOrgContext);

customerContactsRouter.get(
  '/',
  requirePermission('contacts:read'),
  validateRequest({ params: customerContactsParamsSchema, query: listContactsQuerySchema }),
  listContactsController,
);

customerContactsRouter.post(
  '/',
  requirePermission('contacts:create'),
  validateRequest({ params: customerContactsParamsSchema, body: createContactSchema }),
  createContactController,
);

/** Mounted at `/contacts`. */
export const contactsRouter = Router();

contactsRouter.use(requireAuth, requireOrgContext);

contactsRouter.patch(
  '/:id',
  requirePermission('contacts:update'),
  validateRequest({ params: contactParamsSchema, body: updateContactSchema }),
  updateContactController,
);

contactsRouter.delete(
  '/:id',
  requirePermission('contacts:delete'),
  validateRequest({ params: contactParamsSchema }),
  deleteContactController,
);
