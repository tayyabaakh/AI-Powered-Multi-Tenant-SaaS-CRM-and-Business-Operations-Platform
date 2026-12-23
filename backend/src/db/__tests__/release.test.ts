import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { startLocalDatabase, type LocalDatabase } from '../../local-db/local-database.js';
import { createMigrationHarness, readMigration } from '../../test-support/migration-harness.js';
import {
  applyNextMigration,
  findHistoryProblems,
  getMigrationStatus,
  readHistory,
  readMigrations,
  verifyTarget,
} from '../release.js';

const folder = fileURLToPath(new URL('../migrations', import.meta.url));
const backendDir = fileURLToPath(new URL('../../../', import.meta.url));
const review = (name: string): string =>
  fs.readFileSync(new URL(`../../../db-review/${name}.sql`, import.meta.url), 'utf8');
const PENDING = [
  '0004_refresh_sessions',
  '0005_end_sessions_on_status_change',
  '0006_customer_assignee',
  '0007_deals_pipeline',
  '0008_activities_notes',
];
const TARGET = { role: 'nexacrm_migrator', database: 'postgres' };

const release = async (
  args: string[],
  env: Record<string, string>,
): Promise<{ code: number | null; output: string }> => {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/db/release-cli.ts', ...args], {
    cwd: backendDir,
    windowsHide: true,
    timeout: 60_000,
    env: { ...process.env, ALLOW_REMOTE_DATABASE: '', DATABASE_URL: '', ...env },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const code = await new Promise<number | null>((resolve) => child.on('close', resolve));
  return { code, output };
};

