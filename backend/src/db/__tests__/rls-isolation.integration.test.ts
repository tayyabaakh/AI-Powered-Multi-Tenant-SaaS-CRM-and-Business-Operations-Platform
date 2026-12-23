import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { before, describe, it } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { registerCleanupTest } from '../../test-support/cleanup.js';
import { withDatabaseError } from '../../test-support/query-error.js';
import { useTestDatabaseEnv } from '../../test-support/test-database.js';
import type { AppDatabase } from '../client.js';
import {
  activities,
  contacts,
  customers,
  deals,
  notes,
  organizationMembers,
  organizations,
  users,
} from '../schema/index.js';
import { getCurrentOrgId, withTenantTransaction, withUserTransaction } from '../tenant.js';

/**
 * Live PostgreSQL Cross-Tenant RLS & Users-Security Integration Tests.
 *
 * STRICTLY OPT-IN: Runs ONLY when `RUN_DB_RLS_TESTS=true` is explicitly set AND
 * `TEST_DATABASE_URL` (backend/.env.test) names an isolated test database with
 * migrations 0000, 0001, and 0002 applied. It never uses the application `DATABASE_URL`.
 * All tests connect via the least-privilege runtime role (`nexacrm_app`).
 *
 * Use a disposable test branch: each run deletes its CRM rows but deliberately keeps its two
 * users, organizations, and memberships, because the runtime role is not meant to delete them.
 * Their IDs, emails, and slugs contain full random UUIDs, so they cannot affect later runs.
 * Recreate the branch to remove them.
 */
const shouldRun = process.env.RUN_DB_RLS_TESTS === 'true';

