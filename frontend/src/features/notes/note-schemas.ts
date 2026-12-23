import { z } from 'zod';

/** The same rules as the API, which checks them again. */
export const noteFormSchema = z.object({
  title: z.string().trim().max(200, 'Use at most 200 characters.'),
  content: z
    .string()
    .trim()
    .min(1, 'Write the note.')
    .max(10_000, 'Use at most 10,000 characters.'),
  /** Blank: about the customer in general. */
  dealId: z.string(),
});

export type NoteFormValues = z.infer<typeof noteFormSchema>;
