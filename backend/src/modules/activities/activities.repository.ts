import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { toLikePattern } from '../../common/like-pattern.js';
import type { PageRequest } from '../../common/pagination.js';
import {
  activities,
  contacts,
  customers,
  deals,
  organizationMembers,
  type Activity,
} from '../../db/schema/index.js';
import type { TenantTransaction } from '../../db/tenant.js';
import type { ACTIVITY_SORT_FIELDS, ListActivitiesQuery } from './activities.schema.js';

/**
 * Every function runs inside `withTenantTransaction`, so RLS limits it to one organization.
 * The explicit organization condition is a second, independent limit, and uses the indexes.
 */
export type ActivityFilters = Partial<
  Omit<ListActivitiesQuery, 'assignedTo' | 'sort' | 'order' | 'page' | 'pageSize'>
> & {
  /** `null`: activities without an assignee. */
  assignedTo?: string | null | undefined;
  completedFrom?: Date | undefined;
  completedBefore?: Date | undefined;
};

export interface ActivityOrder {
  sort: (typeof ACTIVITY_SORT_FIELDS)[number];
  order: 'asc' | 'desc';
}

/** An activity with what a list needs to know about the records it refers to. */
export interface ActivityDetails extends Activity {
  isOverdue: boolean;
  customer: { id: string; name: string };
  contact: { id: string; firstName: string; lastName: string } | null;
  deal: { id: string; title: string } | null;
  /** Without a name: colleagues' personal data is not available to other members. */
  assignee: { userId: string; role: string } | null;
}

const SORT_COLUMNS: Record<ActivityOrder['sort'], SQL> = {
  dueAt: sql`${activities.dueAt}`,
  completedAt: sql`${activities.completedAt}`,
  priority: sql`${activities.priority}`,
  title: sql`lower(${activities.title})`,
  createdAt: sql`${activities.createdAt}`,
  updatedAt: sql`${activities.updatedAt}`,
};

/** The only definitions of overdue and upcoming. What has no due time is neither. */
const DUE = {
  overdue: sql<boolean>`(${activities.status} = 'pending' AND ${activities.dueAt} IS NOT NULL AND ${activities.dueAt} < now())`,
  upcoming: sql<boolean>`(${activities.status} = 'pending' AND ${activities.dueAt} IS NOT NULL AND ${activities.dueAt} >= now())`,
};

const isActivity = (organizationId: string, id: string): SQL | undefined =>
  and(eq(activities.organizationId, organizationId), eq(activities.id, id));

const ofCustomer = and(
  eq(customers.organizationId, activities.organizationId),
  eq(customers.id, activities.customerId),
);

function matches(organizationId: string, filters: ActivityFilters): SQL | undefined {
  const { search, type, status, priority, assignedTo, customerId, dealId, due } = filters;
  const { dueFrom, dueBefore, completedFrom, completedBefore } = filters;
  const pattern = search && toLikePattern(search);
  return and(
    eq(activities.organizationId, organizationId),
    pattern ? or(ilike(activities.title, pattern), ilike(customers.name, pattern)) : undefined,
    type && eq(activities.type, type),
    status && eq(activities.status, status),
    priority && eq(activities.priority, priority),
    assignedTo === null ? isNull(activities.assignedTo) : undefined,
    assignedTo ? eq(activities.assignedTo, assignedTo) : undefined,
    customerId ? eq(activities.customerId, customerId) : undefined,
    dealId ? eq(activities.dealId, dealId) : undefined,
    due && DUE[due],
    dueFrom && gte(activities.dueAt, dueFrom),
    dueBefore && lt(activities.dueAt, dueBefore),
    completedFrom && gte(activities.completedAt, completedFrom),
    completedBefore && lt(activities.completedAt, completedBefore),
  );
}

