import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Request, Response } from 'express';
import pg from 'pg';
import { z } from 'zod';
import { sanitizeDbError } from '../../db/config.js';
import { toLogSafeError } from '../../db/errors.js';
import { validateRequest } from '../../middleware/validate.js';
import { startHttpHarness, type HttpHarness } from '../../test-support/http-harness.js';

const LOGIN = '/api/v1/auth/login';

function createDatabaseError(): pg.DatabaseError {
  const error = new pg.DatabaseError('bad value "alice@private.test"', 100, 'error');
  return Object.assign(error, {
    code: '23514',
    detail: 'Failing row contains (alice@private.test, $argon2id$hash).',
    table: 'users',
    constraint: 'users_email_not_empty_chk',
  });
}

describe('Error responses', () => {
  let api: HttpHarness;
  const logged: unknown[] = [];

  before(async () => {
    api = await startHttpHarness();
    const { logger } = await import('../../config/logger.js');
    mock.method(logger, 'error', (entry: unknown) => logged.push(entry));
  });
  after(() => api.close());
  beforeEach(() => {
    logged.length = 0;
  });

  const postRaw = (rawBody: string, headers: Record<string, string> = {}) =>
    api.request(LOGIN, {
      method: 'POST',
      rawBody,
      headers: { 'content-type': 'application/json', ...headers },
    });

  it('returns 400 for malformed JSON without echoing it', async () => {
    const res = await postRaw('{"password":"my-secret-value"');
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_JSON');
    assert.ok(res.body.error.requestId);
    assert.doesNotMatch(res.text, /my-secret-value|stack|position/);
    assert.equal(logged.length, 0);
  });

  it('returns 413 for an oversized body', async () => {
    const res = await postRaw(JSON.stringify({ email: 'x'.repeat(1_100_000) }));
    assert.equal(res.status, 413);
    assert.equal(res.body.error.code, 'PAYLOAD_TOO_LARGE');
  });

  it('returns 415 for an unsupported body encoding', async () => {
    const res = await postRaw('{}', { 'content-encoding': 'unknown' });
    assert.equal(res.status, 415);
    assert.equal(res.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
  });

  it('hides unexpected error details from the client and row values from the log', async () => {
    const lookup = mock.method(api.users, 'values', () => {
      throw createDatabaseError();
    });
    let res;
    try {
      res = await api.request(LOGIN, {
        method: 'POST',
        body: { email: 'alice@private.test', password: 'guess' },
      });
    } finally {
      lookup.mock.restore();
    }

    // The harness runs with NODE_ENV=test, so this also covers non-production environments.
    assert.equal(res.status, 500);
    const { requestId, ...error } = res.body.error;
    assert.deepEqual(error, {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
    });

    assert.equal(logged.length, 1);
    const entry = logged[0] as { err: Record<string, unknown>; requestId: string };
    assert.equal(entry.requestId, requestId);
    assert.equal(entry.err['code'], '23514');
    assert.equal(entry.err['constraint'], 'users_email_not_empty_chk');
    assert.doesNotMatch(JSON.stringify(entry), /private\.test|argon2/);
  });
});

describe('toLogSafeError', () => {
  it('keeps locating fields but drops values, including when the error is wrapped', () => {
    const wrapped = new Error('Failed query: insert params: alice@private.test', {
      cause: createDatabaseError(),
    });
    for (const error of [createDatabaseError(), wrapped]) {
      const safe = toLogSafeError(error);
      assert.equal(safe.table, 'users');
      assert.match(safe.stack ?? '', /at /);
      assert.doesNotMatch(JSON.stringify(safe), /private\.test|argon2/);
    }
  });

  it('drops the values that Drizzle puts into its own error, whatever the cause', () => {
    const values = ['maya@secret.example', '$argon2id$secret-hash'];
    for (const cause of [new Error('Query read timeout'), undefined]) {
      const error = new DrizzleQueryError('insert into "users" values ($1, $2)', values, cause);
      const logged = JSON.stringify([toLogSafeError(error), sanitizeDbError(error)]);
      assert.doesNotMatch(logged, /secret/);
      assert.match(logged, /DrizzleQueryError/);
      if (cause) assert.match(logged, /Query read timeout/);
    }
  });

  it('redacts connection strings from other errors', () => {
    const safe = toLogSafeError(new Error('cannot reach postgresql://app:pw@db.example/x'));
    assert.equal(safe.message, 'cannot reach postgresql://[REDACTED]');
    assert.doesNotMatch(safe.stack ?? '', /pw@/);
  });
});

describe('Query validation on Express 5', () => {
  // Express 5 defines `query` as a getter without a setter, as reproduced here.
  const createRequest = (query: Record<string, string>): Request =>
    Object.create({
      get query() {
        return query;
      },
    }) as Request;
  const middleware = validateRequest({ query: z.object({ page: z.coerce.number() }).strict() });

  it('replaces the query with the validated values', () => {
    const req = createRequest({ page: '2' });
    let error: unknown;
    middleware(req, {} as Response, (err?: unknown) => {
      error = err;
    });
    assert.equal(error, undefined);
    assert.deepEqual(req.query, { page: 2 });
  });

  it('works on a real Express request and rejects invalid queries with 400', async () => {
    const { default: express } = await import('express');
    const { errorHandlerMiddleware } = await import('../../middleware/error-handler.js');
    const app = express();
    app.get('/', middleware, (req, res) => void res.json(req.query));
    app.use(errorHandlerMiddleware);
    const server = app.listen(0, '127.0.0.1');
    try {
      await new Promise((resolve) => server.once('listening', resolve));
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const base = `http://127.0.0.1:${address.port}`;

      const valid = await fetch(`${base}/?page=3`);
      assert.equal(valid.status, 200);
      assert.deepEqual(await valid.json(), { page: 3 });
      assert.equal((await fetch(`${base}/?page=abc`)).status, 400);
      assert.equal((await fetch(`${base}/?page=1&extra=1`)).status, 400);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
