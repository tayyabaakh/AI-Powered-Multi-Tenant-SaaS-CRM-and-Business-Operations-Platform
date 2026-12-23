import { z } from 'zod';

/** The same rules as the API, which checks them again. */
export const createOrganizationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter a name with at least 2 characters.')
    .max(160, 'Use at most 160 characters.'),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, 'Enter at least 2 characters.')
    .max(100, 'Use at most 100 characters.')
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use only letters, numbers, and single hyphens between.'),
});

export type CreateOrganizationValues = z.infer<typeof createOrganizationSchema>;

export const toSlug = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 100)
    .replace(/^-|-$/g, '');
