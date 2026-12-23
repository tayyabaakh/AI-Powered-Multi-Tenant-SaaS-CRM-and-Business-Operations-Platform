import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { envSchema as EnvSchema } from '../../config/env.js';
import { applyOfflineTestEnv, UNREACHABLE_APP_URL } from '../../test-support/offline-env.js';
import { isProductionRuntime, isRemoteDatabaseAllowed, remoteDatabaseRefusal } from '../config.js';

// `.invalid` never resolves, so nothing could be reached even if a guard failed.
const remoteUrl = (role = 'nexacrm_app'): string =>
  `postgresql://${role}:s3cret-value@db.invalid/neondb?sslmode=verify-full`;

const backendDir = fileURLToPath(new URL('../../../', import.meta.url));

describe('Remote database guard', () => {
  let envSchema: typeof EnvSchema;
  before(async () => {
    applyOfflineTestEnv();
    ({ envSchema } = await import('../../config/env.js'));
  });
  afterEach(() => {
    delete process.env['ALLOW_REMOTE_DATABASE'];
  });

  const databaseErrors = (url: string, nodeEnv: string): string[] => {
    const result = envSchema.safeParse({
      NODE_ENV: nodeEnv,
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: 'kJ8vQ2mZ5xR7tN4wL9cB3hF6yD1gS0pA',
    });
    return result.success ? [] : (result.error.flatten().fieldErrors.DATABASE_URL ?? []);
  };

  it('stops the API from using a remote database outside production', () => {
    for (const nodeEnv of ['development', 'test']) {
      const [error] = databaseErrors(remoteUrl(), nodeEnv);
      assert.match(error ?? '', /remote database/);
      assert.doesNotMatch(error ?? '', /s3cret-value|db\.invalid/);
      assert.deepEqual(databaseErrors(UNREACHABLE_APP_URL, nodeEnv), []);
    }
  });

  it('allows it in production, or when the shell opts in for one command', () => {
    assert.deepEqual(databaseErrors(remoteUrl(), 'production'), []);
    process.env['ALLOW_REMOTE_DATABASE'] = 'true';
    assert.deepEqual(databaseErrors(remoteUrl(), 'development'), []);
  });

  it('is not fooled by a local hostname with a host override', () => {
    const disguised = 'postgresql://nexacrm_app:x@localhost/db?sslmode=require&host=db.invalid';
    assert.match(remoteDatabaseRefusal(disguised, 'DATABASE_URL') ?? '', /remote database/);
  });

  it('does not trust NODE_ENV=production stored in .env', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexacrm-env-'));
    try {
      assert.equal(isProductionRuntime('production', directory), true);
      assert.equal(isProductionRuntime('development', directory), false);
      const envFile = path.join(directory, '.env');
      fs.writeFileSync(envFile, `NODE_ENV=production\nDATABASE_URL=${remoteUrl()}\n`);
      assert.equal(isProductionRuntime('production', directory), false);

      // The real server, started from a folder whose .env would otherwise reach the database.
      const env: NodeJS.ProcessEnv = { ...process.env };
      delete env['NODE_ENV'];
      delete env['DATABASE_URL'];
      const server = path.join(backendDir, 'src/server.ts');
      const tsx = import.meta.resolve('tsx');
      const child = spawnSync(process.execPath, ['--import', tsx, server], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true,
        env,
      });
      const output = `${child.stdout}${child.stderr}`;
      assert.notEqual(child.status, 0, output);
      assert.match(output, /points to a remote database/);
      assert.doesNotMatch(output, /s3cret-value|ENOTFOUND/);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('ignores an opt-in stored in .env', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexacrm-env-'));
    try {
      process.env['ALLOW_REMOTE_DATABASE'] = 'true';
      assert.equal(isRemoteDatabaseAllowed(directory), true);
      fs.writeFileSync(path.join(directory, '.env'), 'ALLOW_REMOTE_DATABASE=true\n');
      assert.equal(isRemoteDatabaseAllowed(directory), false);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  const commands: Array<[string, string[], string?]> = [
    ['npm run db:migrate', ['node_modules/drizzle-kit/bin.cjs', 'migrate']],
    ['npm run db:check', ['--import', 'tsx', 'src/db/check.ts']],
    ['npm run db:check in production mode', ['--import', 'tsx', 'src/db/check.ts'], 'production'],
    ['the API server', ['--import', 'tsx', 'src/server.ts']],
  ];
  for (const [name, args, nodeEnv = 'development'] of commands) {
    it(`stops ${name} before it connects`, () => {
      const child = spawnSync(process.execPath, args, {
        cwd: backendDir,
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          ...process.env,
          NODE_ENV: nodeEnv,
          // Complete apart from the database, so that only its address can be the reason.
          CORS_ORIGIN: 'https://app.example.com',
          TRUST_PROXY_HOPS: '1',
          JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('base64url'),
          DATABASE_URL: remoteUrl(),
          DIRECT_DATABASE_URL: remoteUrl('nexacrm_migrator'),
        },
      });
      const output = `${child.stdout}${child.stderr}`;
      assert.notEqual(child.status, 0, output);
      assert.match(output, /points to a remote database/);
      assert.doesNotMatch(output, /s3cret-value|ENOTFOUND/);
    });
  }
});