describe('Release from 0003 to 0008, rehearsed on local PostgreSQL', () => {
  let local: LocalDatabase;
  let harness: ReturnType<typeof createMigrationHarness>;
  let client: pg.Client;

  /** The local server hands its one session to one connection at a time. */
  const connected = async <T>(callback: () => Promise<T>): Promise<T> => {
    client = new pg.Client({ connectionString: local.url });
    await client.connect();
    try {
      return await callback();
    } finally {
      await client.query('RESET ALL');
      await client.end();
    }
  };
  const cli = async (...args: string[]) => {
    const result = await release(args, { DIRECT_DATABASE_URL: local.url });
    // The local server has one session for all, which the command leaves unable to write.
    await harness.run('RESET ALL');
    return result;
  };
  const counts = async () =>
    (await harness.run(review('phase4-administrator-counts'), 'postgres'))[1]?.rows;
  let structureBefore: string[];
  let countsBefore: Awaited<ReturnType<typeof counts>>;

  before(async () => {
    local = await startLocalDatabase({ migrations: 4, role: 'nexacrm_migrator' });
    harness = createMigrationHarness(local);
    structureBefore = await harness.structure();
    // One of everything that 0007 and 0008 transform, as the database after 0003 allows it.
    await harness.run(
      `INSERT INTO users (id, name, email, password_hash) VALUES
         ('00000000-0000-4000-8000-000000000001', 'Maya', 'maya@example.test', 'x');
       INSERT INTO organizations (id, name, slug) VALUES
         ('00000000-0000-4000-8000-000000000002', 'Harbor', 'harbor');
       INSERT INTO organization_members (organization_id, user_id, role) VALUES
         ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'owner');
       INSERT INTO customers (id, organization_id, name) VALUES
         ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000002', 'Dock');
       INSERT INTO contacts (organization_id, customer_id, first_name, last_name) VALUES
         ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', 'Ida', 'Berg');
       INSERT INTO deals (id, organization_id, customer_id, title, value, currency, stage) VALUES
         ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000002',
          '00000000-0000-4000-8000-000000000003', 'Won', 100.10, 'EUR', 'closed_won'),
         ('00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000002',
          '00000000-0000-4000-8000-000000000003', 'Early', 20, 'USD', 'discovery');
       INSERT INTO activities (organization_id, customer_id, deal_id, type, subject, completed_at) VALUES
         ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
          '00000000-0000-4000-8000-000000000004', 'demo', 'Shown', now()),
         ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
          NULL, 'call', 'Open', NULL);
       INSERT INTO notes (organization_id, customer_id, content, created_by) VALUES
         ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
          'Gate 4', '00000000-0000-4000-8000-000000000001');`,
      'postgres',
    );
    countsBefore = await counts();
  });
  after(() => local.close());

  it('passes the preflight, but not yet the final validation', async () => {
    const preflight = await cli('preflight');
    assert.equal(preflight.code, 0, preflight.output);
    assert.match(preflight.output, /All \d\d checks passed/);
    assert.match(preflight.output, /Pending: 0004_refresh_sessions, .*0008_activities_notes/);

    const validation = await cli('validate');
    assert.equal(validation.code, 1);
    assert.match(validation.output, /FAIL table refresh_sessions: missing/);
    assert.match(validation.output, /FAIL migration history: 4 rows/);
  });

  it('refuses the wrong role or database, and any migration but the next one', () =>
    connected(async () => {
      await verifyTarget(client, TARGET);
      await assert.rejects(verifyTarget(client, { ...TARGET, role: 'other' }), /the role is/);
      await assert.rejects(verifyTarget(client, { ...TARGET, database: 'neondb' }), /database is/);
      for (const tag of ['0003_runtime_role_least_privilege', PENDING[1]!, 'unknown']) {
        await assert.rejects(applyNextMigration(client, folder, tag), /the next migration is 0004/);
      }
      assert.equal((await readHistory(client)).length, 4);
    }));

  it('changes nothing when a migration fails', async () => {
    // As if someone had already created something that 0004 creates.
    await harness.run('CREATE TYPE public.session_revoke_reason AS ENUM ()');
    await connected(async () => {
      await assert.rejects(applyNextMigration(client, folder, PENDING[0]!));
      assert.equal((await readHistory(client)).length, 4);
    });
    await harness.run('DROP TYPE public.session_revoke_reason');
    assert.deepEqual(await harness.structure(), structureBefore);
  });

  it('applies them one at a time, and each one only once', async () => {
    for (const [index, tag] of PENDING.entries()) {
      await connected(async () => {
        await applyNextMigration(client, folder, tag);
        assert.deepEqual(
          (await getMigrationStatus(client, folder)).pending,
          PENDING.slice(index + 1),
        );
        await assert.rejects(applyNextMigration(client, folder, tag), /Cannot apply/);
      });
    }
  });

  it('then passes the final validation, and no longer the preflight', async () => {
    const validation = await cli('validate');
    assert.equal(validation.code, 0, validation.output);
    assert.match(validation.output, /All \d\d checks passed/);
    assert.match(validation.output, /Pending: none/);
    assert.equal((await cli('preflight')).code, 1);
  });

  it('keeps every row and amount', async () => {
    assert.ok((countsBefore?.length ?? 0) >= 10);
    assert.deepEqual(await counts(), countsBefore);
    assert.deepEqual(
      await harness.query('SELECT stage, probability FROM deals ORDER BY probability'),
      [
        { stage: 'qualified', probability: 25 },
        { stage: 'closed_won', probability: 100 },
      ],
    );
    assert.deepEqual(await harness.query('SELECT type, status FROM activities ORDER BY type'), [
      { type: 'call', status: 'pending' },
      { type: 'meeting', status: 'completed' },
    ]);
  });

  it('notices a lost policy, and grants that nobody approved', async () => {
    const damage: Array<[string, string, RegExp]> = [
      [
        'ALTER TABLE notes NO FORCE ROW LEVEL SECURITY',
        'ALTER TABLE notes FORCE ROW LEVEL SECURITY',
        /FAIL table notes/,
      ],
      [
        'GRANT DELETE ON deal_stage_changes TO nexacrm_app',
        'REVOKE DELETE ON deal_stage_changes FROM nexacrm_app',
        /FAIL table deal_stage_changes/,
      ],
      [
        'GRANT SELECT (password_hash) ON users TO nexacrm_app',
        'REVOKE SELECT (password_hash) ON users FROM nexacrm_app',
        /FAIL table users/,
      ],
    ];
    for (const [statement, repair, message] of damage) {
      await harness.run(statement);
      const { code, output } = await cli('validate');
      await harness.run(repair);
      assert.equal(code, 1);
      assert.match(output, message);
      assert.match(output, /1 of \d\d checks failed/);
    }
  });

  it('can be undone completely, from the last to the first', async () => {
    for (const name of [
      'phase6-revert-0008',
      'phase5-revert-0007',
      'phase4-revert-0006',
      'phase4-revert-0005',
      'phase4-revert-0004',
    ]) {
      await harness.run(review(name));
    }
    const after = await harness.structure();
    assert.deepEqual(new Set(after), new Set(structureBefore));
    assert.deepEqual(await counts(), countsBefore);
  });
});

