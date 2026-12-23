import { sql, type SQL } from 'drizzle-orm';
import { pgPolicy, pgRole, type PgColumn, type PgPolicy } from 'drizzle-orm/pg-core';

/**
 * Reference to the pre-existing least-privilege runtime database role.
 * `.existing()` ensures Drizzle Kit does NOT emit `CREATE ROLE nexacrm_app`.
 */
export const nexacrmAppRole = pgRole('nexacrm_app').existing();

/**
 * Transaction-local tenant context expression.
 * Evaluates to NULL when `app.current_org_id` is unset or empty so RLS fails closed.
 */
export const currentOrgIdSql: SQL = sql`NULLIF(current_setting('app.current_org_id', true), '')::uuid`;

/**
 * Transaction-local identity of the authenticated user. NULL when unset, so RLS fails closed.
 */
export const currentUserIdSql: SQL = sql`NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

/**
 * Builds the standard set of four explicit tenant-isolation RLS policies
 * (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) scoped strictly to `nexacrm_app`.
 *
 * - For `organizations`, pass the `id` column.
 * - For all other tenant-owned tables, pass the `organization_id` column.
 */
export function buildTenantRlsPolicies(tableName: string, tenantColumn: PgColumn): PgPolicy[] {
  const tenantMatch: SQL = sql`${tenantColumn} = ${currentOrgIdSql}`;

  return [
    pgPolicy(`${tableName}_select_policy`, {
      as: 'permissive',
      for: 'select',
      to: nexacrmAppRole,
      using: tenantMatch,
    }),
    pgPolicy(`${tableName}_insert_policy`, {
      as: 'permissive',
      for: 'insert',
      to: nexacrmAppRole,
      withCheck: tenantMatch,
    }),
    pgPolicy(`${tableName}_update_policy`, {
      as: 'permissive',
      for: 'update',
      to: nexacrmAppRole,
      using: tenantMatch,
      withCheck: tenantMatch,
    }),
    pgPolicy(`${tableName}_delete_policy`, {
      as: 'permissive',
      for: 'delete',
      to: nexacrmAppRole,
      using: tenantMatch,
    }),
  ];
}
