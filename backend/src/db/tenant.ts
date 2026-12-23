import { DrizzleQueryError, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { z } from 'zod';
import type { AppDatabase } from './client.js';
import { IDLE_TRANSACTION_TIMEOUT_MS, STATEMENT_TIMEOUT_MS } from './config.js';
import * as schema from './schema/index.js';

export type TenantTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

const uuidSchema = z.string().uuid('Identifier must be a valid UUID');

/** For this transaction only, like the identity. */
const TIMEOUTS = sql`set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true), set_config('idle_in_transaction_session_timeout', ${String(IDLE_TRANSACTION_TIMEOUT_MS)}, true)`;

const unwrapQueryError = (error: unknown): unknown =>
  error instanceof DrizzleQueryError && error.cause ? error.cause : error;

/**
 * Runs a transaction on a pooled connection that is always returned to the pool or destroyed.
 *
 * Drizzle's own pooled transaction (still in 0.45) never releases the connection when `BEGIN`
 * fails, and returns it for reuse when `ROLLBACK` fails, possibly with tenant context still set.
 * Here the connection is reused only after a confirmed COMMIT or ROLLBACK.
 *
 * It fails with the error of PostgreSQL or the driver. The one that Drizzle wraps around it
 * carries the values of the query, such as emails, and must not travel any further.
 */
async function runInTransaction<T>(
  db: AppDatabase,
  callback: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const pool = (db as AppDatabase & { $client?: unknown }).$client;
  if (!(pool instanceof pg.Pool)) {
    return db.transaction(callback).catch((error: unknown) => {
      throw unwrapQueryError(error);
    });
  }

  const client = await pool.connect();
  let callbackFailure: { error: unknown } | undefined;
  let result: T;
  try {
    result = await drizzle(client, { schema }).transaction(async (tx) => {
      try {
        return await callback(tx);
      } catch (error) {
        callbackFailure = { error };
        throw error;
      }
    });
  } catch (error) {
    // Drizzle rethrows the callback's own error only after ROLLBACK succeeded.
    const rolledBack = callbackFailure !== undefined && callbackFailure.error === error;
    client.release(!rolledBack);
    throw unwrapQueryError(callbackFailure ? callbackFailure.error : error);
  }

  client.release();
  return result;
}

/**
 * Executes a callback inside a PostgreSQL transaction scoped strictly to one tenant.
 *
 * Uses `set_config('app.current_org_id', $1, true)` so the setting is transaction-local
 * and automatically cleared on `COMMIT` or `ROLLBACK` — mandatory for Neon PgBouncer
 * transaction pooling safety.
 *
 * IMPORTANT: Callers must pass an `organizationId` verified server-side against an
 * active `organization_members` record — never a raw unverified client value.
 */
export async function withTenantTransaction<T>(
  organizationId: string,
  callback: (tx: TenantTransaction) => Promise<T>,
  db?: AppDatabase,
): Promise<T> {
  const parsedOrgId = uuidSchema.safeParse(organizationId);
  if (!parsedOrgId.success) {
    throw new Error('Invalid tenant context: organizationId must be a valid UUID');
  }

  const targetDb = db ?? (await import('./client.js')).getDb();
  const validOrgId = parsedOrgId.data;

  return runInTransaction(targetDb, async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_org_id', ${validOrgId}, true), ${TIMEOUTS}`,
    );
    return callback(tx);
  });
}

/**
 * Executes a callback inside a PostgreSQL transaction scoped strictly to one user identity.
 *
 * Uses `set_config('app.current_user_id', $1, true)` (transaction-local) so RLS policies
 * on the global `users` table and `auth_list_user_organizations()` only expose the
 * authenticated user's own rows and memberships.
 */
export async function withUserTransaction<T>(
  userId: string,
  callback: (tx: TenantTransaction) => Promise<T>,
  db?: AppDatabase,
): Promise<T> {
  const parsedUserId = uuidSchema.safeParse(userId);
  if (!parsedUserId.success) {
    throw new Error('Invalid user context: userId must be a valid UUID');
  }

  const targetDb = db ?? (await import('./client.js')).getDb();
  const validUserId = parsedUserId.data;

  return runInTransaction(targetDb, async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_user_id', ${validUserId}, true), ${TIMEOUTS}`,
    );
    return callback(tx);
  });
}

/**
 * Sets the user context of a running transaction, once the user is known from the database.
 */
export async function setCurrentUser(tx: TenantTransaction, userId: string): Promise<void> {
  await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
}

/**
 * Executes a callback that knows only a refresh token's hash. RLS then shows exactly the
 * matching session row, and nothing else, until `setCurrentUser` is called. Any other identity
 * is cleared first, because its rows would be visible as well.
 */
export async function withRefreshTokenTransaction<T>(
  tokenHash: string,
  callback: (tx: TenantTransaction) => Promise<T>,
  db?: AppDatabase,
): Promise<T> {
  if (!/^[0-9a-f]{64}$/.test(tokenHash)) {
    throw new Error('Invalid refresh token context: expected a SHA-256 hash');
  }

  const targetDb = db ?? (await import('./client.js')).getDb();

  return runInTransaction(targetDb, async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_user_id', '', true), set_config('app.current_org_id', '', true), set_config('app.refresh_token_hash', ${tokenHash}, true), ${TIMEOUTS}`,
    );
    return callback(tx);
  });
}

/**
 * Executes a callback with both the user and the organization context set, so one query can
 * check the user's account and their membership together.
 *
 * Neither ID may come from client input: both must be taken from a verified token.
 */
export async function withMembershipTransaction<T>(
  userId: string,
  organizationId: string,
  callback: (tx: TenantTransaction) => Promise<T>,
  db?: AppDatabase,
): Promise<T> {
  const parsedUserId = uuidSchema.safeParse(userId);
  const parsedOrgId = uuidSchema.safeParse(organizationId);
  if (!parsedUserId.success || !parsedOrgId.success) {
    throw new Error('Invalid membership context: userId and organizationId must be valid UUIDs');
  }

  const targetDb = db ?? (await import('./client.js')).getDb();

  return runInTransaction(targetDb, async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_user_id', ${parsedUserId.data}, true), set_config('app.current_org_id', ${parsedOrgId.data}, true), ${TIMEOUTS}`,
    );
    return callback(tx);
  });
}

/**
 * Reads the currently active transaction-local tenant ID (returns `null` when unset).
 */
export async function getCurrentOrgId(tx: TenantTransaction): Promise<string | null> {
  const result = await tx.execute<{ current_org_id: string | null }>(
    sql`SELECT NULLIF(current_setting('app.current_org_id', true), '') AS current_org_id`,
  );

  const row = result.rows[0];
  return row?.current_org_id ?? null;
}

/**
 * Reads the currently active transaction-local user ID (returns `null` when unset).
 */
export async function getCurrentUserId(tx: TenantTransaction): Promise<string | null> {
  const result = await tx.execute<{ current_user_id: string | null }>(
    sql`SELECT NULLIF(current_setting('app.current_user_id', true), '') AS current_user_id`,
  );

  const row = result.rows[0];
  return row?.current_user_id ?? null;
}
