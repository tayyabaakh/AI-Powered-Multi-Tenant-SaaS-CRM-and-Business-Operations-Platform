import { z } from 'zod';
import { ACTIVITY_PRIORITIES, ACTIVITY_STATUSES, ACTIVITY_TYPES } from '../../lib/activity-options';

export const INCOMPLETE_DUE_TIME = 'Enter a day and a time, or neither.';

const isMoment = (value: string): boolean => {
  const year = new Date(value).getFullYear();
  return year >= 1970 && year <= 2199;
};

/** The same rules as the API, which checks them again. Blank: no value. */
export const activityFormSchema = z.object({
  title: z.string().trim().min(1, 'Enter a title.').max(200, 'Use at most 200 characters.'),
  type: z.enum(ACTIVITY_TYPES),
  customerId: z.string().min(1, 'Choose a customer from the list.'),
  contactId: z.string(),
  dealId: z.string(),
  description: z.string().trim().max(5000, 'Use at most 5000 characters.'),
  status: z.enum(ACTIVITY_STATUSES),
  priority: z.enum(ACTIVITY_PRIORITIES),
  dueAt: z.string().refine((value) => value === '' || isMoment(value), INCOMPLETE_DUE_TIME),
  assignedTo: z.string(),
});

export type ActivityFormValues = z.infer<typeof activityFormSchema>;
