import { AppError } from '../../common/app-error.js';
import { toPagination, type Pagination } from '../../common/pagination.js';
import type { Contact } from '../../db/schema/index.js';
import { withTenantTransaction, type TenantTransaction } from '../../db/tenant.js';
import type { OrganizationContext } from '../../types/express.js';
import { findCustomer } from '../customers/customers.repository.js';
import { lockCustomerFor } from '../customers/customers.service.js';
import type { Permission } from '../rbac/permissions.js';
import {
  deleteContactRow,
  findContact,
  insertContact,
  listContacts,
  updateContactRow,
} from './contacts.repository.js';
import type {
  CreateContactInput,
  ListContactsQuery,
  UpdateContactInput,
} from './contacts.schema.js';

const contactNotFound = (): AppError =>
  new AppError(404, 'CONTACT_NOT_FOUND', 'Contact not found.');

/** A contact counts as assigned to whoever its customer is assigned to. */
async function assertContactAccess(
  tx: TenantTransaction,
  context: OrganizationContext,
  id: string,
  permission: Permission,
): Promise<void> {
  const contact = await findContact(tx, context.organizationId, id);
  if (!contact) {
    throw contactNotFound();
  }
  await lockCustomerFor(tx, context, contact.customerId, permission);
}

export async function getCustomerContacts(
  { organizationId }: OrganizationContext,
  customerId: string,
  query: ListContactsQuery,
): Promise<{ contacts: Contact[]; pagination: Pagination }> {
  return withTenantTransaction(organizationId, async (tx) => {
    if (!(await findCustomer(tx, organizationId, customerId))) {
      throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    }
    const { rows, total } = await listContacts(tx, organizationId, customerId, query);
    return { contacts: rows, pagination: toPagination(query, total) };
  });
}

export async function createContact(
  context: OrganizationContext,
  customerId: string,
  input: CreateContactInput,
): Promise<Contact> {
  const { organizationId } = context;
  return withTenantTransaction(organizationId, async (tx) => {
    await lockCustomerFor(tx, context, customerId, 'contacts:create');
    return insertContact(tx, { ...input, organizationId, customerId });
  });
}

export async function updateContact(
  context: OrganizationContext,
  id: string,
  input: UpdateContactInput,
): Promise<Contact> {
  const { organizationId } = context;
  return withTenantTransaction(organizationId, async (tx) => {
    await assertContactAccess(tx, context, id, 'contacts:update');
    const updated = await updateContactRow(tx, organizationId, id, input);
    if (!updated) {
      throw contactNotFound();
    }
    return updated;
  });
}

export async function deleteContact(context: OrganizationContext, id: string): Promise<void> {
  const { organizationId } = context;
  await withTenantTransaction(organizationId, async (tx) => {
    await assertContactAccess(tx, context, id, 'contacts:delete');
    await deleteContactRow(tx, organizationId, id);
  });
}
