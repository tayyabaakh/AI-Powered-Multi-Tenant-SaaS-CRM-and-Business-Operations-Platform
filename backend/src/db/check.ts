import 'dotenv/config';
import { env } from '../config/env.js';
import { closePool, getPool } from './client.js';
import {
  assertDatabaseAccessAllowed,
  sanitizeDbError,
  usesSamePassword,
  validateDatabaseUrl,
} from './config.js';

interface RolePrivilegeRow {
  current_user: string;
  current_database: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
  rolcreatedb: boolean;
  rolcreaterole: boolean;
  can_create_in_public: boolean;
  ssl_active: boolean | null;
}

async function runDatabaseCheck(): Promise<void> {
  // Checked here as well because the environment check does not apply when NODE_ENV=production.
  assertDatabaseAccessAllowed(env.DATABASE_URL, 'DATABASE_URL');

  let hasFailure = false;

  console.log('=== NexaCRM Database Configuration & Connectivity Check ===');

  const runtimeValidation = validateDatabaseUrl(env.DATABASE_URL, {
    label: 'DATABASE_URL',
    expectedRole: 'nexacrm_app',
  });
  const directValidation = validateDatabaseUrl(process.env['DIRECT_DATABASE_URL'], {
    label: 'DIRECT_DATABASE_URL',
    expectedRole: 'nexacrm_migrator',
    requireDirect: true,
  });

  console.log(
    `[config] DATABASE_URL: role=${runtimeValidation.target?.username ?? 'unknown'}, database=${runtimeValidation.target?.database ?? 'unknown'}, pooled=${runtimeValidation.target?.isPooled ?? 'unknown'}, sslmode=${runtimeValidation.target?.sslMode ?? 'none'}`,
  );
  for (const warning of runtimeValidation.warnings) {
    console.warn(`[warn] ${warning}`);
  }
  for (const error of runtimeValidation.errors) {
    console.error(`[fail] ${error}`);
    hasFailure = true;
  }

  console.log(
    `[config] DIRECT_DATABASE_URL: role=${directValidation.target?.username ?? 'unknown'}, database=${directValidation.target?.database ?? 'unknown'}, pooled=${directValidation.target?.isPooled ?? 'unknown'}, sslmode=${directValidation.target?.sslMode ?? 'none'}`,
  );
  for (const warning of directValidation.warnings) {
    console.warn(`[warn] ${warning}`);
  }
  for (const error of directValidation.errors) {
    console.error(`[fail] ${error}`);
    hasFailure = true;
  }

  const directUrl = process.env['DIRECT_DATABASE_URL'];
  if (runtimeValidation.target && directValidation.target && directUrl) {
    if (!runtimeValidation.target.isLocal && usesSamePassword(env.DATABASE_URL, directUrl)) {
      console.error('[fail] nexacrm_app and nexacrm_migrator must not have the same password');
      hasFailure = true;
    }
  }

  try {
    const start = performance.now();
    const result = await getPool().query<RolePrivilegeRow>(`
      SELECT
        current_user,
        current_database(),
        r.rolsuper,
        r.rolbypassrls,
        r.rolcreatedb,
        r.rolcreaterole,
        has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_public,
        s.ssl AS ssl_active
      FROM pg_roles r
      LEFT JOIN pg_stat_ssl s ON s.pid = pg_backend_pid()
      WHERE r.rolname = current_user
    `);
    const latencyMs = Math.round(performance.now() - start);
    const row = result.rows[0];

    if (!row) {
      console.error('[fail] Unable to inspect runtime role metadata');
      hasFailure = true;
      return;
    }

    console.log(
      `[connect] Runtime pool connected in ${latencyMs}ms (user=${row.current_user}, database=${row.current_database})`,
    );
    console.log(
      `[security] rolsuper=${row.rolsuper}, rolbypassrls=${row.rolbypassrls}, rolcreatedb=${row.rolcreatedb}, rolcreaterole=${row.rolcreaterole}, canCreateInPublic=${row.can_create_in_public}`,
    );
    console.log(
      `[tls] pg_stat_ssl.ssl=${row.ssl_active ?? 'unknown'} (client enforces rejectUnauthorized=true)`,
    );

    if (row.current_user !== 'nexacrm_app') {
      console.error(`[fail] Expected runtime user "nexacrm_app", got "${row.current_user}"`);
      hasFailure = true;
    }
    if (row.rolsuper) {
      console.error('[fail] Runtime role must NOT have SUPERUSER');
      hasFailure = true;
    }
    if (row.rolbypassrls) {
      console.error('[fail] Runtime role must NOT have BYPASSRLS');
      hasFailure = true;
    }
    if (row.rolcreatedb) {
      console.error('[fail] Runtime role must NOT have CREATEDB');
      hasFailure = true;
    }
    if (row.rolcreaterole) {
      console.error('[fail] Runtime role must NOT have CREATEROLE');
      hasFailure = true;
    }
    if (row.can_create_in_public) {
      console.error('[fail] Runtime role must NOT have CREATE privilege on schema public');
      hasFailure = true;
    }
  } catch (err) {
    console.error('[fail] Runtime database connectivity check failed:', sanitizeDbError(err));
    hasFailure = true;
  } finally {
    await closePool();
  }

  if (hasFailure) {
    process.exitCode = 1;
    console.error('=== Database check completed with errors ===');
  } else {
    console.log('=== Database check passed ===');
  }
}

void runDatabaseCheck().catch((err: unknown) => {
  console.error('[fail]', sanitizeDbError(err).message);
  process.exitCode = 1;
});
