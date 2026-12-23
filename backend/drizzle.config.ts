import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
import {
  assertDatabaseAccessAllowed,
  normalizePoolConnectionString,
  validateDatabaseUrl,
} from './src/db/config';

const directDatabaseUrl = process.env.DIRECT_DATABASE_URL?.trim();

/** `generate` only compares files, so it needs no database and gets no credentials. */
function resolveMigrationUrl(): string | undefined {
  if (process.argv.includes('generate')) {
    return undefined;
  }

  const validation = validateDatabaseUrl(directDatabaseUrl, {
    label: 'DIRECT_DATABASE_URL',
    expectedRole: 'nexacrm_migrator',
    requireDirect: true,
  });
  if (!validation.ok || !directDatabaseUrl) {
    throw new Error(`Invalid Drizzle Kit migration configuration: ${validation.errors.join('; ')}`);
  }
  assertDatabaseAccessAllowed(directDatabaseUrl, 'DIRECT_DATABASE_URL');
  return normalizePoolConnectionString(directDatabaseUrl);
}

const migrationUrl = resolveMigrationUrl();

/**
 * Drizzle Kit configuration.
 * - Migrations MUST use DIRECT_DATABASE_URL (Neon unpooled direct connection)
 *   with the dedicated nexacrm_migrator role, and ALLOW_REMOTE_DATABASE=true in the shell.
 * - Points to compiled `./dist/db/schema/index.js` because drizzle-kit 0.30.x's
 *   CJS loader does not resolve NodeNext `.js` extensions back to `.ts` sources.
 *   Run `npm run db:generate`, which runs `npm run build` first.
 */
export default defineConfig({
  schema: './dist/db/schema/index.js',
  out: './src/db/migrations',
  dialect: 'postgresql',
  ...(migrationUrl ? { dbCredentials: { url: migrationUrl } } : {}),
  strict: true,
  verbose: true,
});
