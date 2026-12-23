import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  QUERY_TIMEOUT_MS,
  buildPoolSslConfig,
  normalizePoolConnectionString,
  parseSafeDbTarget,
  sanitizeDbError,
  validateDatabaseUrl,
} from './config.js';
import * as schema from './schema/index.js';

const { Pool } = pg;

export type AppDatabase = NodePgDatabase<typeof schema>;

export interface DatabaseHealthResult {
  status: 'up' | 'down';
  latencyMs: number;
}

let pool: pg.Pool | null = null;
let database: AppDatabase | null = null;
let closingPromise: Promise<void> | null = null;

/**
 * Lazily initializes the runtime PostgreSQL connection pool and Drizzle instance.
 *
 * Strictly uses `DATABASE_URL` (Neon pooled endpoint with the `nexacrm_app` role)
 * and enforces TLS certificate verification. No connection is opened at import time.
 */
export function getPool(): pg.Pool {
  if (!pool) {
    const validation = validateDatabaseUrl(env.DATABASE_URL, {
      label: 'DATABASE_URL',
      expectedRole: 'nexacrm_app',
    });

    if (!validation.ok) {
      throw new Error(validation.errors.join('; '));
    }

    const ssl = buildPoolSslConfig(env.DATABASE_URL);
    const connectionString = normalizePoolConnectionString(env.DATABASE_URL);

    pool = new Pool({
      connectionString,
      ...(ssl ? { ssl } : {}),
      max: env.DB_POOL_MAX,
      idleTimeoutMillis: env.DB_POOL_IDLE_TIMEOUT_MS,
      connectionTimeoutMillis: env.DB_POOL_CONNECTION_TIMEOUT_MS,
      query_timeout: QUERY_TIMEOUT_MS,
      application_name: 'nexacrm-backend',
    });

    pool.on('error', (err) => {
      logger.error({ err: sanitizeDbError(err) }, 'Unexpected idle PostgreSQL pool client error');
    });
  }

  return pool;
}

export function getDb(): AppDatabase {
  if (!database) {
    database = drizzle(getPool(), { schema });
  }

  return database;
}

/**
 * Verifies database connectivity during server startup without logging credentials.
 */
export async function connectDb(): Promise<void> {
  const health = await checkDatabaseHealth();

  if (health.status !== 'up') {
    throw new Error('Failed to establish runtime database connection during startup');
  }

  const target = parseSafeDbTarget(env.DATABASE_URL);
  logger.info(
    {
      role: target?.username,
      database: target?.database,
      pooled: target?.isPooled,
      sslRequired: target?.sslMode !== 'disable',
      latencyMs: health.latencyMs,
    },
    'Neon PostgreSQL runtime pool connected',
  );
}

/**
 * Lightweight database health check for readiness probes.
 * Never returns connection strings, credentials, hostnames, role names, or SQL details.
 */
export async function checkDatabaseHealth(): Promise<DatabaseHealthResult> {
  const start = performance.now();

  try {
    await getPool().query('SELECT 1');
    return {
      status: 'up',
      latencyMs: Math.round(performance.now() - start),
    };
  } catch (err) {
    logger.error({ err: sanitizeDbError(err) }, 'Database health check failed');
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - start),
    };
  }
}

/**
 * Gracefully drains and closes the PostgreSQL connection pool.
 * Safe to invoke multiple times or concurrently during shutdown.
 */
export async function closePool(): Promise<void> {
  if (closingPromise) {
    return closingPromise;
  }

  if (!pool) {
    database = null;
    return;
  }

  const activePool = pool;
  pool = null;
  database = null;

  closingPromise = activePool
    .end()
    .then(() => {
      logger.info('PostgreSQL connection pool closed');
    })
    .finally(() => {
      closingPromise = null;
    });

  return closingPromise;
}
