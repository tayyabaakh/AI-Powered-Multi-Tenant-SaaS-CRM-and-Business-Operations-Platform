import { AppError } from '../../common/app-error.js';
import { isForeignKeyViolation } from '../../db/errors.js';
import type { TenantTransaction } from '../../db/tenant.js';
import { findContact } from '../contacts/contacts.repository.js';
import { findCustomer } from '../customers/customers.repository.js';
import { findDeal } from '../deals/deals.repository.js';

/** What a deal, an activity or a note is about. */
export interface Associations {
  customerId: string;
  contactId: string | null;
  dealId: string | null;
}

export type AssociationsChange = {
  [Field in keyof Associations]?: Associations[Field] | undefined;
};

const invalidField = (field: keyof Associations, message: string): AppError =>
  new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', {
    fieldErrors: { [field]: [message] },
  });
// None of them says whether the record exists elsewhere.
const invalidCustomer = (): AppError =>
  invalidField('customerId', 'Choose a customer of this organization');
const invalidContact = (): AppError =>
  invalidField('contactId', 'Choose a contact of the selected customer');
const invalidDeal = (): AppError =>
  invalidField('dealId', 'Choose a deal of the selected customer');

/**
 * Applies a change. A contact and a deal belong to one customer, so another customer starts
 * without them, unless the change names new ones.
 */
export function changeAssociations(
  current: Associations,
  change: AssociationsChange,
): Associations {
  const customerId = change.customerId ?? current.customerId;
  const isSameCustomer = customerId === current.customerId;
  const next = (field: 'contactId' | 'dealId'): string | null =>
    change[field] === undefined ? (isSameCustomer ? current[field] : null) : change[field];
  return { customerId, contactId: next('contactId'), dealId: next('dealId') };
}

export const isSameAssociation = (a: Associations, b: Associations): boolean =>
  a.customerId === b.customerId && a.contactId === b.contactId && a.dealId === b.dealId;

/** The customer must be in this organization, and the contact and the deal belong to it. */
export async function assertAssociations(
  tx: TenantTransaction,
  organizationId: string,
  { customerId, contactId, dealId }: Associations,
): Promise<void> {
  if (!(await findCustomer(tx, organizationId, customerId))) {
    throw invalidCustomer();
  }
  if (contactId && (await findContact(tx, organizationId, contactId))?.customerId !== customerId) {
    throw invalidContact();
  }
  if (dealId && (await findDeal(tx, organizationId, dealId))?.customerId !== customerId) {
    throw invalidDeal();
  }
}

/** The keys in PostgreSQL also cover a record that disappears between the check and the write. */
export async function mapAssociationViolations<T>(
  table: 'deals' | 'activities' | 'notes',
  operation: Promise<T>,
): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    if (isForeignKeyViolation(error, `${table}_org_customer_fk`)) throw invalidCustomer();
    if (isForeignKeyViolation(error, `${table}_org_customer_contact_fk`)) throw invalidContact();
    if (
      isForeignKeyViolation(error, `${table}_org_customer_deal_fk`) ||
      isForeignKeyViolation(error, `${table}_org_deal_fk`)
    ) {
      throw invalidDeal();
    }
    throw error;
  }
}
