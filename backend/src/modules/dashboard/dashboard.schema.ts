import { z } from 'zod';
import { DEAL_STAGES } from '../../common/deal-pipeline.js';
import { assigneeFilter, instant } from '../../common/validation.js';

/**
 * The filters of every dashboard route. The period includes `from` and ends right before `before`.
 * Times instead of days, so that a period can follow the calendar where the user is.
 */
export const dashboardQuerySchema = z
  .object({
    from: instant('from').optional(),
    before: instant('before').optional(),
    assignedTo: assigneeFilter,
    stage: z.enum(DEAL_STAGES).optional(),
  })
  .strict()
  .refine(({ from, before }) => !from || !before || from < before, {
    path: ['before'],
    message: 'The end of the period must be after its start',
  });

export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;
