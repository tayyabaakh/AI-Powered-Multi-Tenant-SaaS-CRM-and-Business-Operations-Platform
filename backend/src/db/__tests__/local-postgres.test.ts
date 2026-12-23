import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { startLocalDatabase, type LocalDatabase } from '../../local-db/local-database.js';
import { startTestServer, type TestServer } from '../../test-support/http-server.js';
import { applyOfflineTestEnv } from '../../test-support/offline-env.js';
import * as schema from '../schema/index.js';
import { getCurrentOrgId, withTenantTransaction } from '../tenant.js';

/**
 * Runs the real migrations, `pg` pool, Drizzle, and Express app against PostgreSQL in this
 * process (PGlite). This does not prove compatibility with Neon: see docs/local-database.md.
 */
const { customers } = schema;
const PASSWORD = 'Local-password-1';
const PUBLIC_TABLES = 10;

describe('Local PostgreSQL', () => {
  let local: LocalDatabase;
  let pool: pg.Pool;
  let api: TestServer;
  const owners: Array<{ orgId: string; orgToken: string; userToken: string }> = [];

  before(async () => {
    local = await startLocalDatabase();
    applyOfflineTestEnv({ DATABASE_URL: local.url });
    pool = new pg.Pool({ connectionString: local.url, max: 4 });
    api = await startTestServer();

    for (const name of ['alpha', 'beta', 'gamma']) {
      const user = await api.request('/api/v1/auth/register', {
        method: 'POST',
        body: { name, email: `${name}@example.test`, password: PASSWORD },
      });
      assert.equal(user.status, 201, user.text);
      const userToken = user.body.accessToken as string;
      const org = await api.request('/api/v1/organizations', {
        method: 'POST',
        token: userToken,
        body: { name, slug: name },
      });
      assert.equal(org.status, 201, org.text);
      owners.push({
        orgId: org.body.organization.id,
        orgToken: org.body.orgAccessToken,
        userToken,
      });
    }
  });

  after(async () => {
    await api.close();
    await (await import('../client.js')).closePool();
    await pool.end();
    await local.close();
  });

  const owner = (index: number) => {
    const found = owners[index];
    assert.ok(found);
    return found;
  };
  const addCustomer = (orgId: string, name: string) =>
    withTenantTransaction(
      orgId,
      (tx) => tx.insert(customers).values({ organizationId: orgId, name }),
      drizzle(pool, { schema }),
    );
  const customerNames = (orgId: string) =>
    withTenantTransaction(
      orgId,
      async (tx) => (await tx.select().from(customers)).map((row) => row.name).sort(),
      drizzle(pool, { schema }),
    );

  it('applies every migration and connects as the restricted runtime role', async () => {
    const { rows } = await pool.query(
      'SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
    );
    assert.deepEqual(rows, [{ current_user: 'nexacrm_app', rolsuper: false, rolbypassrls: false }]);

    const journalUrl = new URL('../migrations/meta/_journal.json', import.meta.url);
    const journal = JSON.parse(fs.readFileSync(journalUrl, 'utf8')) as { entries: unknown[] };
    await local.runAs('nexacrm_migrator', async (db) => {
      const history = await db.query('SELECT 1 FROM drizzle.__drizzle_migrations');
      assert.equal(history.rows.length, journal.entries.length);
    });
  });

  it('enables and forces RLS on every table, so even the owner is filtered', async () => {
    const { rows } = await pool.query(
      `SELECT relname, relrowsecurity AND relforcerowsecurity AS forced
         FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'`,
    );
    assert.equal(rows.length, PUBLIC_TABLES);
    assert.ok(
      rows.every((row) => row.forced),
      JSON.stringify(rows),
    );

    await addCustomer(owner(0).orgId, 'Forced RLS');
    const count = (role: 'postgres' | 'nexacrm_migrator') =>
      local.runAs(role, async (db) => (await db.query('SELECT 1 FROM customers')).rows.length);
    assert.ok((await count('postgres')) > 0, 'a superuser bypasses RLS');
    assert.equal(await count('nexacrm_migrator'), 0);
  });

  it('commits on success, and rolls back and reuses the connection on failure', async () => {
    const { orgId } = owner(0);
    const single = new pg.Pool({ connectionString: local.url, max: 1 });
    const db = drizzle(single, { schema });
    try {
      const insertThen = (name: string, fail: boolean) =>
        withTenantTransaction(
          orgId,
          async (tx) => {
            await tx.insert(customers).values({ organizationId: orgId, name });
            if (fail) throw new Error('abort');
          },
          db,
        );
      await insertThen('Kept', false);
      await assert.rejects(insertThen('Discarded', true), /abort/);
      await assert.rejects(
        withTenantTransaction(orgId, (tx) => tx.execute('SELECT 1/0'), db),
        /division by zero/,
      );
      assert.equal(single.totalCount, 1);
      assert.equal(single.idleCount, 1);
    } finally {
      await single.end();
    }
    const names = await customerNames(orgId);
    assert.ok(names.includes('Kept'));
    assert.ok(!names.includes('Discarded'));
  });

  it('keeps concurrent tenants apart and clears the context after each transaction', async () => {
    const db = drizzle(pool, { schema });
    await Promise.all(
      Array.from({ length: 20 }, async (_, index) => {
        const { orgId } = owner(index % 2);
        await addCustomer(orgId, `Concurrent ${orgId}`);
        await withTenantTransaction(
          orgId,
          async (tx) => {
            assert.equal(await getCurrentOrgId(tx), orgId);
            const rows = await tx.select().from(customers);
            assert.ok(rows.length > 0 && rows.every((row) => row.organizationId === orgId));
            const other = owner((index + 1) % 2).orgId;
            const stolen = await tx
              .update(customers)
              .set({ name: 'Stolen' })
              .where(eq(customers.organizationId, other));
            assert.equal(stolen.rowCount, 0);
          },
          db,
        );
      }),
    );
    assert.equal((await pool.query('SELECT 1 FROM customers')).rows.length, 0);
  });

  it('updates updated_at through the trigger in later transactions', async () => {
    const { orgToken } = owner(0);
    const update = (name: string) =>
      api.request('/api/v1/organizations/current', {
        method: 'PATCH',
        token: orgToken,
        body: { name },
      });
    const first = await update('Alpha 2');
    const second = await update('Alpha 3');
    assert.equal(second.status, 200, second.text);
    assert.ok(
      Date.parse(second.body.organization.updatedAt) >
        Date.parse(first.body.organization.updatedAt),
    );
  });

  it('checks account and session of an identity request in one query', async (t) => {
    const query = t.mock.method(pg.Client.prototype, 'query');
    const response = await api.request('/api/v1/users/me', { token: owner(0).userToken });
    assert.equal(response.status, 200, response.text);
    // Two transactions of four calls: authentication, then the profile itself.
    assert.equal(query.mock.callCount(), 8);
  });

  it('serves organization requests in two transactions (8 database calls)', async (t) => {
    const query = t.mock.method(pg.Client.prototype, 'query');
    const { orgToken } = owner(0);
    for (const path of ['/current', '/current/members']) {
      query.mock.resetCalls();
      const response = await api.request(`/api/v1/organizations${path}`, { token: orgToken });
      assert.equal(response.status, 200, response.text);
      assert.equal(query.mock.callCount(), 8, path);
    }
  });

  it('refuses a removed member, but not their identity token', async () => {
    const { orgId, orgToken, userToken } = owner(2);
    await local.runAs('postgres', (db) =>
      db.exec(`DELETE FROM organization_members WHERE organization_id = '${orgId}'`),
    );
    const removed = await api.request('/api/v1/organizations/current', { token: orgToken });
    assert.equal(removed.status, 403);
    assert.equal(removed.body.error.code, 'ORG_ACCESS_DENIED');
    assert.equal((await api.request('/api/v1/users/me', { token: userToken })).status, 200);
  });

  it('rechecks account and membership from the database on every organization request', async () => {
    const { orgId, orgToken, userToken } = owner(1);
    const current = () => api.request('/api/v1/organizations/current', { token: orgToken });
    const asAdmin = (sql: string) => local.runAs('postgres', (db) => db.exec(sql));
    assert.equal((await current()).status, 200);

    await asAdmin(
      `UPDATE organization_members SET role = 'viewer' WHERE organization_id = '${orgId}'`,
    );
    const demoted = await api.request('/api/v1/organizations/current', {
      method: 'PATCH',
      token: orgToken,
      body: { name: 'Denied' },
    });
    assert.equal(demoted.status, 403);

    await asAdmin(`UPDATE users SET status = 'suspended' WHERE email = 'beta@example.test'`);
    assert.equal((await current()).status, 401);
    await asAdmin(`UPDATE users SET status = 'active' WHERE email = 'beta@example.test'`);
    assert.equal((await current()).status, 401, 'the suspension ended the session');
    assert.equal((await api.request('/api/v1/users/me', { token: userToken })).status, 401);
  });
});

