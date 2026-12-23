import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { startLocalDatabase, type LocalDatabase } from '../../local-db/local-database.js';
import { signAccessToken, signOrgAccessToken, verifyJwtToken } from '../../modules/auth/jwt.js';
import { generateRefreshToken, hashRefreshToken } from '../../modules/auth/refresh-token.js';
import type * as SessionsRepository from '../../modules/auth/sessions.repository.js';
import {
  startTestServer,
  type ApiResponse,
  type TestServer,
} from '../../test-support/http-server.js';
import { TEST_JWT_CONFIG, applyOfflineTestEnv } from '../../test-support/offline-env.js';
import * as schema from '../schema/index.js';
import { withRefreshTokenTransaction, withUserTransaction } from '../tenant.js';

/**
 * Refresh sessions through the real API, pool, and migrations on local PostgreSQL (PGlite).
 * All its connections share one session, so these tests cover the outcome of simultaneous
 * requests, but not row locking between truly parallel transactions.
 */
const { refreshSessions } = schema;
const PASSWORD = 'Local-password-1';
const ORIGIN = 'http://localhost:5173';
const COOKIE = 'nexacrm_refresh';
const AUTH = '/api/v1/auth';
const BROWSER = { origin: ORIGIN, 'x-csrf-protection': '1' };

