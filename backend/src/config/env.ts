import { z } from 'zod';
import { validateDatabaseUrl } from '../db/config.js';

const databaseUrlSchema = z
  .string({ required_error: 'DATABASE_URL is required' })
  .trim()
  .min(1, 'DATABASE_URL is required')
  .superRefine((value, ctx) => {
    const result = validateDatabaseUrl(value, {
      label: 'DATABASE_URL',
      expectedRole: 'nexacrm_app',
    });
    for (const message of result.errors) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message,
      });
    }
  });

const EXAMPLE_SECRET_PATTERN =
  /change[\s_-]?me|placeholder|example|default|your[\s_-]|test[\s_-]only|unit[\s_-]test/i;
const MIN_DISTINCT_SECRET_CHARACTERS = 8;

/** Detects documented example values and trivially repetitive secrets such as `aaaa...`. */
function isExampleSecret(secret: string): boolean {
  return (
    EXAMPLE_SECRET_PATTERN.test(secret) || new Set(secret).size < MIN_DISTINCT_SECRET_CHARACTERS
  );
}

/**
 * Runtime API configuration. Deliberately has no migration credentials: DIRECT_DATABASE_URL
 * is read only by drizzle.config.ts and the db:check command.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    FRONTEND_URL: z.string().url().default('http://localhost:5173'),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
    DATABASE_URL: databaseUrlSchema,
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
    DB_POOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
    DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
    // JWT configuration: required in production and whenever signing/verifying tokens.
    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters')
      .optional(),
    JWT_ISSUER: z.string().min(1).default('nexacrm-api'),
    JWT_AUDIENCE: z.string().min(1).default('nexacrm-client'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    JWT_ORG_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(600),
    // Number of reverse proxies in front of the API. Too high lets clients forge their IP
    // address and bypass rate limits; too low makes all clients share one limit.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000).default(900_000),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(500).default(20),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && !data.JWT_ACCESS_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'JWT_ACCESS_SECRET is required in production',
      });
    } else if (
      data.NODE_ENV === 'production' &&
      data.JWT_ACCESS_SECRET &&
      isExampleSecret(data.JWT_ACCESS_SECRET)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'JWT_ACCESS_SECRET must be a unique random value, not an example or default',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('Invalid environment configuration:', parsedEnv.error.flatten().fieldErrors);
  process.exit(1);
}

export const env: Env = parsedEnv.data;

export const corsOrigins: string[] = env.CORS_ORIGIN.split(',')
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);
