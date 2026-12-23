import { Router } from 'express';
import { requireAuth, requireOrgContext } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validateRequest } from '../../middleware/validate.js';
import {
  createNoteController,
  deleteNoteController,
  getNoteController,
  listNotesController,
  updateNoteController,
} from './notes.controller.js';
import {
  noteParamsSchema,
  createNoteSchema,
  listNotesQuerySchema,
  updateNoteSchema,
} from './notes.schema.js';

export const notesRouter = Router();

notesRouter.use(requireAuth, requireOrgContext);

notesRouter.get(
  '/',
  requirePermission('notes:read'),
  validateRequest({ query: listNotesQuerySchema }),
  listNotesController,
);

notesRouter.post(
  '/',
  requirePermission('notes:manage'),
  validateRequest({ body: createNoteSchema }),
  createNoteController,
);

notesRouter.get(
  '/:id',
  requirePermission('notes:read'),
  validateRequest({ params: noteParamsSchema }),
  getNoteController,
);

notesRouter.patch(
  '/:id',
  requirePermission('notes:manage'),
  validateRequest({ params: noteParamsSchema, body: updateNoteSchema }),
  updateNoteController,
);

notesRouter.delete(
  '/:id',
  requirePermission('notes:manage'),
  validateRequest({ params: noteParamsSchema }),
  deleteNoteController,
);
