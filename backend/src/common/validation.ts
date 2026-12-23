import { z } from 'zod';

// PostgreSQL text cannot contain NUL, and would answer with an error instead of a result.
const withoutNul = (value: string): boolean => !value.includes('\0');
const INVALID_CHARACTERS = 'Contains characters that are not allowed';

export const MAX_PAGE_SIZE = 100;

/** The name of a person or an organization. */
export const nameText = (label: string) =>
  z
    .string()
    .trim()
    .min(2, `${label} must be at least 2 characters`)
    .max(160, `${label} must be at most 160 characters`)
    .refine(withoutNul, INVALID_CHARACTERS);

export const requiredText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`)
    .refine(withoutNul, INVALID_CHARACTERS);

/** Left out: unchanged. `null` or blank: no value. */
export const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters`)
    .refine(withoutNul, INVALID_CHARACTERS)
    .transform((value) => value || null)
    .nullable()
    .optional();

export const optionalEmail = () =>
  optionalText('Email', 255).refine(
    (value) => !value || z.string().email().safeParse(value).success,
    'Email must be a valid email address',
  );

/** Query parameters are text, and a repeated one is an array, which these reject. */
export const pageQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
};

export const searchText = z
  .string()
  .trim()
  .max(100, 'Search must be at most 100 characters')
  .refine(withoutNul, INVALID_CHARACTERS)
  .optional();

/** A day without a time, such as `2026-03-31`. */
export const calendarDate = (label: string) =>
  z
    .string()
    .date(`${label} must be a date like 2026-03-31`)
    .refine((value) => value >= '1970-01-01' && value <= '2199-12-31', `${label} is out of range`);

/** A moment, with its offset from UTC, such as `2026-03-31T14:00:00Z`. */
export const instant = (label: string) =>
  z
    .string()
    .datetime({ offset: true, message: `${label} must be a time like 2026-03-31T14:00:00Z` })
    .transform((value) => new Date(value))
    .refine(
      (value) => value.getUTCFullYear() >= 1970 && value.getUTCFullYear() <= 2199,
      `${label} is out of range`,
    );

export const uuid = (label: string) => z.string().uuid(`${label} must be a valid UUID`);

/** Filters by assignee: a user, the signed-in user, or nobody. */
export const assigneeFilter = z
  .union([z.enum(['me', 'unassigned']), uuid('assignedTo')])
  .optional();

export const atLeastOneField = (data: object): boolean => Object.keys(data).length > 0;
export const AT_LEAST_ONE_FIELD = { message: 'At least one field must be provided' };
