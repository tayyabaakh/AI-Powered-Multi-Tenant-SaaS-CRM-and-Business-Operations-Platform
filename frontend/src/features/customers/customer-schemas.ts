import { z } from 'zod';
import { CUSTOMER_STATUSES } from './customers-api';

/** The same rules as the API, which checks them again. */
const optional = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`);
const required = (max: number, message: string) => optional(max).min(1, message);
const email = optional(255).refine(
  (value) => value === '' || z.email().safeParse(value).success,
  'Enter an email address like name@company.com, or leave this empty.',
);

export const customerFormSchema = z.object({
  name: required(180, 'Enter a name.'),
  company: optional(180),
  email,
  phone: optional(40),
  status: z.enum(CUSTOMER_STATUSES),
  /** Blank: nobody. */
  assignedTo: z.string(),
});

export const contactFormSchema = z.object({
  firstName: required(100, 'Enter a first name.'),
  lastName: required(100, 'Enter a last name.'),
  jobTitle: optional(140),
  email,
  phone: optional(40),
});

export type CustomerFormValues = z.infer<typeof customerFormSchema>;
export type ContactFormValues = z.infer<typeof contactFormSchema>;