describe('Live Neon RLS Tenant Isolation (nexacrm_app)', { skip: !shouldRun }, () => {
  let db: AppDatabase;
  let closePoolFn: () => Promise<void>;
  let queryPool: (text: string) => Promise<{ rows: Array<Record<string, unknown>> }>;

  const orgAId = crypto.randomUUID();
  const orgBId = crypto.randomUUID();
  const userAId = crypto.randomUUID();
  const userBId = crypto.randomUUID();
  const customerAId = crypto.randomUUID();
  const customerBId = crypto.randomUUID();
  const contactAId = crypto.randomUUID();
  const contactBId = crypto.randomUUID();
  const dealAId = crypto.randomUUID();
  const dealBId = crypto.randomUUID();
  const activityBId = crypto.randomUUID();
  const noteBId = crypto.randomUUID();
  const emailA = `alice-${userAId}@rls-test.local`;
  const emailB = `bob-${userBId}@rls-test.local`;

  before(async () => {
    // Throws unless TEST_DATABASE_URL is a different endpoint from the application database.
    useTestDatabaseEnv();
    const clientModule = await import('../client.js');
    db = clientModule.getDb();
    closePoolFn = clientModule.closePool;
    queryPool = async (text: string) => clientModule.getPool().query(text);
  });

  async function deleteCrmRows(orgId: string): Promise<void> {
    await withTenantTransaction(
      orgId,
      async (tx) => {
        await tx.delete(notes).where(eq(notes.organizationId, orgId));
        await tx.delete(activities).where(eq(activities.organizationId, orgId));
        await tx.delete(deals).where(eq(deals.organizationId, orgId));
        await tx.delete(contacts).where(eq(contacts.organizationId, orgId));
        await tx.delete(customers).where(eq(customers.organizationId, orgId));
      },
      db,
    );
  }

  it('enforces least-privilege runtime role restrictions (no SUPERUSER, BYPASSRLS, CREATE, TRUNCATE, or direct password_hash SELECT)', async () => {
    const result = await queryPool(`
      SELECT
        current_user,
        r.rolsuper,
        r.rolbypassrls,
        has_schema_privilege(current_user, 'public', 'CREATE') AS can_create
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);

    const row = result.rows[0];
    assert.ok(row);
    assert.equal(row['current_user'], 'nexacrm_app');
    assert.equal(row['rolsuper'], false);
    assert.equal(row['rolbypassrls'], false);
    assert.equal(row['can_create'], false);

    await assert.rejects(
      () => queryPool('CREATE TABLE public.__rls_forbidden_test (id int)'),
      /permission denied/i,
    );
    await assert.rejects(() => queryPool('TRUNCATE TABLE customers'), /permission denied/i);
    await assert.rejects(
      () => queryPool('SELECT password_hash FROM public.users LIMIT 1'),
      /permission denied/i,
    );
  });

  it('fails closed when app.current_org_id or app.current_user_id is unset', async () => {
    assert.equal((await db.select().from(customers)).length, 0);
    assert.equal((await db.select({ id: users.id, email: users.email }).from(users)).length, 0);

    await assert.rejects(
      () =>
        withDatabaseError(
          db.insert(customers).values({
            id: crypto.randomUUID(),
            organizationId: crypto.randomUUID(),
            name: 'Should Fail Closed',
          }),
        ),
      /row-level security policy/i,
    );
  });

  it('isolates Organization A and Organization B bidirectionally and protects global users', async () => {
    await withUserTransaction(
      userAId,
      async (tx) => {
        await tx.insert(users).values({
          id: userAId,
          name: 'Alice TenantA',
          email: emailA,
          passwordHash: 'argon2id-test-placeholder-a',
        });
      },
      db,
    );
    await withUserTransaction(
      userBId,
      async (tx) => {
        await tx.insert(users).values({
          id: userBId,
          name: 'Bob TenantB',
          email: emailB,
          passwordHash: 'argon2id-test-placeholder-b',
        });
      },
      db,
    );

    // auth_lookup_user_by_email returns strictly the requested user
    const lookupRes = await db.execute<{ id: string; email: string }>(
      sql`SELECT id, email FROM public.auth_lookup_user_by_email(${emailA.toUpperCase()})`,
    );
    assert.equal(lookupRes.rows.length, 1);
    assert.equal(lookupRes.rows[0]?.id, userAId);

    // Seed Org A and Org B
    await withTenantTransaction(
      orgAId,
      async (tx) => {
        assert.equal(await getCurrentOrgId(tx), orgAId);
        await tx.insert(organizations).values({
          id: orgAId,
          name: 'Org Alpha Test',
          slug: `org-alpha-${orgAId}`,
        });
        await tx.insert(organizationMembers).values({
          organizationId: orgAId,
          userId: userAId,
          role: 'owner',
        });
        await tx.insert(customers).values({
          id: customerAId,
          organizationId: orgAId,
          name: 'Customer A',
        });
        await tx.insert(contacts).values({
          id: contactAId,
          organizationId: orgAId,
          customerId: customerAId,
          firstName: 'Alice',
          lastName: 'Contact',
        });
        await tx.insert(deals).values({
          id: dealAId,
          organizationId: orgAId,
          customerId: customerAId,
          title: 'Deal A',
          assignedTo: userAId,
        });
      },
      db,
    );

    await withTenantTransaction(
      orgBId,
      async (tx) => {
        await tx.insert(organizations).values({
          id: orgBId,
          name: 'Org Beta Test',
          slug: `org-beta-${orgBId}`,
        });
        await tx.insert(organizationMembers).values({
          organizationId: orgBId,
          userId: userBId,
          role: 'owner',
        });
        await tx.insert(customers).values({
          id: customerBId,
          organizationId: orgBId,
          name: 'Customer B',
        });
        await tx.insert(contacts).values({
          id: contactBId,
          organizationId: orgBId,
          customerId: customerBId,
          firstName: 'Bob',
          lastName: 'Contact',
        });
        await tx.insert(deals).values({
          id: dealBId,
          organizationId: orgBId,
          customerId: customerBId,
          title: 'Deal B',
          assignedTo: userBId,
        });
        await tx.insert(activities).values({
          id: activityBId,
          organizationId: orgBId,
          customerId: customerBId,
          dealId: dealBId,
          assignedTo: userBId,
          type: 'call',
          title: 'Secret Beta Call',
        });
        await tx.insert(notes).values({
          id: noteBId,
          organizationId: orgBId,
          customerId: customerBId,
          dealId: dealBId,
          createdBy: userBId,
          content: 'Confidential Beta Note',
        });
      },
      db,
    );

    // User A cannot see User B's profile or org memberships via auth_list_user_organizations
    await withUserTransaction(
      userAId,
      async (tx) => {
        const visibleUsers = await tx.select({ id: users.id }).from(users);
        assert.deepEqual(
          visibleUsers.map((u) => u.id),
          [userAId],
        );

        const ownOrgs = await tx.execute<{ organization_id: string }>(
          sql`SELECT organization_id FROM public.auth_list_user_organizations(${userAId}::uuid)`,
        );
        assert.deepEqual(
          ownOrgs.rows.map((r) => r.organization_id),
          [orgAId],
        );

        const victimOrgs = await tx.execute<{ organization_id: string }>(
          sql`SELECT organization_id FROM public.auth_list_user_organizations(${userBId}::uuid)`,
        );
        assert.equal(victimOrgs.rows.length, 0);
      },
      db,
    );

    // Org A sees its own records and NONE of Org B's
    await withTenantTransaction(
      orgAId,
      async (tx) => {
        assert.deepEqual(
          (await tx.select().from(organizations)).map((o) => o.id),
          [orgAId],
        );
        assert.equal(
          (await tx.select().from(customers).where(eq(customers.id, customerAId))).length,
          1,
        );
        assert.equal(
          (await tx.select().from(customers).where(eq(customers.id, customerBId))).length,
          0,
        );
        assert.equal(
          (await tx.select().from(contacts).where(eq(contacts.id, contactBId))).length,
          0,
        );
        assert.equal((await tx.select().from(deals).where(eq(deals.id, dealBId))).length, 0);
        assert.equal(
          (await tx.select().from(activities).where(eq(activities.id, activityBId))).length,
          0,
        );
        assert.equal((await tx.select().from(notes).where(eq(notes.id, noteBId))).length, 0);
        assert.equal(
          (
            await tx
              .update(customers)
              .set({ name: 'Hijacked' })
              .where(eq(customers.id, customerBId))
              .returning()
          ).length,
          0,
        );
        assert.equal((await tx.delete(deals).where(eq(deals.id, dealBId)).returning()).length, 0);
      },
      db,
    );

    // Org B sees its own records and NONE of Org A's
    await withTenantTransaction(
      orgBId,
      async (tx) => {
        assert.deepEqual(
          (await tx.select().from(organizations)).map((o) => o.id),
          [orgBId],
        );
        assert.equal(
          (await tx.select().from(customers).where(eq(customers.id, customerBId))).length,
          1,
        );
        assert.equal(
          (await tx.select().from(customers).where(eq(customers.id, customerAId))).length,
          0,
        );
        assert.equal(
          (await tx.select().from(contacts).where(eq(contacts.id, contactAId))).length,
          0,
        );
        assert.equal((await tx.select().from(deals).where(eq(deals.id, dealAId))).length, 0);
      },
      db,
    );

    // Cross-tenant INSERT and composite FK injections are rejected
    await assert.rejects(
      () =>
        withTenantTransaction(
          orgAId,
          async (tx) => {
            await tx.insert(customers).values({
              organizationId: orgBId,
              name: 'Cross-Tenant Inject',
            });
          },
          db,
        ),
      /row-level security policy/i,
    );

    await assert.rejects(
      () =>
        withTenantTransaction(
          orgAId,
          async (tx) => {
            await tx.insert(deals).values({
              organizationId: orgAId,
              customerId: customerBId,
              title: 'Cross-Tenant Customer Link',
            });
          },
          db,
        ),
      /foreign key constraint/i,
    );

    await assert.rejects(
      () =>
        withTenantTransaction(
          orgAId,
          async (tx) => {
            await tx.insert(deals).values({
              organizationId: orgAId,
              customerId: customerAId,
              title: 'Cross-Tenant Assignee Link',
              assignedTo: userBId,
            });
          },
          db,
        ),
      /foreign key constraint/i,
    );

    // Context clears cleanly after COMMIT
    const afterCommit = await db.execute<{
      current_org_id: string | null;
      current_user_id: string | null;
    }>(
      sql`SELECT
        NULLIF(current_setting('app.current_org_id', true), '') AS current_org_id,
        NULLIF(current_setting('app.current_user_id', true), '') AS current_user_id`,
    );
    assert.equal(afterCommit.rows[0]?.current_org_id ?? null, null);
    assert.equal(afterCommit.rows[0]?.current_user_id ?? null, null);
  });

  // Must stay last: it closes the pool.
  registerCleanupTest([
    { name: 'Organization A CRM rows', run: () => deleteCrmRows(orgAId) },
    { name: 'Organization B CRM rows', run: () => deleteCrmRows(orgBId) },
    { name: 'connection pool', run: () => closePoolFn() },
  ]);
});
