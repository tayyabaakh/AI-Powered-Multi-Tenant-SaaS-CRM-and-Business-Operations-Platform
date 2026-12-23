import { z } from 'zod';
import { DEAL_STAGES, isClosedStage, MONEY_PATTERN } from '../../lib/deal-pipeline';

/** The same rules as the API, which checks them again. Blank: no value. */
export const dealFormSchema = z
  .object({
    title: z.string().trim().min(1, 'Enter a title.').max(200, 'Use at most 200 characters.'),
    customerId: z.string().min(1, 'Choose a customer from the list.'),
    contactId: z.string(),
    description: z.string().trim().max(5000, 'Use at most 5000 characters.'),
    value: z
      .string()
      .trim()
      .regex(MONEY_PATTERN, 'Enter an amount like 1250.50, without separators.'),
    currency: z.string(),
    stage: z.enum(DEAL_STAGES),
    probability: z.string().trim(),
    expectedCloseDate: z.string(),
    actualCloseDate: z.string(),
    assignedTo: z.string(),
  })
  .superRefine(({ stage, probability, actualCloseDate }, context) => {
    if (isClosedStage(stage)) {
      if (!actualCloseDate) {
        const message = 'Enter the day on which the deal was closed.';
        context.addIssue({ code: 'custom', path: ['actualCloseDate'], message });
      }
    } else if (!/^\d{1,3}$/.test(probability) || Number(probability) > 100) {
      const message = 'Enter a whole number from 0 to 100.';
      context.addIssue({ code: 'custom', path: ['probability'], message });
    }
  });

export type DealFormValues = z.infer<typeof dealFormSchema>;
