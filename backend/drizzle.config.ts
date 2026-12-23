import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
import { normalizePoolConnectionString, validateDatabaseUrl } from './src/db/config';

const directDatabaseUrl = process.env.DIRECT_DATABASE_URL?.trim();

const validation = validateDatabaseUrl(directDatabaseUrl, {
  label: 'DIRECT_DATABASE_URL',
  expectedRole: 'nexacrm_migrator',
  requireDirect: true,
});

if (!validation.ok || !directDatabaseUrl) {
  throw new Error(`Invalid Drizzle Kit migration configuration: ${validation.errors.join('; ')}`);
}

/**
 * Drizzle Kit configuration.
 * - Migrations MUST use DIRECT_DATABASE_URL (Neon unpooled direct connection)
 *   with the dedicated nexacrm_migrator role.
 * - Points to compiled `./dist/db/schema/index.js` because drizzle-kit 0.30.x's
 *   CJS loader does not resolve NodeNext `.js` extensions back to `.ts` sources.
 *   Run `npm run db:generate`, which runs `npm run build` first.
 */
export default defineConfig({
  schema: './dist/db/schema/index.js',
  out: './src/db/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: normalizePoolConnectionString(directDatabaseUrl),
  },
  strict: true,
  verbose: true,
});
