import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { afterEach, describe, it } from 'node:test';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '../schema/index.js';
import { withTenantTransaction, withUserTransaction } from '../tenant.js';

/**
 * A real pg.Pool (max 1 connection) and real Drizzle over a scripted client, so the pool's own
 * accounting shows whether a connection was leaked, reused, or destroyed.
 */
function createScriptedPool(failOn: string[] = []) {
  const connections: Array<{ statements: string[]; params: unknown[][] }> = [];
  const failures = [...failOn];

  class ScriptedClient extends EventEmitter {
    _queryable = true;
    _ending = false;
    log = { statements: [] as string[], params: [] as unknown[][] };
    connect(callback: (err?: Error) => void) {
      connections.push(this.log);
      setImmediate(callback);
    }
    async query(query: string | { text: string }, params: unknown[] = []) {
      const text = typeof query === 'string' ? query : query.text;
      this.log.statements.push(text);
      this.log.params.push(params);
      if (failures[0] !== undefined && text.startsWith(failures[0])) {
        failures.shift();
        throw new Error(`${text} failed`);
      }
      return { rows: [] };
    }
    end(callback?: () => void) {
      this._ending = true;
      if (callback) setImmediate(callback);
      return Promise.resolve();
    }
    ref() {}
    unref() {}
  }

  const pool = new pg.Pool({
    max: 1,
    connectionTimeoutMillis: 500,
    Client: ScriptedClient as unknown as new () => pg.Client,
  } as pg.PoolConfig);
  return { pool, db: drizzle(pool, { schema }), connections };
}

describe('Pooled transaction lifecycle', () => {
  const orgId = crypto.randomUUID();
  let pool: pg.Pool;
  afterEach(() => pool.end());

  const setup = (failOn?: string[]) => {
    const scripted = createScriptedPool(failOn);
    pool = scripted.pool;
    return scripted;
  };

  it('commits, then reuses the connection', async () => {
    const { db, connections } = setup();
    assert.equal(await withTenantTransaction(orgId, async () => 'result', db), 'result');
    assert.equal(pool.idleCount, 1);
    await withUserTransaction(orgId, async () => undefined, db);

    assert.equal(connections.length, 1);
    const statements = connections[0]?.statements ?? [];
    assert.equal(statements.length, 6);
    assert.equal(statements[0], 'begin');
    assert.match(statements[1] ?? '', /'app\.current_org_id', \$1, true/);
    assert.equal(statements[2], 'commit');
    assert.match(statements[4] ?? '', /'app\.current_user_id', \$1, true/);
  });

  it('sets transaction-local timeouts before any tenant query', async () => {
    const { db, connections } = setup();
    await withTenantTransaction(orgId, async () => undefined, db);
    await withUserTransaction(orgId, async () => undefined, db);
    for (const index of [1, 4]) {
      assert.match(connections[0]?.statements[index] ?? '', /'statement_timeout', \$2, true/);
      assert.match(
        connections[0]?.statements[index] ?? '',
        /'idle_in_transaction_session_timeout', \$3, true/,
      );
      assert.deepEqual(connections[0]?.params[index], [orgId, '10000', '15000']);
    }
  });

  it('rolls back and reuses the connection when the callback fails', async () => {
    const { db, connections } = setup();
    const failure = new Error('business rule');
    await assert.rejects(
      withTenantTransaction(orgId, () => Promise.reject(failure), db),
      (err) => err === failure,
    );
    assert.equal(connections[0]?.statements.at(-1), 'rollback');
    assert.equal(pool.idleCount, 1);
  });

  it('does not leak the connection when BEGIN fails', async () => {
    const { db, connections } = setup(['begin']);
    let called = false;
    await assert.rejects(
      withTenantTransaction(orgId, async () => void (called = true), db),
      /begin failed/,
    );
    assert.equal(called, false);
    assert.equal(pool.totalCount, 0);

    // With max: 1, a leaked connection would make this time out.
    assert.equal(await withTenantTransaction(orgId, async () => 'ok', db), 'ok');
    assert.equal(connections.length, 2);
  });

  it('destroys the connection and keeps the original error when ROLLBACK fails', async () => {
    const { db } = setup(['rollback']);
    const failure = new Error('original');
    await assert.rejects(
      withTenantTransaction(orgId, () => Promise.reject(failure), db),
      (err) => err === failure,
    );
    assert.equal(pool.totalCount, 0);
  });

  it('reports a failed COMMIT and destroys the connection', async () => {
    const { db } = setup(['commit']);
    await assert.rejects(
      withTenantTransaction(orgId, async () => 'ok', db),
      /commit failed/,
    );
    assert.equal(pool.totalCount, 0);
  });
});

describe('Runtime pool configuration', () => {
  it('limits query time on the client without a PgBouncer-incompatible startup parameter', async () => {
    const { applyOfflineTestEnv } = await import('../../test-support/offline-env.js');
    applyOfflineTestEnv();
    const { closePool, getPool } = await import('../client.js');
    try {
      const { options } = getPool() as pg.Pool & { options: pg.PoolConfig };
      assert.equal(options.query_timeout, 15_000);
      assert.equal(options.statement_timeout, undefined);
    } finally {
      await closePool();
    }
  });
});
