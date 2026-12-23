import { z } from 'zod';
import { emailSchema } from '../auth/auth.schema.js';

export const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(160, 'Name must be at most 160 characters')
      .optional(),
    email: emailSchema.optional(),
    currentPassword: z.string().min(1, 'Current password is required').max(128).optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.email !== undefined, {
    message: 'At least one field (name or email) must be provided',
  })
  .refine((data) => data.email === undefined || data.currentPassword !== undefined, {
    path: ['currentPassword'],
    message: 'Current password is required to change the email address',
  });

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
