import { z } from 'zod';
import {
  AT_LEAST_ONE_FIELD,
  assigneeFilter,
  atLeastOneField,
  optionalEmail,
  optionalText,
  pageQuery,
  requiredText,
  searchText,
} from '../../common/validation.js';
import { customerStatusEnum } from '../../db/schema/enums.js';

/** The only columns that a client may sort by. */
export const CUSTOMER_SORT_FIELDS = [
  'name',
  'company',
  'status',
  'createdAt',
  'updatedAt',
] as const;

const status = z.enum(customerStatusEnum.enumValues);
const userId = z.string().uuid('assignedTo must be a valid UUID');

export const listCustomersQuerySchema = z
  .object({
    ...pageQuery,
    search: searchText,
    status: status.optional(),
    assignedTo: assigneeFilter,
    sort: z.enum(CUSTOMER_SORT_FIELDS).default('createdAt'),
    order: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

const details = {
  email: optionalEmail(),
  phone: optionalText('Phone', 40),
  company: optionalText('Company', 180),
  status: status.optional(),
  assignedTo: userId.nullable().optional(),
};

// Strict: a request that names an organization, or any other unknown field, is refused.
export const createCustomerSchema = z
  .object({ name: requiredText('Name', 180), ...details })
  .strict();

export const updateCustomerSchema = z
  .object({ name: requiredText('Name', 180).optional(), ...details })
  .strict()
  .refine(atLeastOneField, AT_LEAST_ONE_FIELD);

export const customerParamsSchema = z.object({
  id: z.string().uuid('Customer ID must be a valid UUID'),
});

export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
