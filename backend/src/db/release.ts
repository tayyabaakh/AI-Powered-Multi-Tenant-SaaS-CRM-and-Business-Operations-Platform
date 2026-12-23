import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type pg from 'pg';

/** Stop waiting for a lock instead of holding up everyone who queues behind the migration. */
const LOCK_TIMEOUT = '10s';
const MIGRATION_STATEMENT_TIMEOUT = '5min';
const MIN_SERVER_VERSION = 150_000;

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

interface Journal {
  entries: JournalEntry[];
}

const JOURNAL = 'meta/_journal.json';

export interface Migration extends JournalEntry {
  /** SHA-256 of the file, with Unix and with Windows line endings: Git may store either. */
  hashes: string[];
}

export interface HistoryRow {
  hash: string;
  createdAt: number;
}

export interface ExpectedTarget {
  database: string;
  role: string;
}

const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

export function readMigrations(folder: string): Migration[] {
  const journal = JSON.parse(fs.readFileSync(path.join(folder, JOURNAL), 'utf8')) as Journal;
  return journal.entries.map((entry, index) => {
    if (entry.idx !== index || entry.when <= (journal.entries[index - 1]?.when ?? 0)) {
      throw new Error(`The migration journal is out of order at ${entry.tag}`);
    }
    const unix = fs
      .readFileSync(path.join(folder, `${entry.tag}.sql`), 'utf8')
      .replaceAll('\r\n', '\n');
    return { ...entry, hashes: [sha256(unix), sha256(unix.replaceAll('\n', '\r\n'))] };
  });
}

/**
 * Gives the callback a copy of the folder that ends after `count` migrations, because Drizzle
 * always applies everything it finds.
 */
export async function withFirstMigrations(
  folder: string,
  count: number,
  callback: (folder: string) => Promise<void>,
): Promise<void> {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'nexacrm-migrations-'));
  try {
    const journal = JSON.parse(fs.readFileSync(path.join(folder, JOURNAL), 'utf8')) as Journal;
    const entries = journal.entries.slice(0, count);
    fs.mkdirSync(path.join(copy, 'meta'));
    fs.writeFileSync(path.join(copy, JOURNAL), JSON.stringify({ ...journal, entries }));
    for (const { tag } of entries) {
      fs.copyFileSync(path.join(folder, `${tag}.sql`), path.join(copy, `${tag}.sql`));
    }
    await callback(copy);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

/** Every difference between the files and the history of the database. Later files may be missing. */
export function findHistoryProblems(migrations: Migration[], history: HistoryRow[]): string[] {
  return history.flatMap((row, index) => {
    const migration = migrations[index];
    if (!migration) return [`History row ${index + 1} belongs to no migration file`];
    if (row.createdAt !== migration.when) {
      return [`History row ${index + 1} is not ${migration.tag}`];
    }
    return migration.hashes.includes(row.hash)
      ? []
      : [`${migration.tag} is not the file that was applied to this database`];
  });
}

export async function readHistory(client: pg.Client): Promise<HistoryRow[]> {
  const { rows } = await client.query<{ hash: string; created_at: string }>(
    'SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at, id',
  );
  return rows.map((row) => ({ hash: row.hash, createdAt: Number(row.created_at) }));
}

/** Reads who and where we are from the server itself. Throws unless all of it is as expected. */
export async function verifyTarget(
  client: pg.Client,
  expected: ExpectedTarget,
): Promise<{ serverVersion: string }> {
  const { rows } = await client.query<{
    role: string;
    database: string;
    version: string;
    version_num: number;
    is_replica: boolean;
  }>(
    `SELECT current_user::text AS role, current_database()::text AS database,
            current_setting('server_version') AS version,
            current_setting('server_version_num')::int AS version_num,
            pg_is_in_recovery() AS is_replica`,
  );
  const [target] = rows;
  const problems = [
    target?.role !== expected.role && `the role is ${target?.role}, not ${expected.role}`,
    target?.database !== expected.database &&
      `the database is ${target?.database}, not ${expected.database}`,
    (target?.version_num ?? 0) < MIN_SERVER_VERSION &&
      `PostgreSQL is ${target?.version}, but 15 or later is needed`,
    target?.is_replica && 'this is a read-only replica',
  ].filter(Boolean);
  if (!target || problems.length > 0) {
    throw new Error(`Wrong database: ${problems.join('; ')}`);
  }
  return { serverVersion: target.version };
}

async function readVerifiedHistory(
  client: pg.Client,
  migrations: Migration[],
): Promise<HistoryRow[]> {
  const history = await readHistory(client);
  const problems = findHistoryProblems(migrations, history);
  if (problems.length > 0) {
    throw new Error(`The migration history is not as expected: ${problems.join('; ')}`);
  }
  return history;
}

export async function getMigrationStatus(
  client: pg.Client,
  folder: string,
): Promise<{ applied: string[]; pending: string[] }> {
  const migrations = readMigrations(folder);
  const history = await readVerifiedHistory(client, migrations);
  const tags = migrations.map(({ tag }) => tag);
  return { applied: tags.slice(0, history.length), pending: tags.slice(history.length) };
}

/**
 * Applies exactly one migration with Drizzle's own migrator, in one transaction. `tag` must be
 * the next one: nothing is skipped, repeated or guessed.
 */
export async function applyNextMigration(
  client: pg.Client,
  folder: string,
  tag: string,
): Promise<void> {
  const migrations = readMigrations(folder);
  const history = await readVerifiedHistory(client, migrations);
  const next = migrations[history.length];
  if (next?.tag !== tag) {
    const found = next ? `the next migration is ${next.tag}` : 'every migration has been applied';
    throw new Error(`Cannot apply ${tag}: ${found}`);
  }

  await client.query("SELECT set_config('lock_timeout', $1, false)", [LOCK_TIMEOUT]);
  await client.query("SELECT set_config('statement_timeout', $1, false)", [
    MIGRATION_STATEMENT_TIMEOUT,
  ]);
  await withFirstMigrations(folder, history.length + 1, (migrationsFolder) =>
    migrate(drizzle(client), { migrationsFolder }),
  );

  const after = await readVerifiedHistory(client, migrations);
  if (after.length !== history.length + 1) {
    throw new Error(`${tag} ran, but the history has ${after.length} rows`);
  }
}

export interface CheckRow {
  check: string;
  ok: boolean;
  found: string;
}

/**
 * Runs a file of checks in a session that cannot write. Every result row has the columns
 * `check`, `ok` and `found`. Anything else, or no rows at all, counts as a failure.
 */
export async function runReadOnlyChecks(
  client: pg.Client,
  statements: string,
): Promise<CheckRow[]> {
  await client.query('SET default_transaction_read_only = on');
  await client.query("SELECT set_config('statement_timeout', '30s', false)");
  const results = (await client.query(statements)) as unknown as
    pg.QueryResult<CheckRow> | pg.QueryResult<CheckRow>[];
  const rows = [results].flat().flatMap((result) => result.rows ?? []);
  if (rows.length === 0) throw new Error('The file returned no checks');
  return rows.map(({ check, ok, found }) => ({ check, ok: ok === true, found }));
}
