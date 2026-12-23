import { z } from 'zod';
import {
  AT_LEAST_ONE_FIELD,
  atLeastOneField,
  optionalText,
  pageQuery,
  requiredText,
  searchText,
  uuid,
} from '../../common/validation.js';

/** Newest first. The notes of a customer include those of its deals. */
export const listNotesQuerySchema = z
  .object({
    ...pageQuery,
    search: searchText,
    customerId: uuid('customerId').optional(),
    dealId: uuid('dealId').optional(),
  })
  .strict();

const details = {
  title: optionalText('Title', 200),
  dealId: uuid('dealId').nullable().optional(),
};

// Strict: a request that names an organization, an author, or any unknown field, is refused.
export const createNoteSchema = z
  .object({ customerId: uuid('customerId'), content: requiredText('Content', 10_000), ...details })
  .strict();

export const updateNoteSchema = z
  .object({
    customerId: uuid('customerId').optional(),
    content: requiredText('Content', 10_000).optional(),
    ...details,
  })
  .strict()
  .refine(atLeastOneField, AT_LEAST_ONE_FIELD);

export const noteParamsSchema = z.object({ id: uuid('Note ID') });

export type ListNotesQuery = z.infer<typeof listNotesQuerySchema>;
export type CreateNoteInput = z.infer<typeof createNoteSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;
