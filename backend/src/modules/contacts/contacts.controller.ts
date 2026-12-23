import type { Request, Response } from 'express';
import { getOrganizationContext } from '../../middleware/organization-context.js';
import type {
  CreateContactInput,
  ListContactsQuery,
  UpdateContactInput,
} from './contacts.schema.js';
import {
  createContact,
  deleteContact,
  getCustomerContacts,
  updateContact,
} from './contacts.service.js';

type CustomerContactsRequest = Request<{ customerId: string }>;
type ContactRequest = Request<{ id: string }>;

export async function listContactsController(
  req: CustomerContactsRequest,
  res: Response,
): Promise<void> {
  const query = req.query as unknown as ListContactsQuery;
  const context = getOrganizationContext(req);
  res.status(200).json(await getCustomerContacts(context, req.params.customerId, query));
}

export async function createContactController(
  req: CustomerContactsRequest,
  res: Response,
): Promise<void> {
  const { customerId } = req.params;
  const context = getOrganizationContext(req);
  const contact = await createContact(context, customerId, req.body as CreateContactInput);
  res.status(201).json({ contact });
}

export async function updateContactController(req: ContactRequest, res: Response): Promise<void> {
  const context = getOrganizationContext(req);
  const contact = await updateContact(context, req.params.id, req.body as UpdateContactInput);
  res.status(200).json({ contact });
}

export async function deleteContactController(req: ContactRequest, res: Response): Promise<void> {
  await deleteContact(getOrganizationContext(req), req.params.id);
  res.status(204).end();
}
