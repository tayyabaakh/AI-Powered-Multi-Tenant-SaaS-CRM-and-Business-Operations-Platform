import type { Request, Response } from 'express';
import { getOrganizationContext } from '../../middleware/organization-context.js';
import type { CreateNoteInput, ListNotesQuery, UpdateNoteInput } from './notes.schema.js';
import { createNote, deleteNote, getNote, getNotes, updateNote } from './notes.service.js';

type NoteRequest = Request<{ id: string }>;

export async function listNotesController(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as ListNotesQuery;
  res.status(200).json(await getNotes(getOrganizationContext(req), query));
}

export async function getNoteController(req: NoteRequest, res: Response): Promise<void> {
  res.status(200).json({ note: await getNote(getOrganizationContext(req), req.params.id) });
}

export async function createNoteController(req: Request, res: Response): Promise<void> {
  const note = await createNote(getOrganizationContext(req), req.body as CreateNoteInput);
  res.status(201).json({ note });
}

export async function updateNoteController(req: NoteRequest, res: Response): Promise<void> {
  const input = req.body as UpdateNoteInput;
  const note = await updateNote(getOrganizationContext(req), req.params.id, input);
  res.status(200).json({ note });
}

export async function deleteNoteController(req: NoteRequest, res: Response): Promise<void> {
  await deleteNote(getOrganizationContext(req), req.params.id);
  res.status(204).end();
}
