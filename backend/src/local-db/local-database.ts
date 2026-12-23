import fs from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

const HOST = '127.0.0.1';
const DATABASE = 'postgres';
const MAX_CONNECTIONS = 50;
const migrationsFolder = fileURLToPath(new URL('../db/migrations', import.meta.url));

type LocalRole = 'postgres' | 'nexacrm_migrator' | 'nexacrm_app';

export interface LocalDatabaseOptions {
  /** Where to keep the data. Omit for an in-memory database that disappears on close. */
  dataDir?: string;
  /** Defaults to any free port. */
  port?: number;
}

export interface LocalDatabase {
  /** Runtime connection string, equivalent to DATABASE_URL. The password is not checked. */
  url: string;
  /**
   * Runs statements directly as another role, then returns to `nexacrm_app`. All connections
   * share one session, so call it only while no other query is running.
   */
  runAs: <T>(role: LocalRole, callback: (db: PGlite) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
}

async function findFreePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, resolve);
  });
  const { port } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Creates the roles that Neon has, with the same relevant attributes. Safe to repeat. */
async function createRoles(db: PGlite): Promise<void> {
  const { rows } = await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'nexacrm_app'");
  if (rows.length > 0) {
    return;
  }
  await db.exec(`
    BEGIN;
    CREATE ROLE nexacrm_migrator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    CREATE ROLE nexacrm_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    GRANT CREATE ON DATABASE ${DATABASE} TO nexacrm_migrator;
    GRANT USAGE, CREATE ON SCHEMA public TO nexacrm_migrator;
    COMMIT;
  `);
}

/**
 * Starts PostgreSQL inside this process (PGlite), applies the real migrations as
 * `nexacrm_migrator`, and serves it on loopback as `nexacrm_app`.
 *
 * It never contacts Neon. It is also not a substitute for Neon: see docs/local-database.md.
 */
export async function startLocalDatabase(
  options: LocalDatabaseOptions = {},
): Promise<LocalDatabase> {
  if (options.dataDir) {
    fs.mkdirSync(options.dataDir, { recursive: true });
  }
  const db = await PGlite.create(options.dataDir ? { dataDir: options.dataDir } : {});

  const runAs: LocalDatabase['runAs'] = async (role, callback) => {
    await db.exec(`SET SESSION AUTHORIZATION ${role}`);
    try {
      return await callback(db);
    } finally {
      await db.exec('SET SESSION AUTHORIZATION nexacrm_app');
    }
  };

  try {
    await createRoles(db);
    await runAs('nexacrm_migrator', () => migrate(drizzle(db), { migrationsFolder }));

    const port = options.port ?? (await findFreePort());
    const server = new PGLiteSocketServer({
      db,
      host: HOST,
      port,
      maxConnections: MAX_CONNECTIONS,
    });
    await server.start();

    return {
      url: `postgresql://nexacrm_app:local@${HOST}:${port}/${DATABASE}?sslmode=disable`,
      runAs,
      close: async () => {
        await server.stop();
        await db.close();
      },
    };
  } catch (error) {
    await db.close();
    throw error;
  }
}
