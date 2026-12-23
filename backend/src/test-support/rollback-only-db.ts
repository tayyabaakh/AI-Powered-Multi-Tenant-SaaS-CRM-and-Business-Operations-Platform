import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { AppDatabase } from '../db/client.js';
import {
  QUERY_TIMEOUT_MS,
  buildPoolSslConfig,
  normalizePoolConnectionString,
} from '../db/config.js';
import * as schema from '../db/schema/index.js';
import type { TenantTransaction } from '../db/tenant.js';

/**
 * Allows exactly one BEGIN, then statements, then one final ROLLBACK. Everything else that
 * could make a write permanent is refused before it is sent, including any statement after
 * the ROLLBACK, which PostgreSQL would otherwise commit on its own.
 */
export class RollbackOnlyGuard {
  private state: 'idle' | 'open' | 'closed' = 'idle';

  check(text: string): void {
    const statement = text.trim().toLowerCase();
    if (this.state === 'idle' && statement === 'begin') {
      this.state = 'open';
      return;
    }
    if (this.state !== 'open') {
      throw new Error(`Rollback-only database: no statement is allowed while ${this.state}`);
    }
    if (statement === 'rollback') {
      this.state = 'closed';
      return;
    }
    if (
      /^(begin|start|commit|end|abort|prepare)\b/.test(statement) ||
      /^rollback(?! to savepoint )/.test(statement) ||
      /;\s*\S/.test(statement)
    ) {
      throw new Error('Rollback-only database: transaction control is not allowed');
    }
  }
}

export interface RollbackOnlyDatabase {
  /** Drop-in for the application database. Each transaction becomes a savepoint. */
  db: AppDatabase;
  rollback: () => Promise<void>;
}

const FINISHED = new Error('Rollback-only transaction finished');

/**
 * Opens one connection and one transaction that can only be rolled back, so the real
 * repositories can write to a live database without leaving anything behind. If the process
 * or connection dies, PostgreSQL rolls the transaction back.
 */
export async function openRollbackOnlyDb(databaseUrl: string): Promise<RollbackOnlyDatabase> {
  const ssl = buildPoolSslConfig(databaseUrl);
  const client = new pg.Client({
    connectionString: normalizePoolConnectionString(databaseUrl),
    ...(ssl ? { ssl } : {}),
    connectionTimeoutMillis: 15_000,
    query_timeout: QUERY_TIMEOUT_MS,
    application_name: 'nexacrm-live-validation',
  });
  // Without a listener, a dropped idle connection would crash the process.
  client.on('error', () => {});

  const guard = new RollbackOnlyGuard();
  const send = client.query.bind(client) as (...args: unknown[]) => unknown;
  client.query = ((query: string | { text: string }, ...rest: unknown[]) => {
    guard.check(typeof query === 'string' ? query : query.text);
    return send(query, ...rest);
  }) as typeof client.query;

  await client.connect();

  let finish = (): void => {};
  let opened: (tx: TenantTransaction) => void = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const open = new Promise<TenantTransaction>((resolve) => (opened = resolve));
  const running = drizzle(client, { schema })
    .transaction(async (tx) => {
      opened(tx);
      await finished;
      throw FINISHED;
    })
    .catch((error: unknown) => {
      if (error !== FINISHED) throw error;
    });

  let outer: TenantTransaction;
  try {
    outer = (await Promise.race([open, running])) as TenantTransaction;
  } catch (error) {
    await client.end();
    throw error;
  }

  /**
   * Settings made with set_config(..., true) outlive a savepoint, unlike a real COMMIT. They
   * are cleared first so that a missing context fails here just as it would in production.
   */
  const inSavepoint = <T>(callback: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
    outer.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.current_org_id', '', true), set_config('app.current_user_id', '', true), set_config('app.auth_lookup_email', '', true), set_config('app.refresh_token_hash', '', true)`,
      );
      return callback(tx);
    });

  return {
    db: {
      transaction: inSavepoint,
      execute: (query: Parameters<TenantTransaction['execute']>[0]) =>
        inSavepoint(async (tx) => tx.execute(query)),
    } as unknown as AppDatabase,
    rollback: async () => {
      finish();
      try {
        await running;
      } finally {
        await client.end();
      }
    },
  };
}
