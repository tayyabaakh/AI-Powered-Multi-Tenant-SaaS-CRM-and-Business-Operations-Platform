import type { OrganizationRole } from '../organizations/organizations-api';
import type { Customer } from './customers-api';

/** What to offer on screen. Only the API decides what is allowed; it checks every request. */
const MANAGES_ALL: readonly OrganizationRole[] = ['owner', 'admin', 'manager'];

export const canManageAll = (role: OrganizationRole): boolean => MANAGES_ALL.includes(role);

export const canCreateCustomers = (role: OrganizationRole): boolean => role !== 'viewer';

/** Also for adding and editing the contacts of the customer. */
export const canEditCustomer = (
  role: OrganizationRole,
  userId: string,
  customer: Customer,
): boolean => canManageAll(role) || (role === 'member' && customer.assignedTo === userId);
