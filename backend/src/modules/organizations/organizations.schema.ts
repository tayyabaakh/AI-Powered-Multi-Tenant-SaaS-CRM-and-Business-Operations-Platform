import { z } from 'zod';

const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const createOrganizationSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Organization name must be at least 2 characters')
      .max(160, 'Organization name must be at most 160 characters'),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2, 'Slug must be at least 2 characters')
      .max(100, 'Slug must be at most 100 characters')
      .regex(slugRegex, 'Slug must contain only lowercase letters, numbers, and hyphens'),
  })
  .strict();

export const selectOrganizationSchema = z
  .object({
    organizationId: z.string().uuid('organizationId must be a valid UUID'),
  })
  .strict();

export const updateOrganizationSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Organization name must be at least 2 characters')
      .max(160, 'Organization name must be at most 160 characters')
      .optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2, 'Slug must be at least 2 characters')
      .max(100, 'Slug must be at most 100 characters')
      .regex(slugRegex, 'Slug must contain only lowercase letters, numbers, and hyphens')
      .optional(),
    status: z.enum(['active', 'suspended', 'archived']).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;
export type SelectOrganizationInput = z.infer<typeof selectOrganizationSchema>;
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;
