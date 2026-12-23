import { z } from 'zod';
import { assertOwn, inOrganization, parseResponse, toParams } from '../../lib/api';
import type { AuthClient } from '../../lib/auth-client';
import { paginationSchema, type Pagination } from '../../lib/pagination';

const noteSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  customerId: z.string(),
  dealId: z.string().nullable(),
  /** The author. */
  createdBy: z.string(),
  title: z.string().nullable(),
  content: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deal: z.object({ id: z.string(), title: z.string() }).nullable(),
});

export type Note = z.infer<typeof noteSchema>;
export type NoteInput = Partial<Pick<Note, 'customerId' | 'dealId' | 'title' | 'content'>>;

export interface NoteQuery {
  customerId: string;
  /** Blank: every note of the customer, including those about its deals. */
  dealId: string;
  page: number;
}

export const NOTES_PER_PAGE = 10;

function parseNote(response: unknown, organizationId: string): Note {
  const { note } = parseResponse(z.object({ note: noteSchema }), response);
  assertOwn(organizationId, [note]);
  return note;
}

const notePath = (id: string): string => `/notes/${encodeURIComponent(id)}`;

export async function listNotes(
  client: AuthClient,
  organizationId: string,
  query: NoteQuery,
): Promise<{ notes: Note[]; pagination: Pagination }> {
  const params = toParams({ ...query, pageSize: NOTES_PER_PAGE });
  const result = parseResponse(
    z.object({ notes: z.array(noteSchema), pagination: paginationSchema }),
    await client.request(`/notes?${params}`, inOrganization(organizationId)),
  );
  assertOwn(organizationId, result.notes);
  return result;
}

export async function createNote(
  client: AuthClient,
  organizationId: string,
  body: NoteInput,
): Promise<Note> {
  const options = { ...inOrganization(organizationId), method: 'POST', body };
  return parseNote(await client.request('/notes', options), organizationId);
}

export async function updateNote(
  client: AuthClient,
  organizationId: string,
  id: string,
  body: NoteInput,
): Promise<Note> {
  const options = { ...inOrganization(organizationId), method: 'PATCH', body };
  return parseNote(await client.request(notePath(id), options), organizationId);
}

export async function deleteNote(
  client: AuthClient,
  organizationId: string,
  id: string,
): Promise<void> {
  await client.request(notePath(id), { ...inOrganization(organizationId), method: 'DELETE' });
}
