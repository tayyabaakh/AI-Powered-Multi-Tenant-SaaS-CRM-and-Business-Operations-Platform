import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getTableConfig } from 'drizzle-orm/pg-core';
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
import { withTenantTransaction, withUserTransaction } from '../tenant.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const migrationsDir = path.resolve(__dirname, '../migrations');

const TENANT_SCOPED_TABLES = [
  { name: 'organizations', table: organizations, tenantColumn: 'id' },
  { name: 'organization_members', table: organizationMembers, tenantColumn: 'organization_id' },
  { name: 'customers', table: customers, tenantColumn: 'organization_id' },
  { name: 'contacts', table: contacts, tenantColumn: 'organization_id' },
  { name: 'deals', table: deals, tenantColumn: 'organization_id' },
  { name: 'activities', table: activities, tenantColumn: 'organization_id' },
  { name: 'notes', table: notes, tenantColumn: 'organization_id' },
] as const;

const ALL_TABLES = [
  'organizations',
  'users',
  'organization_members',
  'customers',
  'contacts',
  'deals',
  'activities',
  'notes',
] as const;

const UPDATED_AT_TABLES = [
  'organizations',
  'users',
  'customers',
  'contacts',
  'deals',
  'notes',
] as const;

function readMigrationFile(prefix: string): string {
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.sql'));
  assert.equal(files.length, 1, `Expected exactly one migration starting with ${prefix}`);
  const fileName = files[0];
  assert.ok(fileName, `Missing migration file for ${prefix}`);
  return fs.readFileSync(path.join(migrationsDir, fileName), 'utf8');
}

describe('Drizzle Schema Structure & Multi-Tenant Design', () => {
  it('defines UUID primary keys on all 8 core tables', () => {
    for (const [name, table] of [
      ['organizations', organizations],
      ['users', users],
      ['organization_members', organizationMembers],
      ['customers', customers],
      ['contacts', contacts],
      ['deals', deals],
      ['activities', activities],
      ['notes', notes],
    ] as const) {
      const config = getTableConfig(table);
      assert.equal(config.name, name);
      const idCol = config.columns.find((col) => col.name === 'id');
      assert.ok(idCol, `${name} must have an id column`);
      assert.equal(idCol.primary, true, `${name}.id must be primary key`);
      assert.equal(idCol.getSQLType(), 'uuid', `${name}.id must be uuid`);
    }
  });

  it('requires non-null organization_id on every tenant-owned child table', () => {
    for (const entry of TENANT_SCOPED_TABLES) {
      if (entry.name === 'organizations') continue;
      const config = getTableConfig(entry.table);
      const orgCol = config.columns.find((col) => col.name === 'organization_id');
      assert.ok(orgCol, `${entry.name} must have organization_id`);
      assert.equal(orgCol.notNull, true, `${entry.name}.organization_id must be NOT NULL`);
      assert.equal(orgCol.getSQLType(), 'uuid', `${entry.name}.organization_id must be uuid`);
    }
  });

  it('defines composite tenant-safe foreign keys preventing cross-tenant links', () => {
    const contactsFk = getTableConfig(contacts).foreignKeys.find(
      (fk) => fk.getName() === 'contacts_org_customer_fk',
    );
    assert.ok(contactsFk, 'contacts must define composite FK contacts_org_customer_fk');

    const dealsCustomerFk = getTableConfig(deals).foreignKeys.find(
      (fk) => fk.getName() === 'deals_org_customer_fk',
    );
    const dealsAssigneeFk = getTableConfig(deals).foreignKeys.find(
      (fk) => fk.getName() === 'deals_org_assignee_fk',
    );
    assert.ok(dealsCustomerFk, 'deals must define deals_org_customer_fk');
    assert.ok(dealsAssigneeFk, 'deals must define deals_org_assignee_fk');

    const activitiesFks = getTableConfig(activities).foreignKeys.map((fk) => fk.getName());
    assert.ok(activitiesFks.includes('activities_org_customer_fk'));
    assert.ok(activitiesFks.includes('activities_org_deal_fk'));
    assert.ok(activitiesFks.includes('activities_org_assignee_fk'));

    const notesFks = getTableConfig(notes).foreignKeys.map((fk) => fk.getName());
    assert.ok(notesFks.includes('notes_org_customer_fk'));
    assert.ok(notesFks.includes('notes_org_deal_fk'));
    assert.ok(notesFks.includes('notes_org_creator_fk'));
  });

  it('defines explicit SELECT/INSERT/UPDATE/DELETE RLS policies for nexacrm_app', () => {
    for (const entry of TENANT_SCOPED_TABLES) {
      const config = getTableConfig(entry.table);
      assert.equal(config.enableRLS, true, `${entry.name} must enable RLS`);

      const byOp = new Map(config.policies.map((p) => [p.for, p]));
      for (const op of ['select', 'insert', 'update', 'delete'] as const) {
        const policy = byOp.get(op);
        assert.ok(policy, `${entry.name} must define a ${op} RLS policy`);
        if (op === 'select' || op === 'delete') {
          assert.ok(policy.using, `${entry.name} ${op} policy must define USING`);
        }
        if (op === 'insert') {
          assert.ok(policy.withCheck, `${entry.name} insert policy must define WITH CHECK`);
        }
        if (op === 'update') {
          assert.ok(policy.using, `${entry.name} update policy must define USING`);
          assert.ok(policy.withCheck, `${entry.name} update policy must define WITH CHECK`);
        }
      }
    }
  });
});

