import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { DealStage } from '../../common/deal-pipeline.js';
import { toLikePattern } from '../../common/like-pattern.js';
import type { PageRequest } from '../../common/pagination.js';
import {
  contacts,
  customers,
  deals,
  dealStageChanges,
  organizationMembers,
  type Deal,
  type DealStageChange,
} from '../../db/schema/index.js';
import type { TenantTransaction } from '../../db/tenant.js';
import type { DEAL_SORT_FIELDS, DealFilterQuery } from './deals.schema.js';

/**
 * Every function runs inside `withTenantTransaction`, so RLS limits it to one organization.
 * The explicit organization condition is a second, independent limit, and uses the indexes.
 */
export type DealFilters = Omit<DealFilterQuery, 'assignedTo'> & {
  /** `null`: deals without an assignee. */
  assignedTo?: string | null | undefined;
  createdFrom?: Date | undefined;
  createdBefore?: Date | undefined;
};

export interface DealOrder {
  sort: (typeof DEAL_SORT_FIELDS)[number];
  order: 'asc' | 'desc';
}

/** A deal with what a list needs to know about the records it refers to. */
export interface DealDetails extends Deal {
  customer: { id: string; name: string };
  contact: { id: string; firstName: string; lastName: string } | null;
  /** Without a name: colleagues' personal data is not available to other members. */
  assignee: { userId: string; role: string } | null;
}

/** Deals in one stage and currency. Amounts are exact decimal text. */
export interface StageSummary {
  stage: DealStage;
  currency: string;
  count: number;
  value: string;
  weightedValue: string;
}

/** Totals of one currency. Amounts are exact decimal text. */
export interface CurrencySummary {
  currency: string;
  openCount: number;
  openValue: string;
  weightedValue: string;
  wonCount: number;
  wonValue: string;
  lostCount: number;
  lostValue: string;
}

const SORT_COLUMNS: Record<DealOrder['sort'], SQL> = {
  title: sql`lower(${deals.title})`,
  customer: sql`lower(${customers.name})`,
  value: sql`${deals.value}`,
  stage: sql`${deals.stage}`,
  probability: sql`${deals.probability}`,
  expectedCloseDate: sql`${deals.expectedCloseDate}`,
  createdAt: sql`${deals.createdAt}`,
  updatedAt: sql`${deals.updatedAt}`,
};

const isDeal = (organizationId: string, id: string): SQL | undefined =>
  and(eq(deals.organizationId, organizationId), eq(deals.id, id));

const ofCustomer = and(
  eq(customers.organizationId, deals.organizationId),
  eq(customers.id, deals.customerId),
);

function matches(organizationId: string, filters: DealFilters): SQL | undefined {
  const { search, stage, assignedTo, customerId, currency, minValue, maxValue } = filters;
  const { expectedCloseFrom, expectedCloseTo, createdFrom, createdBefore } = filters;
  const pattern = search && toLikePattern(search);
  return and(
    eq(deals.organizationId, organizationId),
    pattern ? or(ilike(deals.title, pattern), ilike(customers.name, pattern)) : undefined,
    stage && eq(deals.stage, stage),
    assignedTo === null ? isNull(deals.assignedTo) : undefined,
    assignedTo ? eq(deals.assignedTo, assignedTo) : undefined,
    customerId ? eq(deals.customerId, customerId) : undefined,
    expectedCloseFrom ? gte(deals.expectedCloseDate, expectedCloseFrom) : undefined,
    expectedCloseTo ? lte(deals.expectedCloseDate, expectedCloseTo) : undefined,
    currency && eq(deals.currency, currency),
    minValue ? gte(deals.value, minValue) : undefined,
    maxValue ? lte(deals.value, maxValue) : undefined,
    createdFrom && gte(deals.createdAt, createdFrom),
    createdBefore && lt(deals.createdAt, createdBefore),
  );
}

const selectDetails = (tx: TenantTransaction) =>
  tx
    .select({
      deal: deals,
      customer: { id: customers.id, name: customers.name },
      contact: { id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName },
      assignee: { userId: organizationMembers.userId, role: organizationMembers.role },
    })
    .from(deals)
    .innerJoin(customers, ofCustomer)
    .leftJoin(
      contacts,
      and(eq(contacts.organizationId, deals.organizationId), eq(contacts.id, deals.contactId)),
    )
    .leftJoin(
      organizationMembers,
      and(
        eq(organizationMembers.organizationId, deals.organizationId),
        eq(organizationMembers.userId, deals.assignedTo),
      ),
    );

type DetailsRow = Awaited<ReturnType<typeof selectDetails>>[number];
const toDetails = ({ deal, ...related }: DetailsRow): DealDetails => ({ ...deal, ...related });

