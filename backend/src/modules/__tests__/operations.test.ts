import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { after, before, describe, it, mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import type { DatabaseHealthResult } from '../../db/client.js';
import { startHttpHarness, type HttpHarness } from '../../test-support/http-harness.js';
import { UNREACHABLE_APP_URL } from '../../test-support/offline-env.js';

const API_LIMIT = 12;
const backendDir = fileURLToPath(new URL('../../../', import.meta.url));

// Separate file (and therefore process) because the settings are read once at import time.
describe('Operating the API', () => {
  let api: HttpHarness;
  before(async () => {
    api = await startHttpHarness({ API_RATE_LIMIT_MAX: String(API_LIMIT) });
  });
  after(() => api.close());

  it('is alive without a database, but not ready', async () => {
    const alive = await api.request('/health');
    assert.equal(alive.status, 200);
    assert.deepEqual(alive.body, { status: 'ok', service: 'nexacrm-backend' });

    // Nothing listens at the address of the tests' database.
    const ready = await api.request('/health/ready');
    assert.equal(ready.status, 503);
    assert.deepEqual(ready.body, { status: 'unavailable' });
    assert.equal(ready.headers.get('cache-control'), 'no-store');
  });

  it('takes over only harmless request IDs', async () => {
    const send = async (id: string) =>
      (await api.request('/health', { headers: { 'x-request-id': id } })).headers.get(
        'x-request-id',
      );
    assert.equal(await send('render-7f3a.1:2'), 'render-7f3a.1:2');
    for (const id of ['has space', '{"level":60}', '<script>', 'é', 'x'.repeat(129)]) {
      assert.match((await send(id)) ?? '', /^[0-9a-f-]{36}$/);
    }
  });

  it('logs why a request was refused, but nobody who asked', async () => {
    const { requestLoggerMiddleware } = await import('../../middleware/request-logger.js');
    const { logger } = requestLoggerMiddleware;
    const lines: string[] = [];
    const stream = (logger as unknown as Record<symbol, { write: (line: string) => void }>)[
      pino.symbols.streamSym
    ]!;
    const write = mock.method(stream, 'write', (line: string) => lines.push(line));
    logger.level = 'info';
    try {
      await api.request('/api/v1/auth/login?email=maya@example.test', {
        method: 'POST',
        body: { email: 'maya@example.test', password: 'Guess-1234567' },
      });
      await api.request('/api/v1/customers', {
        token: 'not-a-token',
        // A page of the app can have a search in its address, and hosts add where people are.
        headers: {
          referer: 'https://app.example.com/o/acme/customers?search=maya',
          'x-vercel-ip-city': 'Lahore',
          'user-agent': 'some-browser',
        },
      });
    } finally {
      logger.level = 'silent';
      write.mock.restore();
    }
    assert.match(lines[0] ?? '', /"errorCode":"INVALID_CREDENTIALS"/);
    assert.match(lines[1] ?? '', /"errorCode":"INVALID_TOKEN"/);
    assert.match(lines[1] ?? '', /some-browser/);
    assert.doesNotMatch(lines.join(), /maya|Guess|not-a-token|Lahore/);
  });

  it('refuses a NUL character in names instead of failing on it', async () => {
    const response = await api.request('/api/v1/auth/register', {
      method: 'POST',
      body: { name: 'Ma\0ya', email: 'nul@example.test', password: 'Long-Enough-123!' },
    });
    assert.equal(response.status, 400);
    assert.deepEqual(Object.keys(response.body.error.details.fieldErrors), ['name']);
  });

  it('never lets answers be stored, and limits requests per address, except health checks', async () => {
    let blocked = await api.request('/api/v1/customers');
    assert.equal(blocked.headers.get('cache-control'), 'no-store');
    for (let sent = 0; sent < API_LIMIT && blocked.status !== 429; sent += 1) {
      blocked = await api.request('/api/v1/customers');
    }
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'API_RATE_LIMIT_EXCEEDED');
    assert.ok(blocked.body.error.requestId);
    assert.equal((await api.request('/api/v1/auth/refresh', { method: 'POST' })).status, 429);
    assert.equal((await api.request('/health')).status, 200);
  });
});

it('asks the database only once for many readiness checks at the same time', async () => {
  const query = mock.fn(async (): Promise<DatabaseHealthResult> => ({
    status: 'up',
    latencyMs: 1,
  }));
  mock.module('../../db/client.js', { namedExports: { checkDatabaseHealth: query } });
  const { healthRouter } = (await import(
    `../health/health.routes.js?${'fresh'}`
  )) as typeof import('../health/health.routes.js');
  const { default: express } = await import('express');
  const server = express().use('/health', healthRouter).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address() as { port: number };
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => fetch(`http://127.0.0.1:${port}/health/ready`)),
    );
    assert.deepEqual(await answers[0]!.json(), { status: 'ready' });
    assert.ok(answers.every(({ status }) => status === 200));
    assert.equal(query.mock.callCount(), 1);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

describe('The process', () => {
  const runNode = async (args: string[], env: Record<string, string> = {}) => {
    const child = spawn(process.execPath, ['--import', 'tsx', ...args], {
      cwd: backendDir,
      windowsHide: true,
      timeout: 60_000,
      env: { ...process.env, LOG_LEVEL: 'info', NODE_ENV: 'test', ...env },
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    const code = await new Promise((resolve) => child.on('close', resolve));
    return { code, output };
  };

  it('ends after an error that nothing caught, without printing its values', async () => {
    const script = (statement: string) => `
      const { DrizzleQueryError } = await import('drizzle-orm');
      const { default: pino } = await import('pino');
      const { endOnUncaughtErrors } = await import('./src/config/process-errors.ts');
      endOnUncaughtErrors(pino());
      const error = new DrizzleQueryError('select $1', ['maya@secret.example'], new Error('lost'));
      ${statement}
      setTimeout(() => console.log('still running'), 5000);`;
    const results = await Promise.all(
      ['void Promise.reject(error);', 'setImmediate(() => { throw error; });'].map((statement) =>
        runNode(['--input-type=module', '-e', script(statement)]),
      ),
    );
    for (const { code, output } of results) {
      assert.equal(code, 1, output);
      assert.match(output, /Uncaught error; the process ends/);
      assert.match(output, /A database query failed: lost/);
      assert.doesNotMatch(output, /maya|still running/);
    }
  });

  it('refuses to serve in production while it holds the migration credentials', async () => {
    const { code, output } = await runNode(['src/server.ts'], {
      NODE_ENV: 'production',
      DATABASE_URL: UNREACHABLE_APP_URL,
      DIRECT_DATABASE_URL: UNREACHABLE_APP_URL.replace('nexacrm_app', 'nexacrm_migrator'),
      CORS_ORIGIN: 'https://app.example.com',
      TRUST_PROXY_HOPS: '1',
      JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('base64url'),
    });
    assert.equal(code, 1, output);
    assert.match(output, /DIRECT_DATABASE_URL must not be set/);
  });
});