describe('Generated Migration SQL Security Audit (0000 to 0008)', () => {
  const migration0000 = readMigrationFile('0000_');
  const migration0001 = readMigrationFile('0001_');
  const migration0002 = readMigrationFile('0002_');
  const migration0003 = readMigrationFile('0003_');
  const migration0004 = readMigrationFile('0004_');
  const migration0005 = readMigrationFile('0005_');
  const migration0006 = readMigrationFile('0006_');
  const migration0007 = readMigrationFile('0007_');
  const migration0008 = readMigrationFile('0008_');
  const combinedSql = [
    migration0000,
    migration0001,
    migration0002,
    migration0003,
    migration0004,
    migration0005,
    migration0006,
    migration0007,
    migration0008,
  ].join('\n');

  it('registers all 9 migrations in order inside meta/_journal.json', () => {
    const journalPath = path.join(migrationsDir, 'meta', '_journal.json');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ idx: number; tag: string; when: number }>;
    };
    assert.equal(journal.entries.length, 9);
    assert.equal(journal.entries[0]?.idx, 0);
    assert.equal(journal.entries[1]?.idx, 1);
    assert.equal(journal.entries[2]?.idx, 2);
    assert.equal(journal.entries[3]?.idx, 3);
    assert.equal(journal.entries[4]?.idx, 4);
    assert.equal(journal.entries[5]?.idx, 5);
    assert.equal(journal.entries[6]?.idx, 6);
    assert.equal(journal.entries[7]?.idx, 7);
    assert.ok(journal.entries[0]?.tag.startsWith('0000_'));
    assert.ok(journal.entries[1]?.tag.startsWith('0001_'));
    assert.ok(journal.entries[2]?.tag.startsWith('0002_'));
    assert.ok(journal.entries[3]?.tag.startsWith('0003_'));
    assert.ok(journal.entries[4]?.tag.startsWith('0004_'));
    assert.ok(journal.entries[5]?.tag.startsWith('0005_'));
    assert.ok(journal.entries[6]?.tag.startsWith('0006_'));
    assert.ok(journal.entries[7]?.tag.startsWith('0007_'));
    assert.ok(journal.entries[8]?.tag.startsWith('0008_'));
    // Drizzle skips a migration that is dated before the last applied one.
    const dates = journal.entries.map((entry) => entry.when);
    assert.deepEqual(
      dates,
      [...dates].sort((a, b) => a - b),
    );
  });

  it('creates all 8 tables with no destructive or permissive catch-all statements', () => {
    for (const table of ALL_TABLES) {
      assert.match(migration0000, new RegExp(`CREATE TABLE "${table}"`));
    }

    // Strip single-line SQL comments so audit checks inspect executable SQL only.
    const executableSql = combinedSql
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n');

    assert.doesNotMatch(executableSql, /\bCREATE\s+ROLE\b/i);
    assert.doesNotMatch(executableSql, /\bSUPERUSER\b/i);
    assert.doesNotMatch(executableSql, /\bBYPASSRLS\b/i);
    assert.doesNotMatch(executableSql, /\bDROP\s+TABLE\b/i);
    assert.doesNotMatch(executableSql, /\bTRUNCATE\b/i);
    assert.doesNotMatch(executableSql, /\bneondb_owner\b/i);
    assert.doesNotMatch(executableSql, /USING\s*\(\s*true\s*\)/i);
    assert.doesNotMatch(executableSql, /WITH\s+CHECK\s*\(\s*true\s*\)/i);
  });

  it('enables and FORCES RLS on all 7 tenant-scoped tables and global users table', () => {
    for (const entry of TENANT_SCOPED_TABLES) {
      assert.match(
        migration0000,
        new RegExp(`ALTER TABLE "${entry.name}" ENABLE ROW LEVEL SECURITY;`),
      );
      assert.match(
        migration0001,
        new RegExp(`ALTER TABLE "${entry.name}" FORCE ROW LEVEL SECURITY;`),
      );
    }

    assert.match(migration0002, /ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;/);
    assert.match(migration0002, /ALTER TABLE "users" FORCE ROW LEVEL SECURITY;/);
  });

  it('creates fail-closed per-operation policies scoped TO "nexacrm_app"', () => {
    const contextExpr = "NULLIF\\(current_setting\\('app\\.current_org_id', true\\), ''\\)::uuid";

    for (const entry of TENANT_SCOPED_TABLES) {
      const colExpr = `"${entry.name}"\\."${entry.tenantColumn}" = ${contextExpr}`;

      assert.match(
        migration0000,
        new RegExp(
          `CREATE POLICY "${entry.name}_select_policy" ON "${entry.name}" AS PERMISSIVE FOR SELECT TO "nexacrm_app" USING \\(${colExpr}\\);`,
        ),
      );
      assert.match(
        migration0000,
        new RegExp(
          `CREATE POLICY "${entry.name}_insert_policy" ON "${entry.name}" AS PERMISSIVE FOR INSERT TO "nexacrm_app" WITH CHECK \\(${colExpr}\\);`,
        ),
      );
      assert.match(
        migration0000,
        new RegExp(
          `CREATE POLICY "${entry.name}_update_policy" ON "${entry.name}" AS PERMISSIVE FOR UPDATE TO "nexacrm_app" USING \\(${colExpr}\\) WITH CHECK \\(${colExpr}\\);`,
        ),
      );
      assert.match(
        migration0000,
        new RegExp(
          `CREATE POLICY "${entry.name}_delete_policy" ON "${entry.name}" AS PERMISSIVE FOR DELETE TO "nexacrm_app" USING \\(${colExpr}\\);`,
        ),
      );
    }
  });

  it('applies least-privilege grants, password_hash column restriction, SECURITY DEFINER hardening, and triggers', () => {
    assert.match(migration0001, /REVOKE CREATE ON SCHEMA "public" FROM "nexacrm_app";/);
    assert.match(migration0001, /GRANT USAGE ON SCHEMA "public" TO "nexacrm_app";/);
    assert.match(migration0001, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE/);
    assert.match(migration0001, /CREATE OR REPLACE FUNCTION "public"\."set_updated_at"\(\)/);

    for (const table of UPDATED_AT_TABLES) {
      assert.match(migration0001, new RegExp(`CREATE TRIGGER "${table}_set_updated_at_trg"`));
    }

    assert.match(migration0002, /REVOKE SELECT ON TABLE "users" FROM "nexacrm_app";/);
    assert.match(
      migration0002,
      /GRANT SELECT \("id", "name", "email", "status", "created_at", "updated_at"\)/,
    );
    assert.match(migration0002, /auth_lookup_user_by_email/);
    assert.match(migration0002, /auth_list_user_organizations/);
    assert.match(migration0002, /SET search_path = pg_catalog, public/);
    assert.match(
      migration0002,
      /REVOKE ALL ON FUNCTION "public"\."auth_lookup_user_by_email"\(text\) FROM PUBLIC;/,
    );
    assert.match(
      migration0002,
      /REVOKE ALL ON FUNCTION "public"\."auth_list_user_organizations"\(uuid\) FROM PUBLIC;/,
    );
  });

  it('limits nexacrm_app to the writes the API needs and checks the result (0003)', () => {
    for (const table of ['users', 'organization_members', 'organizations']) {
      assert.ok(
        migration0003.includes(
          `REVOKE UPDATE, DELETE ON TABLE "public"."${table}" FROM "nexacrm_app";`,
        ),
        table,
      );
    }

    // Any further grant must be a deliberate change to this test.
    assert.deepEqual(migration0003.match(/^GRANT .*$/gm), [
      'GRANT UPDATE ("name", "email") ON TABLE "public"."users" TO "nexacrm_app";--> statement-breakpoint',
      'GRANT UPDATE ("name", "slug", "status") ON TABLE "public"."organizations" TO "nexacrm_app";--> statement-breakpoint',
    ]);
    assert.match(
      migration0003,
      /ALTER DEFAULT PRIVILEGES FOR ROLE "nexacrm_migrator" IN SCHEMA "public"\s+REVOKE ALL ON TABLES FROM "nexacrm_app";/,
    );
    assert.equal(migration0003.match(/SET search_path = pg_catalog, public, pg_temp;/g)?.length, 2);
    assert.match(migration0003, /RAISE EXCEPTION '0003 verification failed/);
    // Drizzle supplies the transaction; its own COMMIT or ROLLBACK would break atomicity.
    assert.doesNotMatch(migration0003, /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
  });

  it('adds only refresh sessions, with forced RLS and minimal grants (0004)', () => {
    assert.match(migration0004, /ALTER TABLE "refresh_sessions" FORCE ROW LEVEL SECURITY;/);
    assert.deepEqual(
      migration0004.match(/^(CREATE (TABLE|TYPE|FUNCTION)|ALTER TABLE|DROP) \S+/gm),
      [
        'CREATE TYPE "public"."session_revoke_reason"',
        'CREATE TABLE "refresh_sessions"',
        'ALTER TABLE "refresh_sessions"',
        'ALTER TABLE "refresh_sessions"',
        'ALTER TABLE "refresh_sessions"',
      ],
    );
    // Any further grant must be a deliberate change to this test.
    const grants = migration0004
      .match(/^GRANT [\s\S]*?;/gm)
      ?.map((grant) => grant.split(/\s+/).join(' '));
    assert.deepEqual(grants, [
      'GRANT INSERT, DELETE ON TABLE "public"."refresh_sessions" TO "nexacrm_app";',
      'GRANT SELECT ("id", "family_id", "user_id", "created_at", "expires_at", "family_expires_at", "rotated_at", "revoked_at", "revoke_reason") ON TABLE "public"."refresh_sessions" TO "nexacrm_app";',
      'GRANT UPDATE ("rotated_at", "revoked_at", "revoke_reason") ON TABLE "public"."refresh_sessions" TO "nexacrm_app";',
    ]);
    assert.doesNotMatch(migration0004, /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
  });

  it('adds only the trigger that ends sessions, without giving the API anything (0005)', () => {
    assert.deepEqual(
      migration0005.match(/^(CREATE|ALTER|DROP|GRANT|REVOKE|INSERT|UPDATE|DELETE)\b.*$/gm),
      [
        'CREATE POLICY "refresh_sessions_end_select_migrator_policy"',
        'CREATE POLICY "refresh_sessions_end_update_migrator_policy"',
        'CREATE FUNCTION "public"."end_sessions_on_status_change"()',
        'REVOKE ALL ON FUNCTION "public"."end_sessions_on_status_change"() FROM PUBLIC, "nexacrm_app";--> statement-breakpoint',
        'CREATE TRIGGER "users_end_sessions_on_status_change_trg"',
      ],
    );
    assert.match(
      migration0005,
      /SECURITY DEFINER\s+SET search_path = pg_catalog, public, pg_temp\s/,
    );
    assert.doesNotMatch(migration0005, /TO "nexacrm_app"/);
    assert.doesNotMatch(migration0005, /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
  });

  it('adds only a tenant-safe assignee to customers (0006)', () => {
    assert.deepEqual(
      migration0006.match(/^(CREATE|ALTER|DROP|GRANT|REVOKE|INSERT|UPDATE|DELETE)\b.*$/gm),
      [
        'ALTER TABLE "customers" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint',
        'ALTER TABLE "customers" ADD CONSTRAINT "customers_org_assignee_fk" FOREIGN KEY ("organization_id","assigned_to") REFERENCES "public"."organization_members"("organization_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint',
        'CREATE INDEX "customers_org_assigned_to_idx" ON "customers" USING btree ("organization_id","assigned_to");--> statement-breakpoint',
      ],
    );
    assert.doesNotMatch(migration0006, /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
  });

  it('extends deals, and adds only an append-only history with minimal grants (0007)', () => {
    // Nothing is dropped, no row is updated, and any further grant must change this test.
    assert.deepEqual(migration0007.match(/^(DROP|GRANT|REVOKE|INSERT|UPDATE|DELETE)\b.*$/gm), [
      'REVOKE ALL ON TABLE "public"."deal_stage_changes" FROM PUBLIC, "nexacrm_app";--> statement-breakpoint',
      'GRANT SELECT, INSERT ON TABLE "public"."deal_stage_changes" TO "nexacrm_app";--> statement-breakpoint',
    ]);
    assert.deepEqual(migration0007.match(/^CREATE (TABLE|TYPE|FUNCTION|TRIGGER|POLICY) \S+/gm), [
      'CREATE TABLE "deal_stage_changes"',
      'CREATE POLICY "deal_stage_changes_select_policy"',
      'CREATE POLICY "deal_stage_changes_insert_policy"',
    ]);
    assert.match(migration0007, /ALTER TABLE "deal_stage_changes" FORCE ROW LEVEL SECURITY;/);
    assert.doesNotMatch(migration0007, /NO FORCE|DISABLE ROW LEVEL SECURITY/);
    assert.doesNotMatch(migration0007, /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
  });

  it('extends activities and notes without touching policies, grants or rows (0008)', () => {
    assert.deepEqual(migration0008.match(/^(DROP|GRANT|REVOKE|INSERT|UPDATE|DELETE)\b.*$/gm), [
      'DROP TYPE "public"."activity_type_before_0008";--> statement-breakpoint',
    ]);
    assert.deepEqual(migration0008.match(/^CREATE (TABLE|TYPE|FUNCTION|TRIGGER|POLICY) \S+/gm), [
      'CREATE TYPE "public"."activity_priority"',
      'CREATE TYPE "public"."activity_status"',
      'CREATE TYPE "public"."activity_type"',
      'CREATE TRIGGER "activities_set_updated_at_trg"',
    ]);
    assert.doesNotMatch(migration0008, /NO FORCE|(DISABLE|ENABLE) ROW LEVEL SECURITY|POLICY "/);
    assert.doesNotMatch(migration0008, /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im);
  });
});

describe('withTenantTransaction() & withUserTransaction() Pooling-Safe Helpers', () => {
  it('rejects empty, malformed, or SQL-injection-shaped IDs before opening a transaction', async () => {
    let txOpened = false;
    const mockDb = {
      transaction: async () => {
        txOpened = true;
      },
    } as unknown as AppDatabase;

    for (const badId of ['', 'not-a-uuid', "00000000-0000-0000-0000-000000000000' OR '1'='1"]) {
      await assert.rejects(
        () => withTenantTransaction(badId, async () => 'ok', mockDb),
        /Invalid tenant context/,
      );
      await assert.rejects(
        () => withUserTransaction(badId, async () => 'ok', mockDb),
        /Invalid user context/,
      );
    }

    assert.equal(txOpened, false, 'Transaction must not open for invalid identifiers');
  });

  it('sets transaction-local app.current_org_id and app.current_user_id via parameterized set_config(..., true)', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const userId = '22222222-2222-4222-8222-222222222222';
    const capturedQueries: string[] = [];

    const mockTx = {
      execute: async (query: { queryChunks: Array<{ value?: string[] } | string> }) => {
        const sqlText = query.queryChunks
          .map((chunk) => (typeof chunk === 'string' ? chunk : (chunk.value?.join('') ?? '?')))
          .join('');
        capturedQueries.push(sqlText);
        return { rows: [] };
      },
    };

    const mockDb = {
      transaction: async (fn: (tx: typeof mockTx) => Promise<string>) => fn(mockTx),
    } as unknown as AppDatabase;

    await withTenantTransaction(orgId, async () => 'ok', mockDb);
    await withUserTransaction(userId, async () => 'ok', mockDb);

    assert.equal(capturedQueries.length, 2);
    assert.match(capturedQueries[0] ?? '', /SELECT set_config\('app\.current_org_id', .*, true\)/);
    assert.match(capturedQueries[1] ?? '', /SELECT set_config\('app\.current_user_id', .*, true\)/);
  });
});