describe('Refresh sessions', () => {
  let local: LocalDatabase;
  let pool: pg.Pool;
  let api: TestServer;
  let repository: typeof SessionsRepository;
  let users = 0;
  const logs: string[] = [];
  const writeToStdout = process.stdout.write.bind(process.stdout);

  before(async () => {
    // Pino uses a replaced stdout, so the real log output can be inspected.
    process.stdout.write = ((chunk: unknown, ...rest: never[]) => {
      if (typeof chunk === 'string' && chunk.startsWith('{"level"')) {
        logs.push(chunk);
        return true;
      }
      return writeToStdout(chunk as string, ...rest);
    }) as typeof process.stdout.write;

    local = await startLocalDatabase();
    applyOfflineTestEnv({ DATABASE_URL: local.url, LOG_LEVEL: 'trace' });
    pool = new pg.Pool({ connectionString: local.url, max: 4 });
    api = await startTestServer();
    repository = await import('../../modules/auth/sessions.repository.js');
  });
  after(async () => {
    await api.close();
    await (await import('../client.js')).closePool();
    await pool.end();
    await local.close();
    process.stdout.write = writeToStdout;
  });

  const db = () => drizzle(pool, { schema });
  const asAdmin = async <T extends Record<string, unknown>>(query: string): Promise<T[]> =>
    local.runAs('postgres', async (client) => (await client.query<T>(query)).rows);
  const sessionsOf = (userId: string) =>
    asAdmin<{ family_id: string; rotated: boolean; revoke_reason: string | null }>(
      `SELECT family_id, rotated_at IS NOT NULL AS rotated, revoke_reason
         FROM refresh_sessions WHERE user_id = '${userId}' ORDER BY created_at`,
    );

  const setCookie = (response: ApiResponse): string => {
    const [header, ...others] = response.headers.getSetCookie();
    assert.ok(header, `no cookie in response ${response.status}`);
    assert.equal(others.length, 0);
    return header;
  };
  const tokenFrom = (response: ApiResponse): string => {
    const token = /^nexacrm_refresh=([\w-]{43});/.exec(setCookie(response))?.[1];
    assert.ok(token, 'cookie holds a refresh token');
    return token;
  };
  const send = (action: 'refresh' | 'logout', token?: string, headers = {}) =>
    api.request(`${AUTH}/${action}`, {
      method: 'POST',
      headers: { ...BROWSER, ...(token ? { cookie: `${COOKIE}=${token}` } : {}), ...headers },
    });
  const signIn = async (email: string, headers: Record<string, string> = {}) => {
    const response = await api.request(`${AUTH}/login`, {
      method: 'POST',
      headers,
      body: { email, password: PASSWORD },
    });
    assert.equal(response.status, 200, response.text);
    return { response, token: tokenFrom(response), accessToken: response.body.accessToken };
  };
  const newUser = async () => {
    const email = `user${(users += 1)}@example.test`;
    const response = await api.request(`${AUTH}/register`, {
      method: 'POST',
      body: { name: 'Test User', email, password: PASSWORD },
    });
    assert.equal(response.status, 201, response.text);
    return {
      email,
      id: response.body.user.id as string,
      token: tokenFrom(response),
      accessToken: response.body.accessToken as string,
    };
  };
  const me = async (token: string) => (await api.request('/api/v1/users/me', { token })).status;
  const setStatus = (userId: string, status: string) =>
    asAdmin(`UPDATE users SET status = '${status}' WHERE id = '${userId}'`);
  const newOrganization = async (accessToken: string) => {
    const response = await api.request('/api/v1/organizations', {
      method: 'POST',
      token: accessToken,
      body: { name: 'Organization', slug: `org-${(users += 1)}` },
    });
    assert.equal(response.status, 201, response.text);
    return response.body.orgAccessToken as string;
  };
  const current = async (token: string) =>
    (await api.request('/api/v1/organizations/current', { token })).status;
  const assertEnded = (response: ApiResponse, reason?: string) => {
    assert.equal(response.status, 401, reason);
    assert.equal(response.body.error.code, 'SESSION_EXPIRED', reason);
    assert.match(setCookie(response), /^nexacrm_refresh=;.*Expires=Thu, 01 Jan 1970/, reason);
  };
  /** Moves the exchange of a token out of the short window in which a repeat is tolerated. */
  const passGracePeriod = (userId: string) =>
    asAdmin(
      `UPDATE refresh_sessions SET rotated_at = rotated_at - interval '1 minute' WHERE user_id = '${userId}'`,
    );

  describe('Signing in and refreshing', () => {
    it('sets a restricted cookie and never puts the refresh token in a response body', async () => {
      const user = await newUser();
      const login = await signIn(user.email);
      const refreshed = await send('refresh', login.token);
      assert.equal(refreshed.status, 200, refreshed.text);

      for (const response of [login.response, refreshed]) {
        const cookie = setCookie(response);
        assert.match(cookie, /; Path=\/api\/v1\/auth(;|$)/);
        assert.match(cookie, /; HttpOnly(;|$)/);
        assert.match(cookie, /; SameSite=Strict(;|$)/);
        assert.doesNotMatch(cookie, /; Domain=/i);
        const maxAge = Number(/; Max-Age=(\d+)/.exec(cookie)?.[1]);
        assert.ok(Math.abs(maxAge - 7 * 86_400) < 60, `Max-Age ${maxAge}`);
        assert.equal(response.text.includes(tokenFrom(response)), false, 'token in body');
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(Object.keys(response.body).sort(), ['accessToken', 'expiresIn', 'user']);
      }
      assert.equal(refreshed.body.user.id, user.id);
      assert.doesNotMatch(refreshed.text, /hash|argon2/i);
    });

    it('stores only the hash of each token', async () => {
      const user = await newUser();
      const refreshed = tokenFrom(await send('refresh', user.token));
      const rows = await asAdmin<{ token_hash: string; row: string }>(
        `SELECT token_hash, refresh_sessions::text AS row FROM refresh_sessions WHERE user_id = '${user.id}' ORDER BY created_at`,
      );
      assert.deepEqual(
        rows.map((row) => row.token_hash),
        [user.token, refreshed].map(hashRefreshToken),
      );
      const plaintext = rows.filter(
        ({ row }) => row.includes(user.token) || row.includes(refreshed),
      );
      assert.equal(plaintext.length, 0, 'plaintext token stored');
    });

    it('restores access after the access token expired', async () => {
      const user = await newUser();
      const { sessionId } = await verifyJwtToken(user.accessToken, TEST_JWT_CONFIG);
      const expired = await signAccessToken(
        { userId: user.id, sessionId },
        { ...TEST_JWT_CONFIG, accessTtlSeconds: -5 },
      );
      assert.equal(await me(user.accessToken), 200);
      assert.equal(await me(expired.token), 401);

      const refreshed = await send('refresh', user.token);
      assert.equal(await me(refreshed.body.accessToken), 200);
    });

    it('never accepts a refresh token as an access token, or the other way round', async () => {
      const user = await newUser();
      assert.equal((await api.request('/api/v1/users/me', { token: user.token })).status, 401);
      assertEnded(await send('refresh', user.accessToken));
      assert.equal((await send('refresh', user.token)).status, 200);
    });

    it('revokes the previous session when the same browser signs in again', async () => {
      const user = await newUser();
      const login = await signIn(user.email, { cookie: `${COOKIE}=${user.token}` });
      assertEnded(await send('refresh', user.token));
      assert.equal((await send('refresh', login.token)).status, 200);
    });
  });

  describe('Rotation and reuse', () => {
    it('issues a new token each time and revokes the session when an old one is reused', async () => {
      const user = await newUser();
      const otherDevice = await signIn(user.email);
      const second = tokenFrom(await send('refresh', user.token));
      const third = tokenFrom(await send('refresh', second));
      assert.equal(new Set([user.token, second, third]).size, 3);

      await passGracePeriod(user.id);
      logs.length = 0;
      assertEnded(await send('refresh', user.token), 'reused token');
      assert.match(logs.join(''), /"securityEvent":"refresh_reused"/);
      assertEnded(await send('refresh', third), 'newest token of the same session');

      const rows = await sessionsOf(user.id);
      const [family] = rows;
      const own = rows.filter((row) => row.family_id === family?.family_id);
      assert.deepEqual(
        own.map((row) => row.revoke_reason),
        ['token_reuse', 'token_reuse', 'token_reuse'],
      );
      assert.equal((await send('refresh', otherDevice.token)).status, 200, 'other device');
    });

    it('lets one of several simultaneous refreshes win without ending the session', async () => {
      const user = await newUser();
      const responses = await Promise.all(
        Array.from({ length: 10 }, () => send('refresh', user.token)),
      );
      const winners = responses.filter((response) => response.status === 200);
      const others = responses.filter((response) => response.status !== 200);
      assert.equal(winners.length, 1);
      for (const response of others) {
        assert.equal(response.status, 409);
        assert.equal(response.body.error.code, 'REFRESH_IN_PROGRESS');
        assert.equal(response.headers.getSetCookie().length, 0, 'must not replace the new cookie');
      }
      const [winner] = winners;
      assert.ok(winner);
      assert.equal((await send('refresh', tokenFrom(winner))).status, 200);
      assert.equal((await sessionsOf(user.id)).filter((row) => !row.rotated).length, 1);
    });

    it('leaves no usable token when refresh and logout arrive together', async () => {
      const user = await newUser();
      const [refreshed, logout] = await Promise.all([
        send('refresh', user.token),
        send('logout', user.token),
      ]);
      assert.equal(logout.status, 204);
      if (refreshed.status === 200) {
        assertEnded(await send('refresh', tokenFrom(refreshed)));
      }
      const usable = (await sessionsOf(user.id)).filter((row) => row.revoke_reason !== 'logout');
      assert.deepEqual(usable, []);
    });

    // PGlite cannot run two transactions in parallel, so this checks that the lock is requested,
    // and that the session is read again only after it was granted.
    it('locks the user before deciding about a token', async (t) => {
      const user = await newUser();
      for (const action of ['refresh', 'logout'] as const) {
        const query = t.mock.method(pg.Client.prototype, 'query');
        await send(action, user.token);
        const statements = query.mock.calls.map(({ arguments: [statement] }) => {
          const { text } = statement as unknown as { text?: string };
          return text ?? String(statement);
        });
        query.mock.restore();
        const lock = statements.findIndex((text) =>
          /from "users" where .* for no key update$/.test(text),
        );
        const read = statements.findIndex((text) => /"rotated_at" IS NOT NULL/i.test(text));
        const write = statements.findIndex((text) => /^update "refresh_sessions"/.test(text));
        assert.deepEqual([lock > 0, read > lock, write > read], [true, true, true], action);
      }
    });

    it('keeps the old token usable when storing the new one fails', async () => {
      const user = await newUser();
      const other = await newUser();
      await assert.rejects(
        repository.rotateRefreshSession(
          {
            tokenHash: hashRefreshToken(user.token),
            nextTokenHash: hashRefreshToken(other.token),
            tokenTtlSeconds: 600,
            rotationGraceSeconds: 10,
          },
          db(),
        ),
        /duplicate key|refresh_sessions_token_hash_uq/,
      );
      assert.deepEqual(
        (await sessionsOf(user.id)).map((row) => row.rotated),
        [false],
      );
      assert.equal((await send('refresh', user.token)).status, 200);
    });
  });

  describe('Ended sessions', () => {
    it('refuses an expired token', async () => {
      const user = await newUser();
      await asAdmin(
        `UPDATE refresh_sessions SET created_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE user_id = '${user.id}'`,
      );
      assertEnded(await send('refresh', user.token));
    });

    it('never extends a session beyond its fixed end', async () => {
      const user = await newUser();
      await asAdmin(
        `UPDATE refresh_sessions SET expires_at = now() + interval '1 hour', family_expires_at = now() + interval '1 hour' WHERE user_id = '${user.id}'`,
      );
      const refreshed = await send('refresh', user.token);
      const maxAge = Number(/Max-Age=(\d+)/.exec(setCookie(refreshed))?.[1]);
      assert.ok(maxAge > 3500 && maxAge <= 3600, `Max-Age ${maxAge}`);
      const [row] = await asAdmin<{ ends: number }>(
        `SELECT count(DISTINCT date_trunc('second', family_expires_at))::int AS ends FROM refresh_sessions WHERE user_id = '${user.id}'`,
      );
      assert.equal(row?.ends, 1);
    });

    it('signs out for good, clears the cookie, and can be repeated', async () => {
      const user = await newUser();
      const other = await newUser();
      const current = tokenFrom(await send('refresh', user.token));
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const logout = await send('logout', current);
        assert.equal(logout.status, 204);
        const cookie = setCookie(logout);
        assert.match(cookie, /^nexacrm_refresh=;/);
        assert.match(cookie, /Path=\/api\/v1\/auth/);
        assert.match(cookie, /Expires=Thu, 01 Jan 1970/);
      }
      assert.equal((await send('logout')).status, 204, 'without a cookie');
      assertEnded(await send('refresh', current));
      assertEnded(await send('refresh', user.token), 'earlier token of the same session');
      assert.equal((await send('refresh', other.token)).status, 200, 'another user');
    });

    it('ends every session at the moment a user is suspended, for good', async () => {
      for (const status of ['suspended', 'deactivated', 'invited']) {
        const user = await newUser();
        const bystander = await newUser();
        const otherDevice = await signIn(user.email);
        const current = tokenFrom(await send('refresh', user.token));

        await setStatus(user.id, status);
        // Before anyone tried to use a session.
        const reasons = (await sessionsOf(user.id)).map((row) => row.revoke_reason);
        assert.deepEqual(reasons, ['user_inactive', 'user_inactive', 'user_inactive'], status);
        assert.equal(await me(user.accessToken), 401, status);

        await setStatus(user.id, 'active');
        for (const token of [user.token, current, otherDevice.token]) {
          assertEnded(await send('refresh', token), `${status}, then active`);
        }
        for (const token of [user.accessToken, otherDevice.accessToken]) {
          assert.equal(await me(token), 401, `${status}, then active`);
        }
        const again = await signIn(user.email);
        assert.equal(await me(again.accessToken), 200, 'a new sign-in works');
        assert.equal((await send('refresh', bystander.token)).status, 200, 'another user');
      }
    });

    it('keeps sessions when something other than the status changes', async () => {
      const user = await newUser();
      await asAdmin(`UPDATE users SET name = 'Renamed', status = status WHERE id = '${user.id}'`);
      assert.equal(await me(user.accessToken), 200);
      assert.equal((await send('refresh', user.token)).status, 200);
    });

    it('keeps the reason of sessions that had already ended', async () => {
      const user = await newUser();
      await send('logout', user.token);
      await setStatus(user.id, 'suspended');
      assert.deepEqual(
        (await sessionsOf(user.id)).map((row) => row.revoke_reason),
        ['logout'],
      );
    });

    it('starts no session for an account suspended while signing in', async () => {
      const user = await newUser();
      await setStatus(user.id, 'suspended');
      const created = await repository.createRefreshSession(
        {
          userId: user.id,
          sessionId: crypto.randomUUID(),
          tokenHash: hashRefreshToken(generateRefreshToken()),
          lifetime: { tokenTtlSeconds: 600, sessionMaxSeconds: 600 },
        },
        db(),
      );
      assert.equal(created, null);
      assert.equal((await sessionsOf(user.id)).length, 1);
    });

    // Without the trigger from 0005, refreshing must still refuse and revoke by itself.
    it('refuses to refresh for a user who is not active, even without the trigger', async () => {
      const user = await newUser();
      const trigger = 'TRIGGER users_end_sessions_on_status_change_trg';
      await asAdmin(`ALTER TABLE users DISABLE ${trigger}`);
      try {
        await setStatus(user.id, 'suspended');
        assertEnded(await send('refresh', user.token));
        await setStatus(user.id, 'active');
      } finally {
        await asAdmin(`ALTER TABLE users ENABLE ${trigger}`);
      }
      assertEnded(await send('refresh', user.token), 'then active');
      assert.equal((await sessionsOf(user.id))[0]?.revoke_reason, 'user_inactive');
    });

    it('removes sessions with the user, and expired ones at the next sign-in', async () => {
      const user = await newUser();
      await asAdmin(
        `UPDATE refresh_sessions SET created_at = now() - interval '40 days', expires_at = now() - interval '33 days', family_expires_at = now() - interval '10 days' WHERE user_id = '${user.id}'`,
      );
      await signIn(user.email);
      assert.equal((await sessionsOf(user.id)).length, 1);
      await asAdmin(`DELETE FROM users WHERE id = '${user.id}'`);
      assert.equal((await sessionsOf(user.id)).length, 0);
    });
  });

  describe('Access tokens of ended sessions', () => {
    /** Tokens as a thief would hold them: copied earlier, still correctly signed, not expired. */
    const stolenFrom = async () => {
      const user = await newUser();
      const organization = await newOrganization(user.accessToken);
      const refreshed = await send('refresh', user.token);
      const identity = [user.accessToken, refreshed.body.accessToken as string];
      for (const token of identity) assert.equal(await me(token), 200, 'both work until the end');
      assert.equal(await current(organization), 200);
      return {
        user,
        refreshToken: tokenFrom(refreshed),
        assertRefused: async (reason: string) => {
          for (const token of identity) {
            assert.equal(await me(token), 401, reason);
            const create = await api.request('/api/v1/organizations', {
              method: 'POST',
              token,
              body: { name: 'Stolen', slug: 'stolen' },
            });
            assert.equal(create.status, 401, reason);
            assert.equal(create.body.error.code, 'INVALID_TOKEN', reason);
          }
          assert.equal(await current(organization), 401, reason);
        },
      };
    };

    it('are refused immediately after signing out, but not those of other devices', async () => {
      const stolen = await stolenFrom();
      const otherDevice = await signIn(stolen.user.email);
      assert.equal((await send('logout', stolen.refreshToken)).status, 204);
      await stolen.assertRefused('signed out');
      assert.equal(await me(otherDevice.accessToken), 200);
    });

    it('are refused as soon as reuse of a refresh token is detected', async () => {
      const stolen = await stolenFrom();
      await passGracePeriod(stolen.user.id);
      assertEnded(await send('refresh', stolen.user.token));
      await stolen.assertRefused('token reuse');
    });

    it('are refused once the session expired, even before the token itself does', async () => {
      const stolen = await stolenFrom();
      await asAdmin(
        `UPDATE refresh_sessions SET created_at = now() - interval '8 days', expires_at = now() - interval '1 second' WHERE user_id = '${stolen.user.id}'`,
      );
      await stolen.assertRefused('expired');
    });

    it('are refused when the browser signed in again', async () => {
      const stolen = await stolenFrom();
      await signIn(stolen.user.email, { cookie: `${COOKIE}=${stolen.refreshToken}` });
      await stolen.assertRefused('replaced');
    });

    it('are refused when they name the live session of another user', async () => {
      const victim = await newUser();
      const attacker = await newUser();
      const { sessionId } = await verifyJwtToken(victim.accessToken, TEST_JWT_CONFIG);
      const mixed = await signAccessToken({ userId: attacker.id, sessionId }, TEST_JWT_CONFIG);
      assert.equal(await me(mixed.token), 401);
      assert.equal(await me(victim.accessToken), 200);
    });

    it('still leave organization access to the membership check', async () => {
      const user = await newUser();
      const outsider = await newUser();
      const { organizationId } = await verifyJwtToken(
        await newOrganization(user.accessToken),
        TEST_JWT_CONFIG,
      );
      const { sessionId } = await verifyJwtToken(outsider.accessToken, TEST_JWT_CONFIG);
      assert.ok(organizationId, 'organization token names its organization');
      const forged = await signOrgAccessToken(
        { userId: outsider.id, sessionId, organizationId },
        TEST_JWT_CONFIG,
      );
      assert.equal(await current(forged.token), 403);
    });
  });

  describe('Cookies, origins, and CSRF', () => {
    it('refuses missing, malformed, and unknown cookies', async () => {
      const user = await newUser();
      const valid = `${COOKIE}=${user.token}`;
      const cookies: Record<string, string> = {
        missing: '',
        empty: `${COOKIE}=`,
        short: `${COOKIE}=abc`,
        'SQL-shaped': `${COOKIE}=' OR '1'='1`,
        unknown: `${COOKIE}=${generateRefreshToken()}`,
        'another name': `x${valid}`,
      };
      for (const [name, cookie] of Object.entries(cookies)) {
        assertEnded(await send('refresh', undefined, cookie ? { cookie } : {}), name);
      }
      const amongOthers = await send('refresh', undefined, { cookie: `a=1; ${valid}; b=2` });
      assert.equal(amongOthers.status, 200);
    });

    it('changes nothing, and never reports success, when several session cookies arrive', async () => {
      const user = await newUser();
      const attacker = await newUser();
      const valid = `${COOKIE}=${user.token}`;
      const duplicates: Record<string, string> = {
        'planted first': `${COOKIE}=${attacker.token}; ${valid}`,
        'planted last': `${valid}; ${COOKIE}=${attacker.token}`,
        malformed: `${COOKIE}=x; ${valid}`,
        empty: `${valid}; ${COOKIE}=`,
        repeated: `${valid};${valid}`,
      };
      const body = { email: user.email, password: PASSWORD };
      const registration = { name: 'New', email: 'ambiguous@example.test', password: PASSWORD };
      for (const [name, cookie] of Object.entries(duplicates)) {
        for (const response of [
          await send('refresh', undefined, { cookie }),
          await send('logout', undefined, { cookie }),
          await api.request(`${AUTH}/login`, { method: 'POST', headers: { cookie }, body }),
          await api.request(`${AUTH}/register`, {
            method: 'POST',
            headers: { cookie },
            body: registration,
          }),
        ]) {
          assert.equal(response.status, 400, name);
          assert.equal(response.body.error.code, 'AMBIGUOUS_SESSION_COOKIE', name);
          assert.equal(response.headers.getSetCookie().length, 0, name);
          assert.equal(response.text.includes(user.token), false, 'token in body');
        }
      }
      const created = await asAdmin(`SELECT 1 FROM users WHERE email = '${registration.email}'`);
      assert.equal(created.length, 0, 'no half-finished registration');
      assert.equal((await sessionsOf(user.id)).length, 1);
      assert.equal((await send('refresh', user.token)).status, 200, 'the session is untouched');
      assert.equal((await send('refresh', attacker.token)).status, 200);
    });

    it('refuses refresh and logout from other origins or without the CSRF header', async () => {
      const user = await newUser();
      const cookie = `${COOKIE}=${user.token}`;
      const rejected: Array<[string, Record<string, string>, string]> = [
        ['no origin', { 'x-csrf-protection': '1' }, 'UNTRUSTED_ORIGIN'],
        ['no CSRF header', { origin: ORIGIN }, 'CSRF_HEADER_REQUIRED'],
        ['wrong CSRF header', { origin: ORIGIN, 'x-csrf-protection': '0' }, 'CSRF_HEADER_REQUIRED'],
        ...[
          'https://evil.example',
          'null',
          `${ORIGIN}.evil.example`,
          'http://localhost:51730',
          'https://localhost:5173',
          'http://127.0.0.1:5173',
        ].map((origin): [string, Record<string, string>, string] => [
          origin,
          { origin, 'x-csrf-protection': '1' },
          'UNTRUSTED_ORIGIN',
        ]),
      ];
      for (const action of ['refresh', 'logout']) {
        for (const [name, headers, code] of rejected) {
          const response = await api.request(`${AUTH}/${action}`, {
            method: 'POST',
            headers: { ...headers, cookie },
          });
          assert.equal(response.status, 403, `${action}: ${name}`);
          assert.equal(response.body.error.code, code, `${action}: ${name}`);
          assert.equal(response.headers.getSetCookie().length, 0);
        }
        assert.equal((await api.request(`${AUTH}/${action}`, { headers: { cookie } })).status, 404);
      }
      assert.equal((await send('refresh', user.token)).status, 200, 'the session is untouched');
    });

    it('refuses sign-in and registration from other origins, including form posts', async () => {
      const user = await newUser();
      for (const origin of ['https://evil.example', 'null']) {
        const form = await api.request(`${AUTH}/login`, {
          method: 'POST',
          headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
          rawBody: new URLSearchParams({ email: user.email, password: PASSWORD }).toString(),
        });
        assert.equal(form.status, 403);
        assert.equal(form.headers.getSetCookie().length, 0);
        const register = await api.request(`${AUTH}/register`, {
          method: 'POST',
          headers: { origin },
          body: { name: 'Mallory', email: 'mallory@example.test', password: PASSWORD },
        });
        assert.equal(register.status, 403);
      }
      await signIn(user.email, { origin: ORIGIN });
    });

    it('allows credentialed CORS only for the configured origin', async () => {
      const preflight = (origin: string) =>
        api.request(`${AUTH}/refresh`, {
          method: 'OPTIONS',
          headers: {
            origin,
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'x-csrf-protection',
          },
        });
      const allowed = (await preflight(ORIGIN)).headers;
      assert.equal(allowed.get('access-control-allow-origin'), ORIGIN);
      assert.equal(allowed.get('access-control-allow-credentials'), 'true');
      assert.match(allowed.get('access-control-allow-headers') ?? '', /x-csrf-protection/i);
      const denied = (await preflight('https://evil.example')).headers;
      assert.equal(denied.get('access-control-allow-origin'), null);
    });
  });

  describe('Organizations', () => {
    it('switches organizations with the refreshed identity token, never with an organization token', async () => {
      const user = await newUser();
      const outsider = await newUser();
      const create = (name: string, token: string) =>
        api.request('/api/v1/organizations', { method: 'POST', token, body: { name, slug: name } });
      const select = (organizationId: string, token: string) =>
        api.request('/api/v1/organizations/select', {
          method: 'POST',
          token,
          body: { organizationId },
        });
      const orgA = (await create('switch-a', user.accessToken)).body;
      const orgB = (await create('switch-b', user.accessToken)).body;
      const foreign = (await create('switch-c', outsider.accessToken)).body;

      const { accessToken } = (await send('refresh', user.token)).body;
      const claims = await verifyJwtToken(accessToken, TEST_JWT_CONFIG);
      assert.equal(claims.tokenType, 'access');
      assert.equal(claims.organizationId, undefined);

      for (const org of [orgA, orgB]) {
        const selected = await select(org.organization.id, accessToken);
        assert.equal(selected.status, 200, selected.text);
        const current = await api.request('/api/v1/organizations/current', {
          token: selected.body.orgAccessToken,
        });
        assert.equal(current.body.organization.id, org.organization.id);

        for (const renewal of [
          await select(orgA.organization.id, selected.body.orgAccessToken),
          await select(orgB.organization.id, selected.body.orgAccessToken),
          await create('switch-d', selected.body.orgAccessToken),
        ]) {
          assert.equal(renewal.status, 403);
          assert.equal(renewal.body.error.code, 'IDENTITY_TOKEN_REQUIRED');
        }
      }
      assert.equal((await select(foreign.organization.id, accessToken)).status, 403);
    });
  });

  describe('Database rules for nexacrm_app', () => {
    const PERMISSION_DENIED = /permission denied/i;
    const RLS_VIOLATION = /violates row-level security policy/i;
    const lifetime = "now() + interval '1 day', now() + interval '1 day'";
    const hash = () => hashRefreshToken(generateRefreshToken());

    it('shows only own sessions, or the one whose token was presented', async () => {
      const alice = await newUser();
      const bob = await newUser();
      const visible = (tx: Parameters<Parameters<typeof withUserTransaction>[1]>[0]) =>
        tx.select({ userId: refreshSessions.userId }).from(refreshSessions);

      assert.deepEqual(await withUserTransaction(alice.id, visible, db()), [{ userId: alice.id }]);
      const byToken = (token: string) =>
        withRefreshTokenTransaction(hashRefreshToken(token), visible, db());
      assert.deepEqual(await byToken(bob.token), [{ userId: bob.id }]);
      assert.deepEqual(await byToken(generateRefreshToken()), []);
      assert.deepEqual(await db().transaction(visible), [], 'without any context');
      assert.equal(
        await local.runAs(
          'nexacrm_migrator',
          async (client) => (await client.query('SELECT 1 FROM refresh_sessions')).rows.length,
        ),
        0,
        'FORCE RLS applies to the owner',
      );
      await assert.rejects(withRefreshTokenTransaction("' OR true", visible, db()), /Invalid/);
    });

    it('ignores any identity that was set before a token is looked up', async () => {
      const alice = await newUser();
      const bob = await newUser();
      const setSession = (value: string) =>
        pool.query("SELECT set_config('app.current_user_id', $1, false)", [value]);
      // Local connections share one session, so this reaches the pool of the API as well.
      await setSession(bob.id);
      try {
        const [row, ...others] = await withRefreshTokenTransaction(
          hashRefreshToken(alice.token),
          (tx) => tx.select({ userId: refreshSessions.userId }).from(refreshSessions),
          db(),
        );
        assert.deepEqual([row, others], [{ userId: alice.id }, []]);
        assertEnded(await send('refresh', generateRefreshToken()), 'no match');
        assert.equal((await send('refresh', alice.token)).body.user?.id, alice.id);
      } finally {
        await setSession('');
      }
      assert.equal((await send('refresh', bob.token)).status, 200, 'untouched');
    });

    it('stops when a token lookup finds more than one session', async () => {
      const alice = await newUser();
      const bob = await newUser();
      // What a mistake in a later migration could look like.
      await asAdmin(
        'CREATE POLICY too_wide ON refresh_sessions FOR SELECT TO nexacrm_app USING (true)',
      );
      try {
        for (const action of ['refresh', 'logout'] as const) {
          for (const token of [alice.token, generateRefreshToken()]) {
            const response = await send(action, token);
            assert.equal(response.status, 500, action);
            assert.equal(response.headers.getSetCookie().length, 0, action);
          }
        }
      } finally {
        await asAdmin('DROP POLICY too_wide ON refresh_sessions');
      }
      for (const user of [alice, bob]) {
        assert.equal((await send('refresh', user.token)).body.user?.id, user.id, 'untouched');
      }
    });

    it('cannot call the function that ends sessions, or use its access', async () => {
      const user = await newUser();
      const run = (statement: string) =>
        withUserTransaction(user.id, (tx) => tx.execute(sql.raw(statement)), db());
      await assert.rejects(run('SELECT end_sessions_on_status_change()'), PERMISSION_DENIED);
      const victim = await newUser();
      const [, result] = await withUserTransaction(
        user.id,
        async (tx) => [
          await tx.execute(sql`SELECT set_config('app.end_sessions_user_id', ${victim.id}, true)`),
          await tx.execute(sql`SELECT 1 FROM refresh_sessions WHERE user_id = ${victim.id}`),
        ],
        db(),
      );
      assert.equal(result?.rows.length, 0);
    });

    it('cannot change, create, or delete sessions of another user', async () => {
      const alice = await newUser();
      const bob = await newUser();
      await withUserTransaction(
        alice.id,
        async (tx) => {
          const revoked = await tx
            .update(refreshSessions)
            .set({ revokedAt: sql`now()`, revokeReason: 'logout' })
            .where(eq(refreshSessions.userId, bob.id));
          assert.equal(revoked.rowCount, 0);
          const deleted = await tx
            .delete(refreshSessions)
            .where(eq(refreshSessions.userId, bob.id));
          assert.equal(deleted.rowCount, 0);
        },
        db(),
      );
      await assert.rejects(
        withUserTransaction(
          alice.id,
          (tx) =>
            tx.execute(
              sql`INSERT INTO refresh_sessions (family_id, user_id, token_hash, expires_at, family_expires_at) VALUES (gen_random_uuid(), ${bob.id}, ${hash()}, ${sql.raw(lifetime)})`,
            ),
          db(),
        ),
        RLS_VIOLATION,
      );
      assert.equal((await send('refresh', bob.token)).status, 200);
    });

    it('cannot read hashes, extend a session, reopen a used token, or add a second live one', async () => {
      const user = await newUser();
      await send('refresh', user.token);
      const run = (statement: string) =>
        withUserTransaction(user.id, (tx) => tx.execute(sql.raw(statement)), db());

      for (const statement of [
        'SELECT token_hash FROM refresh_sessions',
        "UPDATE refresh_sessions SET expires_at = now() + interval '1 year'",
        "UPDATE refresh_sessions SET family_expires_at = now() + interval '1 year'",
        `UPDATE refresh_sessions SET token_hash = '${hash()}'`,
        'UPDATE refresh_sessions SET user_id = user_id',
        'TRUNCATE refresh_sessions',
      ]) {
        await assert.rejects(run(statement), PERMISSION_DENIED, statement);
      }
      await assert.rejects(run('UPDATE refresh_sessions SET rotated_at = NULL'), RLS_VIOLATION);
      await assert.rejects(
        run(
          `INSERT INTO refresh_sessions (family_id, user_id, token_hash, expires_at, family_expires_at) SELECT family_id, user_id, '${hash()}', ${lifetime} FROM refresh_sessions LIMIT 1`,
        ),
        /refresh_sessions_family_active_uq/,
      );
      assert.equal((await run('DELETE FROM refresh_sessions')).rowCount, 0, 'live rows stay');

      await run("UPDATE refresh_sessions SET revoked_at = now(), revoke_reason = 'logout'");
      const reopened = await run(
        'UPDATE refresh_sessions SET revoked_at = NULL, revoke_reason = NULL',
      );
      assert.equal(reopened.rowCount, 0, 'revoked rows are final');
    });

    it('accepts only SHA-256 hashes', async () => {
      const user = await newUser();
      await assert.rejects(
        asAdmin(
          `INSERT INTO refresh_sessions (family_id, user_id, token_hash, expires_at, family_expires_at) VALUES (gen_random_uuid(), '${user.id}', '${user.token}', ${lifetime})`,
        ),
        /refresh_sessions_token_hash_chk/,
      );
    });

    it('finds a presented token through an index', async () => {
      const { rows } = await withRefreshTokenTransaction(
        hash(),
        async (tx) => {
          await tx.execute(sql`SELECT set_config('enable_seqscan', 'off', true)`);
          return tx.execute(sql`EXPLAIN SELECT id FROM refresh_sessions`);
        },
        db(),
      );
      const plan = JSON.stringify(rows);
      assert.match(plan, /refresh_sessions_token_hash_uq/);
      assert.doesNotMatch(plan, /Seq Scan/);
    });
  });

  it('never logs tokens, cookies, hashes, or passwords', async () => {
    logs.length = 0;
    const user = await newUser();
    const next = tokenFrom(await send('refresh', user.token));
    await passGracePeriod(user.id);
    await send('refresh', user.token);
    await send('logout', next);
    const output = logs.join('');
    assert.match(output, /auth\/refresh/, 'requests are logged');
    const secrets = {
      'first token': user.token,
      'second token': next,
      'first hash': hashRefreshToken(user.token),
      'second hash': hashRefreshToken(next),
      'access token': user.accessToken,
      password: PASSWORD,
    };
    const leaked = Object.entries(secrets).filter(([, secret]) => output.includes(secret));
    assert.deepEqual(
      leaked.map(([name]) => name),
      [],
    );
    assert.doesNotMatch(output, /argon2/);
  });
});

