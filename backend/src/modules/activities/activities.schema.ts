import { z } from 'zod';
import {
  ACTIVITY_PRIORITIES,
  ACTIVITY_STATUSES,
  ACTIVITY_TYPES,
} from '../../common/activity-options.js';
import {
  AT_LEAST_ONE_FIELD,
  assigneeFilter,
  atLeastOneField,
  instant,
  optionalText,
  pageQuery,
  requiredText,
  searchText,
  uuid,
} from '../../common/validation.js';

/** The only values that a client may sort by. */
export const ACTIVITY_SORT_FIELDS = [
  'dueAt',
  'completedAt',
  'priority',
  'title',
  'createdAt',
  'updatedAt',
] as const;

const type = z.enum(ACTIVITY_TYPES);
const status = z.enum(ACTIVITY_STATUSES);
const priority = z.enum(ACTIVITY_PRIORITIES);

export const listActivitiesQuerySchema = z
  .object({
    ...pageQuery,
    search: searchText,
    type: type.optional(),
    status: status.optional(),
    priority: priority.optional(),
    assignedTo: assigneeFilter,
    customerId: uuid('customerId').optional(),
    dealId: uuid('dealId').optional(),
    /** Pending ones whose due time has passed, or has not. */
    due: z.enum(['overdue', 'upcoming']).optional(),
    dueFrom: instant('dueFrom').optional(),
    dueBefore: instant('dueBefore').optional(),
    sort: z.enum(ACTIVITY_SORT_FIELDS).default('dueAt'),
    order: z.enum(['asc', 'desc']).default('asc'),
  })
  .strict();

const details = {
  contactId: uuid('contactId').nullable().optional(),
  dealId: uuid('dealId').nullable().optional(),
  description: optionalText('Description', 5000),
  status: status.optional(),
  priority: priority.optional(),
  dueAt: instant('Due time').nullable().optional(),
  assignedTo: uuid('assignedTo').nullable().optional(),
};

// Strict: a request that names an organization, a completion date, or any unknown field, is refused.
export const createActivitySchema = z
  .object({
    title: requiredText('Title', 200),
    type,
    customerId: uuid('customerId'),
    ...details,
  })
  .strict();

export const updateActivitySchema = z
  .object({
    title: requiredText('Title', 200).optional(),
    type: type.optional(),
    customerId: uuid('customerId').optional(),
    ...details,
  })
  .strict()
  .refine(atLeastOneField, AT_LEAST_ONE_FIELD);

export const activityParamsSchema = z.object({ id: uuid('Activity ID') });

export type ListActivitiesQuery = z.infer<typeof listActivitiesQuerySchema>;
export type CreateActivityInput = z.infer<typeof createActivitySchema>;
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;
