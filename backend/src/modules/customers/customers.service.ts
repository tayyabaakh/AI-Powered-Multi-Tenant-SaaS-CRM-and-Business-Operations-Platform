import { AppError } from '../../common/app-error.js';
import { toPagination, type Pagination } from '../../common/pagination.js';
import { isForeignKeyViolation } from '../../db/errors.js';
import type { Customer } from '../../db/schema/index.js';
import { withTenantTransaction, type TenantTransaction } from '../../db/tenant.js';
import type { OrganizationContext } from '../../types/express.js';
import { assertCanAssign, invalidAssignee, resolveAssigneeFilter } from '../rbac/assignment.js';
import { canAccessResource, getPermissionScope, type Permission } from '../rbac/permissions.js';
import {
  customerHasDeals,
  deleteCustomerRow,
  findCustomer,
  insertCustomer,
  listCustomers,
  lockCustomer,
  updateCustomerRow,
} from './customers.repository.js';
import type {
  CreateCustomerInput,
  ListCustomersQuery,
  UpdateCustomerInput,
} from './customers.schema.js';

const customerNotFound = (): AppError =>
  new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');

const customerHasDealsError = (): AppError =>
  new AppError(
    409,
    'CUSTOMER_HAS_DEALS',
    'This customer has deals, so it cannot be deleted. Set its status to inactive instead.',
  );

/** The key in PostgreSQL also covers a membership that ends between the check and the write. */
async function mapAssigneeViolation<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    throw isForeignKeyViolation(error, 'customers_org_assignee_fk') ? invalidAssignee() : error;
  }
}

/**
 * Locks a customer of the active organization, after checking that the user may use this
 * permission on it. A customer of another organization looks like one that does not exist.
 */
export async function lockCustomerFor(
  tx: TenantTransaction,
  context: OrganizationContext,
  customerId: string,
  permission: Permission,
): Promise<Customer> {
  const customer = await lockCustomer(tx, context.organizationId, customerId);
  if (!customer) {
    throw customerNotFound();
  }
  const isAssigned = customer.assignedTo === context.userId;
  if (!canAccessResource(context.role, permission, { isAssigned })) {
    throw new AppError(403, 'FORBIDDEN', 'You can change only customers that are assigned to you.');
  }
  return customer;
}

export async function getCustomers(
  { organizationId, userId }: OrganizationContext,
  query: ListCustomersQuery,
): Promise<{ customers: Customer[]; pagination: Pagination }> {
  const { search, status, assignedTo } = query;
  const assignee = resolveAssigneeFilter(assignedTo, userId);
  const { rows, total } = await withTenantTransaction(organizationId, (tx) =>
    listCustomers(tx, organizationId, { search, status, assignedTo: assignee }, query, query),
  );
  return { customers: rows, pagination: toPagination(query, total) };
}

export async function getCustomer(
  { organizationId }: OrganizationContext,
  id: string,
): Promise<Customer> {
  const customer = await withTenantTransaction(organizationId, (tx) =>
    findCustomer(tx, organizationId, id),
  );
  if (!customer) {
    throw customerNotFound();
  }
  return customer;
}

export async function createCustomer(
  context: OrganizationContext,
  input: CreateCustomerInput,
): Promise<Customer> {
  const { organizationId, userId, role } = context;
  // Otherwise members would create customers that they cannot edit afterwards.
  const defaultAssignee = getPermissionScope(role, 'customers:update') === 'all' ? null : userId;
  const assignedTo = input.assignedTo === undefined ? defaultAssignee : input.assignedTo;

  return mapAssigneeViolation(
    withTenantTransaction(organizationId, async (tx) => {
      await assertCanAssign(tx, context, 'customers:update', assignedTo);
      return insertCustomer(tx, { ...input, assignedTo, organizationId });
    }),
  );
}

export async function updateCustomer(
  context: OrganizationContext,
  id: string,
  input: UpdateCustomerInput,
): Promise<Customer> {
  const { organizationId } = context;
  return mapAssigneeViolation(
    withTenantTransaction(organizationId, async (tx) => {
      const customer = await lockCustomerFor(tx, context, id, 'customers:update');
      if (input.assignedTo !== undefined && input.assignedTo !== customer.assignedTo) {
        await assertCanAssign(tx, context, 'customers:update', input.assignedTo);
      }
      const updated = await updateCustomerRow(tx, organizationId, id, input);
      if (!updated) {
        throw customerNotFound();
      }
      return updated;
    }),
  );
}

/**
 * Deletes a customer with its contacts, activities and notes. Nobody can delete one that has
 * deals: for managers that is a rule, and for everyone the foreign key of `deals` prevents it.
 */
export async function deleteCustomer(context: OrganizationContext, id: string): Promise<void> {
  const { organizationId, role } = context;
  try {
    await withTenantTransaction(organizationId, async (tx) => {
      if (!(await lockCustomer(tx, organizationId, id))) {
        throw customerNotFound();
      }
      const hasDeals = await customerHasDeals(tx, organizationId, id);
      if (hasDeals) {
        throw customerHasDealsError();
      }
      if (!canAccessResource(role, 'customers:delete', { isLimitedAllowed: !hasDeals })) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have permission to delete customers.');
      }
      await deleteCustomerRow(tx, organizationId, id);
    });
  } catch (error) {
    // A deal added in the meantime.
    throw isForeignKeyViolation(error, 'deals_org_customer_fk') ? customerHasDealsError() : error;
  }
}
