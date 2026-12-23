import { and, asc, count, eq, gte, lt, sql, type SQL } from 'drizzle-orm';
import type { PageRequest } from '../../common/pagination.js';
import { contacts, customers, type Contact } from '../../db/schema/index.js';
import type { TenantTransaction } from '../../db/tenant.js';
import { matchesCustomer, type CustomerFilters } from '../customers/customers.repository.js';
import type { UpdateContactInput } from './contacts.schema.js';

/** Like the customers repository: always inside `withTenantTransaction`. */
const isContact = (organizationId: string, id: string): SQL | undefined =>
  and(eq(contacts.organizationId, organizationId), eq(contacts.id, id));

export async function listContacts(
  tx: TenantTransaction,
  organizationId: string,
  customerId: string,
  { page, pageSize }: PageRequest,
): Promise<{ rows: Contact[]; total: number }> {
  const where = and(
    eq(contacts.organizationId, organizationId),
    eq(contacts.customerId, customerId),
  );
  const rows = await tx
    .select()
    .from(contacts)
    .where(where)
    .orderBy(sql`lower(${contacts.lastName})`, sql`lower(${contacts.firstName})`, asc(contacts.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const [counted] = await tx.select({ total: count() }).from(contacts).where(where);
  return { rows, total: counted?.total ?? 0 };
}

/** Contacts have no assignee of their own, so that filter means the assignee of the customer. */
export async function countContacts(
  tx: TenantTransaction,
  organizationId: string,
  { createdFrom, createdBefore, assignedTo }: CustomerFilters,
): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(contacts)
    .innerJoin(
      customers,
      and(
        eq(customers.organizationId, contacts.organizationId),
        eq(customers.id, contacts.customerId),
      ),
    )
    .where(
      and(
        eq(contacts.organizationId, organizationId),
        matchesCustomer(organizationId, { assignedTo }),
        createdFrom && gte(contacts.createdAt, createdFrom),
        createdBefore && lt(contacts.createdAt, createdBefore),
      ),
    );
  return row?.total ?? 0;
}

export async function findContact(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<Contact | null> {
  const [row] = await tx.select().from(contacts).where(isContact(organizationId, id));
  return row ?? null;
}

export async function insertContact(
  tx: TenantTransaction,
  values: typeof contacts.$inferInsert,
): Promise<Contact> {
  const [row] = await tx.insert(contacts).values(values).returning();
  if (!row) {
    throw new Error('Contact creation returned no row');
  }
  return row;
}

export async function updateContactRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
  changes: UpdateContactInput,
): Promise<Contact | null> {
  const [row] = await tx
    .update(contacts)
    .set(changes)
    .where(isContact(organizationId, id))
    .returning();
  return row ?? null;
}

export async function deleteContactRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<void> {
  await tx.delete(contacts).where(isContact(organizationId, id));
}