const selectDetails = (tx: TenantTransaction) =>
  tx
    .select({
      activity: activities,
      isOverdue: DUE.overdue,
      customer: { id: customers.id, name: customers.name },
      contact: { id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName },
      deal: { id: deals.id, title: deals.title },
      assignee: { userId: organizationMembers.userId, role: organizationMembers.role },
    })
    .from(activities)
    .innerJoin(customers, ofCustomer)
    .leftJoin(
      contacts,
      and(
        eq(contacts.organizationId, activities.organizationId),
        eq(contacts.id, activities.contactId),
      ),
    )
    .leftJoin(
      deals,
      and(eq(deals.organizationId, activities.organizationId), eq(deals.id, activities.dealId)),
    )
    .leftJoin(
      organizationMembers,
      and(
        eq(organizationMembers.organizationId, activities.organizationId),
        eq(organizationMembers.userId, activities.assignedTo),
      ),
    );

type DetailsRow = Awaited<ReturnType<typeof selectDetails>>[number];
const toDetails = ({ activity, ...related }: DetailsRow): ActivityDetails => ({
  ...activity,
  ...related,
});

/** One page of activities, without counting how many there are. */
export async function findActivities(
  tx: TenantTransaction,
  organizationId: string,
  filters: ActivityFilters,
  { sort, order }: ActivityOrder,
  { page, pageSize }: PageRequest,
): Promise<ActivityDetails[]> {
  const direction = order === 'asc' ? asc : desc;
  const rows = await selectDetails(tx)
    .where(matches(organizationId, filters))
    // The ID makes the order complete, so no activity is repeated or missing between pages.
    .orderBy(sql`${direction(SORT_COLUMNS[sort])} NULLS LAST`, asc(activities.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return rows.map(toDetails);
}

export async function listActivities(
  tx: TenantTransaction,
  organizationId: string,
  filters: ActivityFilters,
  order: ActivityOrder,
  page: PageRequest,
): Promise<{ rows: ActivityDetails[]; total: number }> {
  const rows = await findActivities(tx, organizationId, filters, order, page);
  const [counted] = await tx
    .select({ total: count() })
    .from(activities)
    .innerJoin(customers, ofCustomer)
    .where(matches(organizationId, filters));
  return { rows, total: counted?.total ?? 0 };
}

export async function countDueActivities(
  tx: TenantTransaction,
  organizationId: string,
  filters: ActivityFilters,
): Promise<{ overdue: number; upcoming: number }> {
  const counted = (condition: SQL) => sql<number>`(count(*) FILTER (WHERE ${condition}))::int`;
  const [row] = await tx
    .select({ overdue: counted(DUE.overdue), upcoming: counted(DUE.upcoming) })
    .from(activities)
    .innerJoin(customers, ofCustomer)
    .where(matches(organizationId, filters));
  return row ?? { overdue: 0, upcoming: 0 };
}

export async function findActivity(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<ActivityDetails | null> {
  const [row] = await selectDetails(tx).where(isActivity(organizationId, id));
  return row ? toDetails(row) : null;
}

/** Also locks the row, so that what was checked is still true when it is changed. */
export async function lockActivity(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<Activity | null> {
  const [row] = await tx
    .select()
    .from(activities)
    .where(isActivity(organizationId, id))
    .for('update');
  return row ?? null;
}

export async function insertActivity(
  tx: TenantTransaction,
  values: typeof activities.$inferInsert,
): Promise<Activity> {
  const [row] = await tx.insert(activities).values(values).returning();
  if (!row) {
    throw new Error('Activity creation returned no row');
  }
  return row;
}

export async function updateActivityRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
  changes: Partial<Omit<typeof activities.$inferInsert, 'id' | 'organizationId'>>,
): Promise<void> {
  await tx.update(activities).set(changes).where(isActivity(organizationId, id));
}

export async function deleteActivityRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<void> {
  await tx.delete(activities).where(isActivity(organizationId, id));
}

/** Before a deal moves to another customer, whose contacts are other people. */
export async function clearContactsOfDeal(
  tx: TenantTransaction,
  organizationId: string,
  dealId: string,
): Promise<void> {
  await tx
    .update(activities)
    .set({ contactId: null })
    .where(
      and(
        eq(activities.organizationId, organizationId),
        eq(activities.dealId, dealId),
        isNotNull(activities.contactId),
      ),
    );
}
