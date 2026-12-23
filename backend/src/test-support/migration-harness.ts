import fs from 'node:fs';
import type { LocalDatabase } from '../local-db/local-database.js';

const read = (path: string): string =>
  fs.readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
export const readMigration = (name: string): string => read(`../db/migrations/${name}.sql`);
export const readRevert = (name: string): string => read(`../../db-review/${name}.sql`);

/** As the Drizzle migrator runs it: everything or nothing. */
export const inTransaction = (statements: string): string => `BEGIN;\n${statements}\n;COMMIT;`;

/** Runs migrations and reversals directly against a local database, and describes the result. */
export function createMigrationHarness(local: LocalDatabase) {
  const run = (statements: string, role: 'nexacrm_migrator' | 'postgres' = 'nexacrm_migrator') =>
    local.runAs(role, async (db) => {
      try {
        return await db.exec(statements);
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    });
  const query = async (statement: string): Promise<unknown[] | undefined> =>
    (await run(statement, 'postgres'))[0]?.rows;

  /** Everything that describes the database: columns, constraints, indexes, policies, grants. */
  const structure = async (): Promise<string[]> => {
    const lines = await query(
      `SELECT line FROM (
         SELECT format('column %s.%s %s %s %s', table_name, column_name, udt_name, is_nullable,
                       column_default) AS line
           FROM information_schema.columns WHERE table_schema = 'public'
         UNION ALL SELECT format('constraint %s %s %s', conrelid::regclass, conname,
                                 pg_get_constraintdef(oid))
           FROM pg_constraint WHERE connamespace = 'public'::regnamespace
         UNION ALL SELECT indexdef FROM pg_indexes WHERE schemaname = 'public'
         UNION ALL SELECT format('policy %s %s %s %s %s', tablename, policyname, cmd, qual, with_check)
           FROM pg_policies
         UNION ALL SELECT format('grant %s %s %s', table_name, grantee, privilege_type)
           FROM information_schema.role_table_grants WHERE table_schema = 'public'
         UNION ALL SELECT format('rls %s %s %s', relname, relrowsecurity, relforcerowsecurity)
           FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
         UNION ALL SELECT format('trigger %s', pg_get_triggerdef(oid))
           FROM pg_trigger WHERE NOT tgisinternal
         UNION ALL SELECT format('type %s %s', t.typname,
                                 array_agg(e.enumlabel::text ORDER BY e.enumsortorder))
           FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY t.typname
       ) AS lines ORDER BY line`,
    );
    return (lines ?? []).map((row) => (row as { line: string }).line);
  };
  return { run, query, structure };
}
