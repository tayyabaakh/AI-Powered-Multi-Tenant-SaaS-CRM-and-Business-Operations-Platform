import { z } from 'zod';
import {
  AT_LEAST_ONE_FIELD,
  atLeastOneField,
  optionalEmail,
  optionalText,
  pageQuery,
  requiredText,
} from '../../common/validation.js';

export const listContactsQuerySchema = z.object(pageQuery).strict();

const details = {
  email: optionalEmail(),
  phone: optionalText('Phone', 40),
  jobTitle: optionalText('Job title', 140),
};

// Strict: neither the organization nor the customer can be named in the body.
export const createContactSchema = z
  .object({
    firstName: requiredText('First name', 100),
    lastName: requiredText('Last name', 100),
    ...details,
  })
  .strict();

export const updateContactSchema = z
  .object({
    firstName: requiredText('First name', 100).optional(),
    lastName: requiredText('Last name', 100).optional(),
    ...details,
  })
  .strict()
  .refine(atLeastOneField, AT_LEAST_ONE_FIELD);

export const customerContactsParamsSchema = z.object({
  customerId: z.string().uuid('Customer ID must be a valid UUID'),
});
export const contactParamsSchema = z.object({
  id: z.string().uuid('Contact ID must be a valid UUID'),
});

export type ListContactsQuery = z.infer<typeof listContactsQuerySchema>;
export type CreateContactInput = z.infer<typeof createContactSchema>;
export type UpdateContactInput = z.infer<typeof updateContactSchema>;
