import { and, asc, count, desc, eq, gte, ilike, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { toLikePattern } from '../../common/like-pattern.js';
import type { PageRequest } from '../../common/pagination.js';
import { customers, deals, type Customer } from '../../db/schema/index.js';
import type { TenantTransaction } from '../../db/tenant.js';
import type { CUSTOMER_SORT_FIELDS, UpdateCustomerInput } from './customers.schema.js';

/**
 * Every function runs inside `withTenantTransaction`, so RLS limits it to one organization.
 * The explicit organization condition is a second, independent limit, and uses the indexes.
 */
export interface CustomerFilters {
  search?: string | undefined;
  status?: Customer['status'] | undefined;
  /** `null`: customers without an assignee. */
  assignedTo?: string | null | undefined;
  createdFrom?: Date | undefined;
  createdBefore?: Date | undefined;
}

export interface CustomerOrder {
  sort: (typeof CUSTOMER_SORT_FIELDS)[number];
  order: 'asc' | 'desc';
}

// Ignores case, as people expect of names.
const SORT_COLUMNS: Record<CustomerOrder['sort'], SQL> = {
  name: sql`lower(${customers.name})`,
  company: sql`lower(${customers.company})`,
  status: sql`${customers.status}`,
  createdAt: sql`${customers.createdAt}`,
  updatedAt: sql`${customers.updatedAt}`,
};

const isCustomer = (organizationId: string, id: string): SQL | undefined =>
  and(eq(customers.organizationId, organizationId), eq(customers.id, id));

/** For queries that read from `customers`, also together with other tables. */
export function matchesCustomer(organizationId: string, filters: CustomerFilters): SQL | undefined {
  const { search, status, assignedTo, createdFrom, createdBefore } = filters;
  const pattern = search && toLikePattern(search);
  return and(
    eq(customers.organizationId, organizationId),
    pattern
      ? or(
          ilike(customers.name, pattern),
          ilike(customers.company, pattern),
          ilike(customers.email, pattern),
          ilike(customers.phone, pattern),
        )
      : undefined,
    status && eq(customers.status, status),
    assignedTo === null ? isNull(customers.assignedTo) : undefined,
    assignedTo ? eq(customers.assignedTo, assignedTo) : undefined,
    createdFrom && gte(customers.createdAt, createdFrom),
    createdBefore && lt(customers.createdAt, createdBefore),
  );
}

export async function countCustomers(
  tx: TenantTransaction,
  organizationId: string,
  filters: CustomerFilters,
): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(customers)
    .where(matchesCustomer(organizationId, filters));
  return row?.total ?? 0;
}

/** One page of customers, without counting how many there are. */
export async function findCustomers(
  tx: TenantTransaction,
  organizationId: string,
  filters: CustomerFilters,
  { sort, order }: CustomerOrder,
  { page, pageSize }: PageRequest,
): Promise<Customer[]> {
  const direction = order === 'asc' ? asc : desc;
  return (
    tx
      .select()
      .from(customers)
      .where(matchesCustomer(organizationId, filters))
      // The ID makes the order complete, so no customer is repeated or missing between pages.
      .orderBy(sql`${direction(SORT_COLUMNS[sort])} NULLS LAST`, asc(customers.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize)
  );
}

export async function listCustomers(
  tx: TenantTransaction,
  organizationId: string,
  filters: CustomerFilters,
  order: CustomerOrder,
  page: PageRequest,
): Promise<{ rows: Customer[]; total: number }> {
  const rows = await findCustomers(tx, organizationId, filters, order, page);
  return { rows, total: await countCustomers(tx, organizationId, filters) };
}

export async function findCustomer(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<Customer | null> {
  const [row] = await tx.select().from(customers).where(isCustomer(organizationId, id));
  return row ?? null;
}

/** Also locks the row, so that what was checked is still true when it is changed. */
export async function lockCustomer(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<Customer | null> {
  const [row] = await tx
    .select()
    .from(customers)
    .where(isCustomer(organizationId, id))
    .for('update');
  return row ?? null;
}

export async function insertCustomer(
  tx: TenantTransaction,
  values: typeof customers.$inferInsert,
): Promise<Customer> {
  const [row] = await tx.insert(customers).values(values).returning();
  if (!row) {
    throw new Error('Customer creation returned no row');
  }
  return row;
}

export async function updateCustomerRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
  changes: UpdateCustomerInput,
): Promise<Customer | null> {
  const [row] = await tx
    .update(customers)
    .set(changes)
    .where(isCustomer(organizationId, id))
    .returning();
  return row ?? null;
}

export async function deleteCustomerRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<void> {
  await tx.delete(customers).where(isCustomer(organizationId, id));
}

export async function customerHasDeals(
  tx: TenantTransaction,
  organizationId: string,
  customerId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: deals.id })
    .from(deals)
    .where(and(eq(deals.organizationId, organizationId), eq(deals.customerId, customerId)))
    .limit(1);
  return rows.length > 0;
}