describe('Migrations 0004 and 0005', () => {
  const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const migration = read('../migrations/0004_refresh_sessions.sql');
  const endSessions = read('../migrations/0005_end_sessions_on_status_change.sql');
  const revert = read('../../../db-review/phase4-revert-0004.sql');
  const revertEndSessions = read('../../../db-review/phase4-revert-0005.sql');
  const preflight = read('../../../db-review/phase4-preflight.sql');
  let local: LocalDatabase;
  before(async () => {
    local = await startLocalDatabase();
  });
  after(() => local.close());

  const run = (statements: string, role: 'nexacrm_migrator' | 'postgres' = 'nexacrm_migrator') =>
    local.runAs(role, async (db) => {
      try {
        return await db.exec(statements);
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    });
  const inTransaction = (statements: string) => `BEGIN;\n${statements}\n;COMMIT;`;
  const objects = async () => {
    const [result] = await run(
      `SELECT (SELECT count(*)::int FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r') AS tables,
              to_regclass('public.refresh_sessions') IS NOT NULL AS has_table,
              to_regtype('public.session_revoke_reason') IS NOT NULL AS has_type,
              to_regprocedure('public.end_sessions_on_status_change()') IS NOT NULL AS has_function,
              (SELECT count(*)::int FROM pg_trigger WHERE tgname LIKE 'users_end_sessions%') AS triggers,
              (SELECT count(*)::int FROM pg_policies WHERE tablename = 'refresh_sessions') AS policies`,
      'postgres',
    );
    return result?.rows[0];
  };
  const none = { has_function: false, triggers: 0 };
  const reverted = { tables: 9, has_table: false, has_type: false, ...none, policies: 0 };
  const with0004 = { tables: 10, has_table: true, has_type: true, ...none, policies: 5 };
  const applied = { ...with0004, has_function: true, triggers: 1, policies: 7 };

  it('can be reverted completely and applied again, only by nexacrm_migrator', async () => {
    assert.deepEqual(await objects(), applied);
    await assert.rejects(run(revert, 'postgres'), /must run as nexacrm_migrator/);
    await assert.rejects(run(revertEndSessions, 'postgres'), /must run as nexacrm_migrator/);
    await assert.rejects(run(revert), /Run phase4-revert-0005\.sql first/);
    assert.deepEqual(await objects(), applied);
    await run(revertEndSessions);
    assert.deepEqual(await objects(), with0004);
    await run(revert);
    assert.deepEqual(await objects(), reverted);

    await run(preflight);
    await assert.rejects(run(inTransaction(migration), 'postgres'), /0004 must run as/);
    assert.deepEqual(await objects(), reverted);
    await run(inTransaction(migration));
    assert.deepEqual(await objects(), with0004);
    await assert.rejects(run(inTransaction(endSessions), 'postgres'), /0005 must run as/);
    assert.deepEqual(await objects(), with0004);
    await run(inTransaction(endSessions));
    assert.deepEqual(await objects(), applied);
  });

  it('undoes itself when the result is not exactly as intended', async () => {
    const lastGrant = 'GRANT UPDATE ("rotated_at", "revoked_at", "revoke_reason")';
    const table = '"public"."refresh_sessions"';
    const faults: Array<[string, string, RegExp]> = [
      [lastGrant, `GRANT SELECT ON ${table} TO "nexacrm_app";${lastGrant}`, /SELECT columns/],
      [
        lastGrant,
        `GRANT TRUNCATE ON ${table} TO "nexacrm_app";${lastGrant}`,
        /table privileges are/,
      ],
      [lastGrant, `GRANT UPDATE ("expires_at", "rotated_at")`, /UPDATE columns/],
      ['FORCE ROW LEVEL SECURITY', 'NO FORCE ROW LEVEL SECURITY', /RLS must be/],
      [lastGrant, `CREATE POLICY "x" ON ${table} USING (true);${lastGrant}`, /unexpected policies/],
    ];
    await run(revertEndSessions);
    await run(revert);
    for (const [from, to, message] of faults) {
      // The first match of FORCE is in a comment, so replace the statement itself.
      const index = migration.lastIndexOf(from);
      const broken = migration.slice(0, index) + to + migration.slice(index + from.length);
      await assert.rejects(run(inTransaction(broken)), message);
      assert.deepEqual(await objects(), reverted);
    }
    await run(inTransaction(migration));

    const revoke = 'REVOKE ALL ON FUNCTION "public"."end_sessions_on_status_change"() FROM PUBLIC';
    const triggerFaults: Array<[string, string, RegExp]> = [
      ['SECURITY DEFINER', 'SECURITY INVOKER', /unexpected definition/],
      [', pg_temp\nAS', '\nAS', /unexpected definition/],
      [`${revoke}, "nexacrm_app"`, 'SELECT 1', /executable by another role/],
      ['AFTER UPDATE ON', 'BEFORE UPDATE ON', /trigger on users/],
      ['AS PERMISSIVE FOR UPDATE TO "nexacrm_migrator"', 'FOR UPDATE TO PUBLIC', /policies/],
    ];
    for (const [from, to, message] of triggerFaults) {
      assert.equal(endSessions.split(from).length, 2, from);
      await assert.rejects(run(inTransaction(endSessions.replace(from, to))), message);
      assert.deepEqual(await objects(), with0004);
    }
    await run(inTransaction(endSessions));
    assert.deepEqual(await objects(), applied);
  });
});