describe('Local PostgreSQL data directory', () => {
  it('keeps data between restarts without repeating migrations', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexacrm-local-db-'));
    try {
      const id = crypto.randomUUID();
      const first = await startLocalDatabase({ dataDir: directory });
      await first.runAs('postgres', (db) =>
        db.query("INSERT INTO organizations (id, name, slug) VALUES ($1, 'Kept', 'kept')", [id]),
      );
      await first.close();

      const second = await startLocalDatabase({ dataDir: directory });
      const { rows } = await second.runAs('postgres', (db) =>
        db.query('SELECT id, current_user FROM organizations'),
      );
      const role = await second.runAs('nexacrm_app', (db) =>
        db.query('SELECT 1 FROM organizations'),
      );
      await second.close();
      assert.deepEqual(rows, [{ id, current_user: 'postgres' }]);
      assert.equal(role.rows.length, 0);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('Database integration suites on local PostgreSQL', { concurrency: true }, () => {
  const backendDir = fileURLToPath(new URL('../../../', import.meta.url));

  const runSuite = async (
    file: string,
    environment: (url: string) => Record<string, string>,
  ): Promise<void> => {
    const local = await startLocalDatabase();
    try {
      const env: NodeJS.ProcessEnv = { ...process.env, ...environment(local.url) };
      // The child must be an independent run, and must not be able to use a remote database.
      delete env['NODE_TEST_CONTEXT'];
      delete env['ALLOW_REMOTE_DATABASE'];
      const args = ['--import', 'tsx', '--experimental-test-module-mocks', '--test'];
      const child = spawn(
        process.execPath,
        [...args, '--test-reporter=tap', `src/db/__tests__/${file}`],
        { cwd: backendDir, env, timeout: 90_000 },
      );
      let output = '';
      child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
      const code = await new Promise((resolve) => child.on('close', resolve));
      assert.equal(code, 0, output);
      assert.match(output, /^# fail 0$/m);
      assert.match(output, /^# skipped 0$/m);
    } finally {
      await local.close();
    }
  };

  it('passes the live validation suite, including the 0003 to 0008 restrictions', () =>
    runSuite('live-validation.integration.test.ts', (url) => ({
      DATABASE_URL: url,
      LIVE_DB_STAGE: 'after-0008',
    })));

  it('passes the RLS isolation suite', () =>
    runSuite('rls-isolation.integration.test.ts', (url) => ({
      TEST_DATABASE_URL: url,
      RUN_DB_RLS_TESTS: 'true',
    })));
});
