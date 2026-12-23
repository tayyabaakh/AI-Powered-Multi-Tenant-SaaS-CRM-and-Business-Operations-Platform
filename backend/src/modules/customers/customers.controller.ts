import type { Request, Response } from 'express';
import { getOrganizationContext } from '../../middleware/organization-context.js';
import type {
  CreateCustomerInput,
  ListCustomersQuery,
  UpdateCustomerInput,
} from './customers.schema.js';
import {
  createCustomer,
  deleteCustomer,
  getCustomer,
  getCustomers,
  updateCustomer,
} from './customers.service.js';

// Express 5 passes rejected promises to the error handler.
type CustomerRequest = Request<{ id: string }>;

export async function listCustomersController(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as ListCustomersQuery;
  res.status(200).json(await getCustomers(getOrganizationContext(req), query));
}

export async function getCustomerController(req: CustomerRequest, res: Response): Promise<void> {
  const context = getOrganizationContext(req);
  res.status(200).json({ customer: await getCustomer(context, req.params.id) });
}

export async function createCustomerController(req: Request, res: Response): Promise<void> {
  const customer = await createCustomer(
    getOrganizationContext(req),
    req.body as CreateCustomerInput,
  );
  res.status(201).json({ customer });
}

export async function updateCustomerController(req: CustomerRequest, res: Response): Promise<void> {
  const context = getOrganizationContext(req);
  const customer = await updateCustomer(context, req.params.id, req.body as UpdateCustomerInput);
  res.status(200).json({ customer });
}

export async function deleteCustomerController(req: CustomerRequest, res: Response): Promise<void> {
  await deleteCustomer(getOrganizationContext(req), req.params.id);
  res.status(204).end();
}
