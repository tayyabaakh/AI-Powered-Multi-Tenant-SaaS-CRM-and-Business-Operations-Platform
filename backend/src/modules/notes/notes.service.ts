import { AppError } from '../../common/app-error.js';
import { toPagination, type Pagination } from '../../common/pagination.js';
import type { Note } from '../../db/schema/index.js';
import { withTenantTransaction, type TenantTransaction } from '../../db/tenant.js';
import type { OrganizationContext } from '../../types/express.js';
import {
  assertAssociations,
  changeAssociations,
  isSameAssociation,
  mapAssociationViolations,
} from '../associations/associations.js';
import { canAccessResource } from '../rbac/permissions.js';
import {
  deleteNoteRow,
  findNote,
  insertNote,
  listNotes,
  lockNote,
  updateNoteRow,
  type NoteDetails,
} from './notes.repository.js';
import type { CreateNoteInput, ListNotesQuery, UpdateNoteInput } from './notes.schema.js';

const noteNotFound = (): AppError => new AppError(404, 'NOTE_NOT_FOUND', 'Note not found.');

/**
 * Locks a note of the active organization, after checking that the user may change it: members
 * only what they wrote. A note of another organization looks like one that does not exist.
 */
async function lockNoteForEditing(
  tx: TenantTransaction,
  { organizationId, userId, role }: OrganizationContext,
  id: string,
): Promise<Note> {
  const note = await lockNote(tx, organizationId, id);
  if (!note) {
    throw noteNotFound();
  }
  if (!canAccessResource(role, 'notes:manage', { isAssigned: note.createdBy === userId })) {
    throw new AppError(403, 'FORBIDDEN', 'You can change only notes that you wrote.');
  }
  return note;
}

async function readNote(
  tx: TenantTransaction,
  organizationId: string,
  id: string,
): Promise<NoteDetails> {
  const note = await findNote(tx, organizationId, id);
  if (!note) {
    throw noteNotFound();
  }
  return note;
}

export async function getNotes(
  { organizationId }: OrganizationContext,
  query: ListNotesQuery,
): Promise<{ notes: NoteDetails[]; pagination: Pagination }> {
  const { rows, total } = await withTenantTransaction(organizationId, (tx) =>
    listNotes(tx, organizationId, query, query),
  );
  return { notes: rows, pagination: toPagination(query, total) };
}

export async function getNote(
  { organizationId }: OrganizationContext,
  id: string,
): Promise<NoteDetails> {
  return withTenantTransaction(organizationId, (tx) => readNote(tx, organizationId, id));
}

export async function createNote(
  { organizationId, userId }: OrganizationContext,
  input: CreateNoteInput,
): Promise<NoteDetails> {
  const { customerId, dealId = null } = input;
  return mapAssociationViolations(
    'notes',
    withTenantTransaction(organizationId, async (tx) => {
      await assertAssociations(tx, organizationId, { customerId, contactId: null, dealId });
      const { id } = await insertNote(tx, { ...input, organizationId, createdBy: userId });
      return readNote(tx, organizationId, id);
    }),
  );
}

export async function updateNote(
  context: OrganizationContext,
  id: string,
  input: UpdateNoteInput,
): Promise<NoteDetails> {
  const { organizationId } = context;
  return mapAssociationViolations(
    'notes',
    withTenantTransaction(organizationId, async (tx) => {
      const note = await lockNoteForEditing(tx, context, id);
      const before = { customerId: note.customerId, contactId: null, dealId: note.dealId };
      const after = changeAssociations(before, input);
      if (!isSameAssociation(before, after)) {
        await assertAssociations(tx, organizationId, after);
      }
      const { customerId, dealId } = after;
      await updateNoteRow(tx, organizationId, id, { ...input, customerId, dealId });
      return readNote(tx, organizationId, id);
    }),
  );
}

export async function deleteNote(context: OrganizationContext, id: string): Promise<void> {
  await withTenantTransaction(context.organizationId, async (tx) => {
    await lockNoteForEditing(tx, context, id);
    await deleteNoteRow(tx, context.organizationId, id);
  });
}
