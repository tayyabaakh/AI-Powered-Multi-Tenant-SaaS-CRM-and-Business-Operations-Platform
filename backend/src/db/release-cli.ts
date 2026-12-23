import 'dotenv/config';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  assertDatabaseAccessAllowed,
  buildPoolSslConfig,
  normalizePoolConnectionString,
  parseSafeDbTarget,
  sanitizeDbError,
  usesSamePassword,
  validateDatabaseUrl,
} from './config.js';
import {
  applyNextMigration,
  getMigrationStatus,
  runReadOnlyChecks,
  verifyTarget,
} from './release.js';

/**
 * Commands for an approved production release. See db-review/phase4-production-runbook.md.
 *
 *   npm run db:release -- status            history against the files; read-only
 *   npm run db:release -- preflight         checks before 0004; read-only
 *   npm run db:release -- apply <name>      applies this one migration, if it is the next
 *   npm run db:release -- validate          checks after 0008; read-only
 *
 * A remote database also needs, in the shell only: ALLOW_REMOTE_DATABASE=true, and
 * EXPECTED_DB_ENDPOINT with the endpoint ID that the Neon Console shows for `production`.
 */
const MIGRATIONS = fileURLToPath(new URL('./migrations', import.meta.url));
const CHECKS: Record<string, string> = {
  preflight: '../../db-review/phase4-preflight.sql',
  validate: '../../db-review/phase4-post-migration-validation.sql',
};

function resolveTarget(): { url: string; database: string } {
  const url = process.env['DIRECT_DATABASE_URL']?.trim() ?? '';
  const { ok, errors, target } = validateDatabaseUrl(url, {
    label: 'DIRECT_DATABASE_URL',
    expectedRole: 'nexacrm_migrator',
    requireDirect: true,
  });
  if (!ok || !target) throw new Error(errors.join('; '));
  assertDatabaseAccessAllowed(url, 'DIRECT_DATABASE_URL');
  if (target.isLocal) return { url, database: target.database };

  // The name of a branch is not part of the address, so a person has to compare it.
  const expected = process.env['EXPECTED_DB_ENDPOINT']?.trim();
  if (!expected) {
    throw new Error('Set EXPECTED_DB_ENDPOINT to the endpoint ID of `production` in Neon');
  }
  if (new URL(url).hostname.split('.')[0] !== expected) {
    throw new Error('DIRECT_DATABASE_URL does not lead to EXPECTED_DB_ENDPOINT');
  }
  const runtimeUrl = process.env['DATABASE_URL'];
  if (runtimeUrl && parseSafeDbTarget(runtimeUrl) && usesSamePassword(runtimeUrl, url)) {
    throw new Error(
      'nexacrm_app and nexacrm_migrator have the same password. Give each its own first',
    );
  }
  return { url, database: 'neondb' };
}

async function run(command: string | undefined, name: string | undefined): Promise<void> {
  if (!command || !['status', 'apply', ...Object.keys(CHECKS)].includes(command)) {
    throw new Error('Usage: npm run db:release -- status | preflight | apply <name> | validate');
  }
  if (command === 'apply' && !name) throw new Error('Name the migration to apply');

  const { url, database } = resolveTarget();
  const ssl = buildPoolSslConfig(url);
  const client = new pg.Client({
    connectionString: normalizePoolConnectionString(url),
    ...(ssl ? { ssl } : {}),
    connectionTimeoutMillis: 15_000,
    application_name: 'nexacrm-release',
  });
  // Without a listener, a dropped connection would end the process with the raw error.
  client.on('error', () => {});
  await client.connect();
  try {
    const { serverVersion } = await verifyTarget(client, { role: 'nexacrm_migrator', database });
    console.log(`Database ${database}, role nexacrm_migrator, PostgreSQL ${serverVersion}`);

    const checks = CHECKS[command];
    if (checks) {
      const rows = await runReadOnlyChecks(
        client,
        fs.readFileSync(new URL(checks, import.meta.url), 'utf8'),
      );
      for (const { check, ok, found } of rows) {
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${check}${ok ? '' : `: ${found}`}`);
      }
      const failed = rows.filter(({ ok }) => !ok).length;
      if (failed > 0) throw new Error(`${failed} of ${rows.length} checks failed. Stop here`);
      console.log(`All ${rows.length} checks passed`);
    }
    if (command === 'apply' && name) await applyNextMigration(client, MIGRATIONS, name);

    const { applied, pending } = await getMigrationStatus(client, MIGRATIONS);
    console.log(
      `Applied: ${applied.join(', ') || 'none'}\nPending: ${pending.join(', ') || 'none'}`,
    );
  } finally {
    await client.end();
  }
}

run(process.argv[2], process.argv[3]).catch((error: unknown) => {
  // Here the operator needs the message of PostgreSQL itself, for example which check failed.
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const { code, message } = sanitizeDbError(cause);
  console.error(`[stopped] ${message}${code ? ` (${code})` : ''}`);
  process.exitCode = 1;
});