/** One page of deals, without counting how many there are. */
export async function findDeals(
  tx: TenantTransaction,
  organizationId: string,
  filters: DealFilters,
  { sort, order }: DealOrder,
  { page, pageSize }: PageRequest,
): Promise<DealDetails[]> {
  const direction = order === 'asc' ? asc : desc;
  const rows = await selectDetails(tx)
    .where(matches(organizationId, filters))
    .orderBy(
      // Amounts of different currencies cannot be compared, so each currency is a block.
      ...(sort === 'value' ? [asc(deals.currency)] : []),
      sql`${direction(SORT_COLUMNS[sort])} NULLS LAST`,
      // The ID makes the order complete, so no deal is repeated or missing between pages.
      asc(deals.id),
    )
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return rows.map(toDetails);
}

export async function listDeals(
  tx: TenantTransaction,
  organizationId: string,
  filters: DealFilters,
  order: DealOrder,
  page: PageRequest,
): Promise<{ rows: DealDetails[]; total: number }> {
  const rows = await findDeals(tx, organizationId, filters, order, page);
  const [counted] = await tx
    .select({ total: count() })
    .from(deals)
    .innerJoin(customers, ofCustomer)
    .where(matches(organizationId, filters));
  return { rows, total: counted?.total ?? 0 };
}

/** Value × probability. Round only the sum, not each deal. */
const weighted = sql`${deals.value} * ${deals.probability} / 100.0`;

/** Counts and adds up per stage and currency. Leaves out combinations without deals. */
export async function summarizeStages(
  tx: TenantTransaction,
  organizationId: string,
  filters: DealFilters,
): Promise<StageSummary[]> {
  return tx
    .select({
      stage: deals.stage,
      currency: deals.currency,
      count: count(),
      value: sql<string>`sum(${deals.value})::text`,
      weightedValue: sql<string>`round(sum(${weighted}), 2)::text`,
    })
    .from(deals)
    .innerJoin(customers, ofCustomer)
    .where(matches(organizationId, filters))
    .groupBy(deals.stage, deals.currency)
    .orderBy(asc(deals.stage), asc(deals.currency));
}

/** Adds up in PostgreSQL, where `numeric` is exact. Never mixes currencies. */
export async function summarizeDeals(
  tx: TenantTransaction,
  organizationId: string,
  filters: DealFilters,
): Promise<CurrencySummary[]> {
  const isOpen = sql`${deals.stage} NOT IN ('closed_won', 'closed_lost')`;
  const counted = (condition: SQL) => sql<number>`(count(*) FILTER (WHERE ${condition}))::int`;
  const total = (amount: SQL, condition: SQL) =>
    sql<string>`round(coalesce(sum(${amount}) FILTER (WHERE ${condition}), 0), 2)::text`;
  const value = sql`${deals.value}`;
  const isWon = sql`${deals.stage} = 'closed_won'`;
  const isLost = sql`${deals.stage} = 'closed_lost'`;
  return tx
    .select({
      currency: deals.currency,
      openCount: counted(isOpen),
      openValue: total(value, isOpen),
      weightedValue: total(weighted, isOpen),
      wonCount: counted(isWon),
      wonValue: total(value, isWon),
      lostCount: counted(isLost),
      lostValue: total(value, isLost),
    })
    .from(deals)
    .innerJoin(customers, ofCustomer)
    .where(matches(organizationId, filters))
    .groupBy(deals.currency)
    .orderBy(asc(deals.currency));
}

export async function findDeal(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<DealDetails | null> {
  const [row] = await selectDetails(tx).where(isDeal(organizationId, id));
  return row ? toDetails(row) : null;
}

/** Also locks the row, so that what was checked is still true when it is changed. */
export async function lockDeal(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<Deal | null> {
  const [row] = await tx.select().from(deals).where(isDeal(organizationId, id)).for('update');
  return row ?? null;
}

export async function insertDeal(
  tx: TenantTransaction,
  values: typeof deals.$inferInsert,
): Promise<Deal> {
  const [row] = await tx.insert(deals).values(values).returning();
  if (!row) {
    throw new Error('Deal creation returned no row');
  }
  return row;
}

export async function updateDealRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
  changes: Partial<Omit<typeof deals.$inferInsert, 'id' | 'organizationId' | 'createdBy'>>,
): Promise<void> {
  await tx.update(deals).set(changes).where(isDeal(organizationId, id));
}

export async function deleteDealRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<void> {
  await tx.delete(deals).where(isDeal(organizationId, id));
}

export async function insertStageChange(
  tx: TenantTransaction,
  values: typeof dealStageChanges.$inferInsert,
): Promise<void> {
  await tx.insert(dealStageChanges).values(values);
}

/** Newest first. */
export async function listStageChanges(
  tx: TenantTransaction,
  organizationId: string,
  dealId: string,
  limit: number,
): Promise<DealStageChange[]> {
  return tx
    .select()
    .from(dealStageChanges)
    .where(
      and(eq(dealStageChanges.organizationId, organizationId), eq(dealStageChanges.dealId, dealId)),
    )
    .orderBy(desc(dealStageChanges.changedAt), asc(dealStageChanges.id))
    .limit(limit);
}
