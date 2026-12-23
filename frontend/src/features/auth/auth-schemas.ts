import { z } from 'zod';

/** The same rules as the API, which checks them again. */
export const PASSWORD_RULES = [
  { label: 'At least 12 characters', test: (value: string) => value.length >= 12 },
  { label: 'A lowercase letter', test: (value: string) => /[a-z]/.test(value) },
  { label: 'An uppercase letter', test: (value: string) => /[A-Z]/.test(value) },
  { label: 'A number', test: (value: string) => /[0-9]/.test(value) },
  { label: 'A symbol, such as ! or #', test: (value: string) => /[^A-Za-z0-9]/.test(value) },
];

const emailSchema = z
  .string()
  .trim()
  .min(1, 'Enter your email address.')
  .max(255, 'Use at most 255 characters.')
  .email('Enter an email address like name@company.com.');

export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1, 'Enter your password.')
    .max(128, 'Passwords have at most 128 characters.'),
});

export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter your name, with at least 2 characters.')
    .max(160, 'Use at most 160 characters.'),
  email: emailSchema,
  password: z
    .string()
    .min(1, 'Choose a password.')
    .max(128, 'Use at most 128 characters.')
    .refine(
      (value) => value === '' || PASSWORD_RULES.every((rule) => rule.test(value)),
      'This password does not meet every rule below.',
    ),
});

export type LoginValues = z.infer<typeof loginSchema>;
export type RegisterValues = z.infer<typeof registerSchema>;
