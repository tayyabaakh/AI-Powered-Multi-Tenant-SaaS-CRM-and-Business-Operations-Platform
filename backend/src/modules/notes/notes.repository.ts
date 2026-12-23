import { and, asc, count, desc, eq, ilike, or, type SQL } from 'drizzle-orm';
import { toLikePattern } from '../../common/like-pattern.js';
import type { PageRequest } from '../../common/pagination.js';
import { customers, deals, notes, organizationMembers, type Note } from '../../db/schema/index.js';
import type { TenantTransaction } from '../../db/tenant.js';
import type { ListNotesQuery } from './notes.schema.js';

/** Like the other repositories: always inside `withTenantTransaction`. */
export type NoteFilters = Omit<ListNotesQuery, 'page' | 'pageSize'>;

/** A note with what a list needs to know about the records it refers to. */
export interface NoteDetails extends Note {
  customer: { id: string; name: string };
  deal: { id: string; title: string } | null;
  /** Without a name: colleagues' personal data is not available to other members. */
  author: { userId: string; role: string } | null;
}

const isNote = (organizationId: string, id: string): SQL | undefined =>
  and(eq(notes.organizationId, organizationId), eq(notes.id, id));

function matches(organizationId: string, filters: NoteFilters): SQL | undefined {
  const { search, customerId, dealId } = filters;
  const pattern = search && toLikePattern(search);
  return and(
    eq(notes.organizationId, organizationId),
    pattern ? or(ilike(notes.title, pattern), ilike(notes.content, pattern)) : undefined,
    customerId ? eq(notes.customerId, customerId) : undefined,
    dealId ? eq(notes.dealId, dealId) : undefined,
  );
}

const selectDetails = (tx: TenantTransaction) =>
  tx
    .select({
      note: notes,
      customer: { id: customers.id, name: customers.name },
      deal: { id: deals.id, title: deals.title },
      author: { userId: organizationMembers.userId, role: organizationMembers.role },
    })
    .from(notes)
    .innerJoin(
      customers,
      and(eq(customers.organizationId, notes.organizationId), eq(customers.id, notes.customerId)),
    )
    .leftJoin(
      deals,
      and(eq(deals.organizationId, notes.organizationId), eq(deals.id, notes.dealId)),
    )
    .leftJoin(
      organizationMembers,
      and(
        eq(organizationMembers.organizationId, notes.organizationId),
        eq(organizationMembers.userId, notes.createdBy),
      ),
    );

type DetailsRow = Awaited<ReturnType<typeof selectDetails>>[number];
const toDetails = ({ note, ...related }: DetailsRow): NoteDetails => ({ ...note, ...related });

export async function listNotes(
  tx: TenantTransaction,
  organizationId: string,
  filters: NoteFilters,
  { page, pageSize }: PageRequest,
): Promise<{ rows: NoteDetails[]; total: number }> {
  const where = matches(organizationId, filters);
  const rows = await selectDetails(tx)
    .where(where)
    .orderBy(desc(notes.createdAt), asc(notes.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const [counted] = await tx.select({ total: count() }).from(notes).where(where);
  return { rows: rows.map(toDetails), total: counted?.total ?? 0 };
}

export async function findNote(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<NoteDetails | null> {
  const [row] = await selectDetails(tx).where(isNote(organizationId, id));
  return row ? toDetails(row) : null;
}

/** Also locks the row, so that what was checked is still true when it is changed. */
export async function lockNote(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<Note | null> {
  const [row] = await tx.select().from(notes).where(isNote(organizationId, id)).for('update');
  return row ?? null;
}

export async function insertNote(
  tx: TenantTransaction,
  values: typeof notes.$inferInsert,
): Promise<Note> {
  const [row] = await tx.insert(notes).values(values).returning();
  if (!row) {
    throw new Error('Note creation returned no row');
  }
  return row;
}

export async function updateNoteRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
  changes: Partial<Omit<typeof notes.$inferInsert, 'id' | 'organizationId' | 'createdBy'>>,
): Promise<void> {
  await tx.update(notes).set(changes).where(isNote(organizationId, id));
}

export async function deleteNoteRow(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<void> {
  await tx.delete(notes).where(isNote(organizationId, id));
}
