import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { before, describe, it, mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import {
  ACTIVITY_PRIORITIES,
  ACTIVITY_STATUSES,
  ACTIVITY_TYPES,
} from '../../common/activity-options.js';
import { DEAL_STAGES } from '../../common/deal-pipeline.js';
import { registerCleanupTest } from '../../test-support/cleanup.js';
import { startTestServer, type TestServer } from '../../test-support/http-server.js';
import { withDatabaseError } from '../../test-support/query-error.js';
import { TEST_JWT_CONFIG, applyOfflineTestEnv } from '../../test-support/offline-env.js';
import {
  openRollbackOnlyDb,
  type RollbackOnlyDatabase,
} from '../../test-support/rollback-only-db.js';
import { signAccessToken } from '../../modules/auth/jwt.js';
import type { AppDatabase } from '../client.js';
import {
  assertDatabaseAccessAllowed,
  buildPoolSslConfig,
  normalizePoolConnectionString,
  validateDatabaseUrl,
} from '../config.js';
import * as schema from '../schema/index.js';
import {
  getCurrentOrgId,
  withTenantTransaction,
  withUserTransaction,
  type TenantTransaction,
} from '../tenant.js';

/**
 * Validates the live application database (DATABASE_URL, role nexacrm_app) without leaving
 * anything behind. All writes happen in one transaction that can only be rolled back, and
 * every row touched is created by this run. The pooling checks write nothing.
 *
 * Runs only with LIVE_DB_STAGE=after-0008. The API needs migrations 0004 (signing in), 0006
 * (customers) and 0007 (deals), so there is nothing to validate before them; use
 * db-review/phase4-preflight.sql for that.
 *
 * A remote database also needs ALLOW_REMOTE_DATABASE=true. `npm test` runs this suite against
 * the local database (see local-postgres.test.ts).
 */
const stage = process.env['LIVE_DB_STAGE'];
if (stage !== undefined && stage !== 'after-0008') {
  throw new Error('LIVE_DB_STAGE must be after-0008');
}

const {
  refreshSessions,
  users,
  organizations,
  organizationMembers,
  customers,
  contacts,
  deals,
  dealStageChanges,
  activities,
  notes,
} = schema;

const RLS_VIOLATION = /violates row-level security policy/i;
const PERMISSION_DENIED = /permission denied/i;
const PASSWORD = 'Live-validation-1';

function readDatabaseUrl(): string {
  const envPath = fileURLToPath(new URL('../../../.env', import.meta.url));
  const fileEnv = fs.existsSync(envPath) ? parse(fs.readFileSync(envPath)) : {};
  const url = process.env['DATABASE_URL'] ?? fileEnv['DATABASE_URL'];
  const result = validateDatabaseUrl(url, { label: 'DATABASE_URL', expectedRole: 'nexacrm_app' });
  if (!url || !result.ok) {
    throw new Error(result.errors.join('; '));
  }
  assertDatabaseAccessAllowed(url, 'DATABASE_URL');
  return url.trim();
}

function openPool(databaseUrl: string): pg.Pool {
  const ssl = buildPoolSslConfig(databaseUrl);
  return new pg.Pool({
    connectionString: normalizePoolConnectionString(databaseUrl),
    ...(ssl ? { ssl } : {}),
    max: 4,
    connectionTimeoutMillis: 15_000,
    query_timeout: 15_000,
    application_name: 'nexacrm-live-validation',
  });
}

describe(`Live validation without persistent writes (${stage})`, { skip: !stage }, () => {
  const run = crypto.randomUUID();
  const email = (name: string): string => `${name}-${run}@live-validation.invalid`;
  const slug = (name: string): string => `live-${name}-${run}`;

  let databaseUrl: string;
  let live: RollbackOnlyDatabase;
  let db: AppDatabase;
  let api: TestServer;

  let userA: { id: string; token: string };
  let userB: { id: string; token: string };
  let orgA: { id: string; token: string };
  let orgB: { id: string; token: string };

  const asOrg = <T>(orgId: string, callback: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
    withTenantTransaction(orgId, callback, db);
  const asUser = <T>(userId: string, callback: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
    withUserTransaction(userId, callback, db);
  const post = (path: string, body: unknown, token?: string) =>
    api.request(path, { method: 'POST', body, ...(token ? { token } : {}) });
  const patch = (path: string, body: unknown, token: string) =>
    api.request(path, { method: 'PATCH', body, token });
  const login = async (address: string, password = PASSWORD): Promise<number> =>
    (await post('/api/v1/auth/login', { email: address, password })).status;

  before(async () => {
    databaseUrl = readDatabaseUrl();
    applyOfflineTestEnv({ DATABASE_URL: databaseUrl });
    live = await openRollbackOnlyDb(databaseUrl);
    db = live.db;

    const unavailable = (): never => {
      throw new Error('Only the rollback-only database is available during live validation');
    };
    mock.module(new URL('../client.ts', import.meta.url).href, {
      namedExports: {
        getDb: () => db,
        getPool: unavailable,
        connectDb: unavailable,
        closePool: unavailable,
        checkDatabaseHealth: unavailable,
      },
    });
    api = await startTestServer();
  });

  it('registers users, stores only a password hash, and rejects a duplicate email', async () => {
    const register = async (name: string) => {
      const response = await post('/api/v1/auth/register', {
        name,
        email: email(name),
        password: PASSWORD,
      });
      assert.equal(response.status, 201, response.text);
      assert.doesNotMatch(response.text, /argon2|password/i);
      return { id: response.body.user.id as string, token: response.body.accessToken as string };
    };
    userA = await register('alice');
    userB = await register('bob');

    const duplicate = await post('/api/v1/auth/register', {
      name: 'Alice',
      email: email('ALICE'),
      password: PASSWORD,
    });
    assert.equal(duplicate.status, 409, duplicate.text);
  });

  it('logs in only with the correct password and an active account', async () => {
    assert.equal(await login(email('alice')), 200);
    assert.equal(await login(email('alice'), 'Wrong-password-1'), 401);
    assert.equal(await login(email('nobody')), 401);

    const [credentials] = (
      await db.execute<{ password_hash: string }>(
        sql`SELECT password_hash FROM public.auth_lookup_user_by_email(${email('alice')})`,
      )
    ).rows;
    assert.match(credentials?.password_hash ?? '', /^\$argon2id\$/);

    for (const status of ['suspended', 'deactivated', 'invited'] as const) {
      const id = crypto.randomUUID();
      await asUser(id, (tx) =>
        tx.insert(users).values({
          id,
          name: status,
          email: email(status),
          passwordHash: credentials?.password_hash ?? '',
          status,
        }),
      );
      assert.equal(await login(email(status)), 401, status);
      // With a usable session, so that only the status can be the reason for the refusal.
      const sessionId = crypto.randomUUID();
      await asUser(id, (tx) =>
        tx.insert(refreshSessions).values({
          familyId: sessionId,
          userId: id,
          tokenHash: crypto.randomBytes(32).toString('hex'),
          expiresAt: sql`now() + interval '1 hour'`,
          familyExpiresAt: sql`now() + interval '1 hour'`,
        }),
      );
      const { token } = await signAccessToken({ userId: id, sessionId }, TEST_JWT_CONFIG);
      const existing = await api.request('/api/v1/users/me', { token });
      assert.equal(existing.status, 401, `${status} user with an existing token`);
    }
  });

  it('refreshes, detects reuse, and signs out, storing only hashes', async () => {
    const cookieOf = (response: Awaited<ReturnType<typeof post>>): string =>
      response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const send = (action: string, cookie: string) =>
      api.request(`/api/v1/auth/${action}`, {
        method: 'POST',
        headers: { origin: 'http://localhost:5173', 'x-csrf-protection': '1', cookie },
      });
    const signIn = async () =>
      cookieOf(await post('/api/v1/auth/login', { email: email('alice'), password: PASSWORD }));
    const me = async (token: string) => (await api.request('/api/v1/users/me', { token })).status;

    const first = await signIn();
    const refreshed = await send('refresh', first);
    assert.equal(refreshed.status, 200, refreshed.text);
    assert.equal(refreshed.body.user.id, userA.id);
    assert.equal((await send('refresh', first)).status, 409, 'repeated at once');
    assert.equal(await me(refreshed.body.accessToken), 200);
    assert.equal((await send('logout', cookieOf(refreshed))).status, 204);
    assert.equal(await me(refreshed.body.accessToken), 401, 'access token after signing out');
    assert.equal((await send('refresh', cookieOf(refreshed))).status, 401);

    const reused = await signIn();
    const latest = cookieOf(await send('refresh', reused));
    await asUser(userA.id, (tx) =>
      tx
        .update(refreshSessions)
        .set({ rotatedAt: sql`now() - interval '1 hour'` })
        .where(and(isNull(refreshSessions.revokedAt), isNotNull(refreshSessions.rotatedAt))),
    );
    assert.equal((await send('refresh', reused)).status, 401, 'reused later');
    assert.equal((await send('refresh', latest)).status, 401, 'same session');

    await asUser(userB.id, async (tx) => {
      const visible = await tx.select({ userId: refreshSessions.userId }).from(refreshSessions);
      assert.ok(visible.length > 0 && visible.every((row) => row.userId === userB.id));
    });
    await assert.rejects(
      asUser(userA.id, (tx) =>
        tx.select({ hash: refreshSessions.tokenHash }).from(refreshSessions),
      ),
      PERMISSION_DENIED,
    );
  });

  it('has the trigger that ends sessions when a status changes (0005)', async () => {
    // The API may not change a status, so only the presence of the trigger can be checked here.
    const { rows } = await db.execute(sql`
      SELECT t.tgenabled AS enabled, p.prosecdef AS definer,
             has_function_privilege(p.oid, 'EXECUTE') AS callable
        FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
       WHERE t.tgrelid = 'public.users'::regclass
         AND t.tgname = 'users_end_sessions_on_status_change_trg'`);
    assert.deepEqual(rows, [{ enabled: 'O', definer: true, callable: false }]);
  });

  it('accepts only members of the same organization as the assignee of a customer (0006)', async () => {
    const { rows } = await db.execute(sql`
      SELECT pg_get_constraintdef(c.oid) AS definition
        FROM pg_catalog.pg_constraint c
       WHERE c.conrelid = 'public.customers'::regclass
         AND c.conname = 'customers_org_assignee_fk'`);
    assert.match(
      String(rows[0]?.['definition']),
      /^FOREIGN KEY \(organization_id, assigned_to\) REFERENCES .*\(organization_id, user_id\)/,
    );
  });

  it('has the pipeline stages, and an append-only history of them (0007)', async () => {
    const { rows } = await db.execute(sql`
      SELECT enum_range(NULL::deal_stage)::text AS stages,
             has_table_privilege('deal_stage_changes', 'SELECT') AS can_read,
             has_table_privilege('deal_stage_changes', 'INSERT') AS can_add,
             has_table_privilege('deal_stage_changes', 'UPDATE') AS can_change,
             has_table_privilege('deal_stage_changes', 'DELETE') AS can_delete,
             (SELECT relrowsecurity AND relforcerowsecurity FROM pg_catalog.pg_class
               WHERE oid = 'public.deal_stage_changes'::regclass) AS rls,
             (SELECT pg_get_constraintdef(oid) FROM pg_catalog.pg_constraint
               WHERE conname = 'deals_org_customer_contact_fk') AS contact_key`);
    const { contact_key: contactKey, ...rest } = rows[0] ?? {};
    assert.deepEqual(rest, {
      stages: `{${DEAL_STAGES.join(',')}}`,
      can_read: true,
      can_add: true,
      can_change: false,
      can_delete: false,
      rls: true,
    });
    assert.match(String(contactKey), /ON DELETE SET NULL \(contact_id\)$/);
  });

  it('ties activities and notes to one customer, and stamps their changes (0008)', async () => {
    const { rows } = await db.execute(sql`
      SELECT enum_range(NULL::activity_type)::text AS types,
             enum_range(NULL::activity_status)::text AS statuses,
             enum_range(NULL::activity_priority)::text AS priorities,
             (SELECT count(*)::int FROM pg_catalog.pg_trigger
               WHERE tgname = 'activities_set_updated_at_trg' AND tgenabled = 'O') AS triggers,
             (SELECT array_agg(pg_get_constraintdef(oid) ORDER BY conname)
                FROM pg_catalog.pg_constraint
               WHERE conname IN ('activities_org_customer_contact_fk',
                                 'activities_org_customer_deal_fk',
                                 'notes_org_customer_deal_fk')) AS keys`);
    const { keys, ...rest } = rows[0] ?? {};
    assert.deepEqual(rest, {
      types: `{${ACTIVITY_TYPES.join(',')}}`,
      statuses: `{${ACTIVITY_STATUSES.join(',')}}`,
      priorities: `{${ACTIVITY_PRIORITIES.join(',')}}`,
      triggers: 1,
    });
    const [contactKey, ...dealKeys] = keys as string[];
    assert.match(String(contactKey), /ON DELETE SET NULL \(contact_id\)$/);
    assert.equal(dealKeys.length, 2);
    for (const key of dealKeys) assert.match(key, /ON UPDATE CASCADE ON DELETE CASCADE$/);
  });

  it('updates the own profile and requires the password to change the email', async () => {
    const me = '/api/v1/users/me';
    const renamed = await patch(me, { name: 'Alice Renamed' }, userA.token);
    assert.equal(renamed.status, 200, renamed.text);
    const reread = await api.request(me, { token: userA.token });
    assert.equal(reread.body.user.name, 'Alice Renamed');

    const next = email('alice.new');
    assert.equal((await patch(me, { email: next }, userA.token)).status, 400);
    const change = (address: string, currentPassword: string) =>
      patch(me, { email: address, currentPassword }, userA.token);
    assert.equal((await change(next, 'Wrong-password-1')).status, 403);
    assert.equal((await change(email('bob'), PASSWORD)).status, 409);
    assert.equal((await change(next, PASSWORD)).status, 200);
    assert.equal(await login(next), 200);
    assert.equal(await login(email('alice')), 401);
  });

  it('creates, lists, and updates organizations', async () => {
    const create = async (name: string, token: string) => {
      const response = await post('/api/v1/organizations', { name, slug: slug(name) }, token);
      assert.equal(response.status, 201, response.text);
      assert.equal(response.body.membership.role, 'owner');
      return {
        id: response.body.organization.id as string,
        token: response.body.orgAccessToken as string,
      };
    };
    orgA = await create('alpha', userA.token);
    orgB = await create('beta', userB.token);

    const taken = await post(
      '/api/v1/organizations',
      { name: 'Copy', slug: slug('alpha') },
      userB.token,
    );
    assert.equal(taken.status, 409);

    const current = '/api/v1/organizations/current';
    const updated = await patch(current, { name: 'Alpha 2', slug: slug('alpha2') }, orgA.token);
    assert.equal(updated.status, 200, updated.text);
    assert.equal(updated.body.organization.slug, slug('alpha2'));
    assert.equal(
      (await patch(current, { subscriptionPlan: 'enterprise' }, orgA.token)).status,
      400,
    );
    assert.equal((await patch(current, { slug: slug('beta') }, orgA.token)).status, 409);

    const list = await api.request('/api/v1/organizations', { token: userA.token });
    assert.deepEqual(
      list.body.organizations.map((org: { organizationId: string }) => org.organizationId),
      [orgA.id],
    );
  });

  it('switches organizations only for members and applies the live role', async () => {
    const select = (organizationId: string, token: string) =>
      post('/api/v1/organizations/select', { organizationId }, token);
    const current = '/api/v1/organizations/current';

    assert.equal((await select(orgB.id, userA.token)).status, 403);
    await asOrg(orgB.id, (tx) =>
      tx
        .insert(organizationMembers)
        .values({ organizationId: orgB.id, userId: userA.id, role: 'viewer' }),
    );
    assert.equal((await select(orgB.id, orgA.token)).status, 403, 'organization tokens cannot');
    const switched = await select(orgB.id, userA.token);
    assert.equal(switched.status, 200, switched.text);
    const token = switched.body.orgAccessToken as string;
    assert.equal((await api.request(current, { token })).body.organization.id, orgB.id);
    assert.equal((await patch(current, { name: 'Hijacked' }, token)).status, 403);

    const members = await api.request(`${current}/members`, { token: orgA.token });
    assert.deepEqual(
      members.body.members.map((member: { userId: string }) => member.userId),
      [userA.id],
    );
  });

  it('isolates every tenant-owned CRM table in both directions', async () => {
    const rowsFor = (orgId: string, userId: string) => {
      const [customerId, contactId, dealId, activityId, noteId] = Array.from({ length: 5 }, () =>
        crypto.randomUUID(),
      ) as [string, string, string, string, string];
      const base = { organizationId: orgId, customerId };
      return [
        [customers, { id: customerId, organizationId: orgId, name: 'Customer' }],
        [contacts, { ...base, id: contactId, firstName: 'First', lastName: 'Last' }],
        [deals, { ...base, id: dealId, title: 'Deal', assignedTo: userId }],
        [activities, { ...base, id: activityId, dealId, type: 'call', title: 'Call' }],
        [notes, { ...base, id: noteId, dealId, createdBy: userId, content: 'Note' }],
      ] as unknown as Array<[typeof customers, typeof customers.$inferInsert & { id: string }]>;
    };
    const rowsA = rowsFor(orgA.id, userA.id);
    const rowsB = rowsFor(orgB.id, userB.id);
    for (const [orgId, rows] of [
      [orgA.id, rowsA],
      [orgB.id, rowsB],
    ] as const) {
      await asOrg(orgId, async (tx) => {
        for (const [table, row] of rows) await tx.insert(table).values(row);
      });
    }

    for (const [own, other, ownRows, otherRows] of [
      [orgA.id, orgB.id, rowsA, rowsB],
      [orgB.id, orgA.id, rowsB, rowsA],
    ] as const) {
      for (const [index, [table, foreign]] of otherRows.entries()) {
        const mine = ownRows[index]?.[1];
        assert.ok(mine);
        const isForeign = eq(table.id, foreign.id);
        await asOrg(own, async (tx) => {
          assert.equal((await tx.select().from(table).where(eq(table.id, mine.id))).length, 1);
          assert.equal((await tx.select().from(table).where(isForeign)).length, 0);
          const updated = await tx.update(table).set({ organizationId: own }).where(isForeign);
          assert.equal(updated.rowCount, 0);
          assert.equal((await tx.delete(table).where(isForeign)).rowCount, 0);
        });
        await assert.rejects(
          asOrg(own, (tx) => tx.insert(table).values({ ...foreign, id: crypto.randomUUID() })),
          RLS_VIOLATION,
        );
        await assert.rejects(
          asOrg(own, (tx) =>
            tx.update(table).set({ organizationId: other }).where(eq(table.id, mine.id)),
          ),
          RLS_VIOLATION,
        );
      }
    }

    await assert.rejects(
      asOrg(orgA.id, (tx) =>
        tx
          .insert(deals)
          .values({ organizationId: orgA.id, customerId: rowsB[0]![1].id, title: 'Cross link' }),
      ),
      /foreign key constraint/i,
    );
  });

  it('isolates users, organizations, and memberships', async () => {
    await asOrg(orgA.id, async (tx) => {
      const visible = await tx.select({ id: organizations.id }).from(organizations);
      assert.deepEqual(visible, [{ id: orgA.id }]);
      const isForeign = eq(organizationMembers.organizationId, orgB.id);
      assert.equal((await tx.select().from(organizationMembers).where(isForeign)).length, 0);
      const renamed = await tx
        .update(organizations)
        .set({ name: 'Hijacked' })
        .where(eq(organizations.id, orgB.id));
      assert.equal(renamed.rowCount, 0);
    });
    await assert.rejects(
      asOrg(orgA.id, (tx) =>
        tx.insert(organizationMembers).values({ organizationId: orgB.id, userId: userA.id }),
      ),
      RLS_VIOLATION,
    );
    await assert.rejects(
      asOrg(orgA.id, (tx) =>
        tx.insert(organizations).values({ id: crypto.randomUUID(), name: 'X', slug: slug('x') }),
      ),
      RLS_VIOLATION,
    );

    await asUser(userA.id, async (tx) => {
      assert.deepEqual(await tx.select({ id: users.id }).from(users), [{ id: userA.id }]);
      const renamed = await tx
        .update(users)
        .set({ name: 'Hijacked' })
        .where(eq(users.id, userB.id));
      assert.equal(renamed.rowCount, 0);
      const foreignOrgs = await tx.execute(
        sql`SELECT 1 FROM public.auth_list_user_organizations(${userB.id}::uuid)`,
      );
      assert.equal(foreignOrgs.rows.length, 0);
    });
    await assert.rejects(
      asUser(userA.id, (tx) =>
        tx.insert(users).values({
          id: crypto.randomUUID(),
          name: 'X',
          email: email('x'),
          passwordHash: 'x',
        }),
      ),
      RLS_VIOLATION,
    );

    // Identity rows cannot be deleted, and roles cannot be changed, for any tenant (0003).
    const attempts: Array<() => Promise<{ rowCount: number | null }>> = [
      () => asUser(userA.id, (tx) => tx.delete(users).where(eq(users.id, userB.id))),
      () => asOrg(orgA.id, (tx) => tx.delete(organizations).where(eq(organizations.id, orgB.id))),
      () =>
        asOrg(orgA.id, (tx) =>
          tx.delete(organizationMembers).where(eq(organizationMembers.organizationId, orgB.id)),
        ),
      () =>
        asOrg(orgA.id, (tx) =>
          tx
            .update(organizationMembers)
            .set({ role: 'owner' })
            .where(
              and(
                eq(organizationMembers.organizationId, orgB.id),
                eq(organizationMembers.userId, userA.id),
              ),
            ),
        ),
    ];
    for (const attempt of attempts) {
      await assert.rejects(attempt(), PERMISSION_DENIED);
    }
  });

  it('returns nothing and accepts nothing without tenant or user context', async () => {
    await db.transaction(async (tx) => {
      for (const table of [
        users,
        organizations,
        organizationMembers,
        customers,
        contacts,
        deals,
        dealStageChanges,
        activities,
        notes,
      ]) {
        const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(table);
        assert.equal(row?.count, 0);
      }
    });
    await assert.rejects(
      withDatabaseError(
        db.transaction((tx) =>
          tx.insert(customers).values({ organizationId: orgA.id, name: 'No context' }),
        ),
      ),
      RLS_VIOLATION,
    );
  });

  it('never lets the runtime role read password hashes', async () => {
    await assert.rejects(
      asUser(userA.id, (tx) => tx.select({ hash: users.passwordHash }).from(users)),
      PERMISSION_DENIED,
    );
  });

  it('refuses privileged changes even to own rows (0003)', async () => {
    const self = eq(users.id, userA.id);
    const own = eq(organizations.id, orgA.id);
    const ownMembers = eq(organizationMembers.organizationId, orgA.id);
    const attempts: Record<string, () => Promise<unknown>> = {
      'user password': () =>
        asUser(userA.id, (tx) => tx.update(users).set({ passwordHash: 'x' }).where(self)),
      'user status': () =>
        asUser(userA.id, (tx) => tx.update(users).set({ status: 'active' }).where(self)),
      'user delete': () => asUser(userA.id, (tx) => tx.delete(users).where(self)),
      'member role': () =>
        asOrg(orgA.id, (tx) =>
          tx.update(organizationMembers).set({ role: 'viewer' }).where(ownMembers),
        ),
      'member delete': () =>
        asOrg(orgA.id, (tx) => tx.delete(organizationMembers).where(ownMembers)),
      'organization plan': () =>
        asOrg(orgA.id, (tx) =>
          tx.update(organizations).set({ subscriptionPlan: 'enterprise' }).where(own),
        ),
      'organization delete': () => asOrg(orgA.id, (tx) => tx.delete(organizations).where(own)),
    };
    for (const [name, attempt] of Object.entries(attempts)) {
      await assert.rejects(attempt(), PERMISSION_DENIED, name);
    }
  });

  it('blocks access to an organization as soon as its owner suspends it', async () => {
    const current = '/api/v1/organizations/current';
    assert.equal((await patch(current, { status: 'suspended' }, orgA.token)).status, 200);
    assert.equal((await api.request(current, { token: orgA.token })).status, 403);
  });

  registerCleanupTest([
    { name: 'API server', run: () => api.close() },
    { name: 'rollback', run: () => live.rollback() },
    {
      name: 'confirm that nothing was kept',
      run: async () => {
        const pool = openPool(databaseUrl);
        try {
          for (const name of ['alice', 'alice.new', 'bob', 'suspended']) {
            const { rows } = await pool.query(
              'SELECT 1 FROM public.auth_lookup_user_by_email($1)',
              [email(name)],
            );
            assert.equal(rows.length, 0, `${name} still exists`);
          }
        } finally {
          await pool.end();
        }
      },
    },
  ]);
});

// Separate suite: it starts after the transaction above has been rolled back.
describe('Live connection pooling without writes', { skip: !stage }, () => {
  let pool: pg.Pool;
  before(() => {
    pool = openPool(readDatabaseUrl());
  });

  it('keeps tenant context and timeouts inside each transaction on pooled connections', async () => {
    const pooled = drizzle(pool, { schema });
    const readContext = () =>
      pool.query<{ org: string | null }>(
        `SELECT NULLIF(current_setting('app.current_org_id', true), '') AS org`,
      );

    await Promise.all(
      Array.from({ length: 12 }, async () => {
        const orgId = crypto.randomUUID();
        await withTenantTransaction(
          orgId,
          async (tx) => {
            await tx.execute(sql`SELECT pg_sleep(0.02)`);
            assert.equal(await getCurrentOrgId(tx), orgId);
            const { rows } = await tx.execute<{ value: string }>(
              sql`SELECT current_setting('statement_timeout') AS value`,
            );
            assert.equal(rows[0]?.value, '10s');
          },
          pooled,
        );
      }),
    );
    await assert.rejects(
      withTenantTransaction(crypto.randomUUID(), (tx) => tx.execute(sql`SELECT 1/0`), pooled),
      /division by zero/,
    );

    const contexts = await Promise.all(Array.from({ length: 12 }, readContext));
    assert.ok(contexts.every(({ rows }) => rows[0]?.org === null));
  });

  registerCleanupTest([{ name: 'connection pool', run: () => pool.end() }]);
});
