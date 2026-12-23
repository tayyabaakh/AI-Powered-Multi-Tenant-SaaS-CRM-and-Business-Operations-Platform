import { z } from 'zod';
import { DEAL_CURRENCIES, DEAL_STAGES, MONEY_PATTERN } from '../../common/deal-pipeline.js';
import {
  AT_LEAST_ONE_FIELD,
  assigneeFilter,
  atLeastOneField,
  calendarDate,
  optionalText,
  pageQuery,
  requiredText,
  searchText,
  uuid,
} from '../../common/validation.js';

/** The only values that a client may sort by. */
export const DEAL_SORT_FIELDS = [
  'title',
  'customer',
  'value',
  'stage',
  'probability',
  'expectedCloseDate',
  'createdAt',
  'updatedAt',
] as const;

const stage = z.enum(DEAL_STAGES);
const currency = z.enum(DEAL_CURRENCIES);
// Text, because a JSON number would already have been rounded to a floating-point value.
const money = z
  .string()
  .regex(MONEY_PATTERN, 'Use text like "1250.50": at most 12 digits, and 2 decimals');

const filters = {
  search: searchText,
  stage: stage.optional(),
  assignedTo: assigneeFilter,
  customerId: uuid('customerId').optional(),
  expectedCloseFrom: calendarDate('expectedCloseFrom').optional(),
  expectedCloseTo: calendarDate('expectedCloseTo').optional(),
  currency: currency.optional(),
  minValue: money.optional(),
  maxValue: money.optional(),
};

// 100 EUR and 100 JPY are not the same, so amounts can be compared only within one currency.
const hasCurrencyForValues = (query: {
  currency?: string | undefined;
  minValue?: string | undefined;
  maxValue?: string | undefined;
}): boolean =>
  query.currency !== undefined || (query.minValue === undefined && query.maxValue === undefined);
const CURRENCY_NEEDED = {
  path: ['currency'],
  message: 'Choose a currency to filter by value',
};

export const listDealsQuerySchema = z
  .object({
    ...pageQuery,
    ...filters,
    sort: z.enum(DEAL_SORT_FIELDS).default('createdAt'),
    order: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict()
  .refine(hasCurrencyForValues, CURRENCY_NEEDED);

/** The same filters as the list, so that both always describe the same deals. */
export const dealSummaryQuerySchema = z
  .object(filters)
  .strict()
  .refine(hasCurrencyForValues, CURRENCY_NEEDED);

const details = {
  contactId: uuid('contactId').nullable().optional(),
  description: optionalText('Description', 5000),
  currency: currency.optional(),
  stage: stage.optional(),
  probability: z.number().int('Use a whole number').min(0).max(100).optional(),
  expectedCloseDate: calendarDate('Expected close date').nullable().optional(),
  actualCloseDate: calendarDate('Actual close date').nullable().optional(),
  assignedTo: uuid('assignedTo').nullable().optional(),
};

// Strict: a request that names an organization, a creator, or any unknown field, is refused.
export const createDealSchema = z
  .object({
    title: requiredText('Title', 200),
    customerId: uuid('customerId'),
    value: money,
    ...details,
  })
  .strict();

export const updateDealSchema = z
  .object({
    title: requiredText('Title', 200).optional(),
    customerId: uuid('customerId').optional(),
    value: money.optional(),
    ...details,
  })
  .strict()
  .refine(atLeastOneField, AT_LEAST_ONE_FIELD);

export const moveDealSchema = z
  .object({ stage, actualCloseDate: calendarDate('Actual close date').optional() })
  .strict();

export const dealParamsSchema = z.object({ id: uuid('Deal ID') });

export type DealFilterQuery = z.infer<typeof dealSummaryQuerySchema>;
export type ListDealsQuery = z.infer<typeof listDealsQuerySchema>;
export type CreateDealInput = z.infer<typeof createDealSchema>;
export type UpdateDealInput = z.infer<typeof updateDealSchema>;
export type MoveDealInput = z.infer<typeof moveDealSchema>;