describe('Migration history', () => {
  const migrations = readMigrations(folder);
  const history = migrations.map(({ hashes, when }) => ({ hash: hashes[0]!, createdAt: when }));

  it('accepts the files with either kind of line ending, and an unfinished history', () => {
    assert.deepEqual(findHistoryProblems(migrations, history), []);
    assert.deepEqual(findHistoryProblems(migrations, history.slice(0, 4)), []);
    const windows = migrations.map(({ hashes, when }) => ({ hash: hashes[1]!, createdAt: when }));
    assert.deepEqual(findHistoryProblems(migrations, windows), []);
    assert.ok(readMigration('0004_refresh_sessions').length > 0);
  });

  it('notices changed, repeated, missing and unknown migrations', () => {
    const problems = (rows: typeof history) => findHistoryProblems(migrations, rows).join();
    const [first, second, ...rest] = history as [
      (typeof history)[0],
      (typeof history)[0],
      ...typeof history,
    ];
    assert.match(problems([{ ...first, hash: 'other' }, second]), /0000_.* is not the file/);
    assert.match(problems([first, first, second]), /History row 2 is not 0001/);
    assert.match(problems([first, ...rest]), /History row 2 is not 0001/);
    assert.match(problems([...history, { hash: 'x', createdAt: 9e12 }]), /belongs to no/);
  });
});

describe('Release command on a remote database', () => {
  // `.invalid` never resolves, so nothing could be reached even if a guard failed.
  const url = (role: string, host = 'ep-real-one', password = 's3cret-value') =>
    `postgresql://${role}:${password}@${host}.region.neon.invalid/neondb?sslmode=verify-full`;
  const migrator = { DIRECT_DATABASE_URL: url('nexacrm_migrator') };
  const allowed = { ...migrator, ALLOW_REMOTE_DATABASE: 'true' };

  const refusals: Array<[string, Record<string, string>, RegExp]> = [
    ['needs the opt-in', migrator, /points to a remote database/],
    ['needs the endpoint', { ...allowed, EXPECTED_DB_ENDPOINT: '' }, /Set EXPECTED_DB_ENDPOINT/],
    [
      'needs the right endpoint',
      { ...allowed, EXPECTED_DB_ENDPOINT: 'ep-other-one' },
      /does not lead to EXPECTED_DB_ENDPOINT/,
    ],
    [
      'needs the migration role',
      { ...allowed, DIRECT_DATABASE_URL: url('nexacrm_app'), EXPECTED_DB_ENDPOINT: 'ep-real-one' },
      /must use the "nexacrm_migrator" role/,
    ],
    [
      'needs separate passwords',
      {
        ...allowed,
        EXPECTED_DB_ENDPOINT: 'ep-real-one',
        DATABASE_URL: url('nexacrm_app', 'ep-real-one-pooler'),
      },
      /have the same password/,
    ],
  ];
  for (const [name, env, message] of refusals) {
    it(name, async () => {
      const { code, output } = await release(['apply', PENDING[0]!], env);
      assert.equal(code, 1, output);
      assert.match(output, message);
      assert.doesNotMatch(output, /s3cret-value|ENOTFOUND|ep-real-one/);
    });
  }
});
