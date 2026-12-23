import { z } from 'zod';
import { isProductionRuntime, remoteDatabaseRefusal, validateDatabaseUrl } from '../db/config.js';

const databaseUrlSchema = z
  .string('DATABASE_URL is required')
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

const DEVELOPMENT_ORIGIN = 'http://localhost:5173';
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

const isLoopbackOrigin = (origin: string): boolean =>
  LOOPBACK_HOSTNAMES.has(new URL(origin).hostname);

function isValidOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    // Anyone on the network path could alter a plain-HTTP page and use its session.
    const isSecure = url.protocol === 'https:' || LOOPBACK_HOSTNAMES.has(url.hostname);
    return url.origin === value && isSecure && !value.includes('*');
  } catch {
    return false;
  }
}

/**
 * Comma-separated origins that may send credentials. These also decide which pages can use the
 * refresh cookie, so wildcards, paths, and trailing slashes are configuration errors.
 */
const corsOriginSchema = z
  .string()
  .min(1)
  .refine((value) => value.split(',').every((origin) => isValidOrigin(origin.trim())), {
    message: 'CORS_ORIGIN must list exact https origins (http only for localhost), without a path',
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

const DAY_SECONDS = 86_400;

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
    // Required in production; elsewhere it defaults to the local frontend (see below).
    CORS_ORIGIN: corsOriginSchema.optional(),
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
    // A refresh token is usable for REFRESH_TOKEN_TTL_SECONDS after it was issued. Each refresh
    // issues a new one, but never beyond REFRESH_SESSION_MAX_SECONDS after sign-in.
    REFRESH_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(30 * DAY_SECONDS)
      .default(7 * DAY_SECONDS),
    REFRESH_SESSION_MAX_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(90 * DAY_SECONDS)
      .default(30 * DAY_SECONDS),
    // Number of reverse proxies in front of the API. Too high lets clients forge their IP
    // address and bypass rate limits; too low makes all clients share one limit.
    // Required in production, because both mistakes would otherwise go unnoticed.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).optional(),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000).default(900_000),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(500).default(20),
    // Refresh tokens cannot be guessed, so this only limits load. People behind one office
    // address share it, and every page load refreshes once.
    REFRESH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(5000).default(300),
    // All other requests, per address and minute. A page needs up to ten.
    API_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100_000).default(600),
  })
  .superRefine((data, ctx) => {
    // Outside production the API must not reach a remote database by accident.
    const refusal = isProductionRuntime(data.NODE_ENV)
      ? null
      : remoteDatabaseRefusal(data.DATABASE_URL, 'DATABASE_URL');
    if (refusal) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['DATABASE_URL'], message: refusal });
    }

    if (data.NODE_ENV === 'production') {
      // Malformed values are reported by corsOriginSchema, but still reach this point.
      const origins = data.CORS_ORIGIN?.split(',').map((origin) => origin.trim());
      const problem = !origins
        ? 'CORS_ORIGIN is required in production'
        : origins.some((origin) => isValidOrigin(origin) && isLoopbackOrigin(origin))
          ? 'CORS_ORIGIN must not contain localhost in production'
          : null;
      if (problem) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['CORS_ORIGIN'], message: problem });
      }
    }

    if (data.NODE_ENV === 'production' && data.TRUST_PROXY_HOPS === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TRUST_PROXY_HOPS'],
        message: 'TRUST_PROXY_HOPS is required in production',
      });
    }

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
  })
  .transform((data) => ({
    ...data,
    CORS_ORIGIN: data.CORS_ORIGIN ?? DEVELOPMENT_ORIGIN,
    TRUST_PROXY_HOPS: data.TRUST_PROXY_HOPS ?? 0,
  }));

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
