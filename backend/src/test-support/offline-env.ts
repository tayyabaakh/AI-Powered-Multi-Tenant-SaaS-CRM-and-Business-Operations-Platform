import type { JwtConfig } from '../modules/auth/jwt.js';

export const TEST_JWT_CONFIG: JwtConfig = {
  secret: 'automated-test-only-signing-secret-with-enough-length',
  issuer: 'nexacrm-api-test',
  audience: 'nexacrm-client-test',
  accessTtlSeconds: 900,
  orgTokenTtlSeconds: 600,
};

/** Port 1 on loopback: nothing listens there, so an unmocked query fails instead of leaving the machine. */
export const UNREACHABLE_APP_URL =
  'postgresql://nexacrm_app:unused@127.0.0.1:1/offline?sslmode=disable';

/**
 * Overwrites the process environment with test-only values that cannot reach a real database.
 * Must run before anything imports `config/env.ts`, which reads the environment at import time.
 */
export function applyOfflineTestEnv(overrides: Record<string, string> = {}): void {
  // The API must start without migration credentials, so tests never provide them.
  delete process.env['DIRECT_DATABASE_URL'];
  Object.assign(process.env, {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: UNREACHABLE_APP_URL,
    JWT_ACCESS_SECRET: TEST_JWT_CONFIG.secret,
    JWT_ISSUER: TEST_JWT_CONFIG.issuer,
    JWT_AUDIENCE: TEST_JWT_CONFIG.audience,
    JWT_ACCESS_TTL_SECONDS: String(TEST_JWT_CONFIG.accessTtlSeconds),
    JWT_ORG_TOKEN_TTL_SECONDS: String(TEST_JWT_CONFIG.orgTokenTtlSeconds),
    AUTH_RATE_LIMIT_MAX: '500',
    // Tests send far more requests per minute than people do. operations.test.ts checks the limit.
    API_RATE_LIMIT_MAX: '100000',
    ...overrides,
  });
}
