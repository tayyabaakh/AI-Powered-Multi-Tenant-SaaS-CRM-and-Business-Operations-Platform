import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, it } from 'node:test';
import { startLocalDatabase, type LocalDatabase } from '../../local-db/local-database.js';
import { generateRefreshToken } from '../../modules/auth/refresh-token.js';
import { startTestServer, type TestServer } from '../../test-support/http-server.js';
import { applyOfflineTestEnv } from '../../test-support/offline-env.js';

/**
 * The refresh cookie as it is in production. A separate file, and therefore process, because
 * NODE_ENV is read once at import time. Browsers enforce the `__Host-` rules, so these tests
 * cover what the server sends, and how it treats whatever a sibling subdomain could still add.
 */
const COOKIE = '__Host-nexacrm_refresh';
const ORIGIN = 'https://app.example.com';
const PASSWORD = 'Local-password-1';

let local: LocalDatabase;
let api: TestServer;
let users = 0;

before(async () => {
  local = await startLocalDatabase();
  applyOfflineTestEnv({
    NODE_ENV: 'production',
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: local.url,
    CORS_ORIGIN: ORIGIN,
    JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  });
  api = await startTestServer();
});
after(async () => {
  await api.close();
  await (await import('../client.js')).closePool();
  await local.close();
});

const send = (action: string, cookie?: string) =>
  api.request(`/api/v1/auth/${action}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'x-csrf-protection': '1', ...(cookie ? { cookie } : {}) },
  });
const register = async () => {
  const response = await api.request('/api/v1/auth/register', {
    method: 'POST',
    headers: { origin: ORIGIN },
    body: { name: 'User', email: `prod${(users += 1)}@example.test`, password: PASSWORD },
  });
  assert.equal(response.status, 201, response.text);
  const [header = ''] = response.headers.getSetCookie();
  const [pair = ''] = header.split(';');
  return { header, pair, token: pair.slice(COOKIE.length + 1), user: response.body };
};

it('sets, renews, and clears a cookie that meets every __Host- requirement', async () => {
  const { header, pair } = await register();
  const refreshed = await send('refresh', pair);
  assert.equal(refreshed.status, 200, refreshed.text);
  const [renewed = ''] = refreshed.headers.getSetCookie();
  const logout = await send('logout', renewed.split(';')[0]);
  assert.equal(logout.status, 204);
  const [cleared = ''] = logout.headers.getSetCookie();

  for (const cookie of [header, renewed, cleared]) {
    assert.ok(cookie.startsWith(`${COOKIE}=`), 'name');
    const attributes = cookie.split('; ').slice(1);
    for (const attribute of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict']) {
      assert.ok(attributes.includes(attribute), attribute);
    }
    assert.doesNotMatch(cookie, /domain=/i);
  }
  assert.match(cleared, /^__Host-nexacrm_refresh=;.*Expires=Thu, 01 Jan 1970/);
  assert.equal((await send('refresh', renewed.split(';')[0])).status, 401);
});

it('ignores every cookie that a sibling subdomain is able to plant', async () => {
  const victim = await register();
  const attacker = await register();
  const planted = [
    `nexacrm_refresh=${attacker.token}`,
    `__Secure-nexacrm_refresh=${attacker.token}`,
    `__host-nexacrm_refresh=${attacker.token}`,
    // Names that some servers turn into the real one while tidying them up.
    `\xa0${COOKIE}=${attacker.token}`,
    `"${COOKIE}"=${attacker.token}`,
    `${COOKIE} =${attacker.token}`,
    `=${COOKIE}=${attacker.token}`,
    `x="; ${'y'}=${attacker.token}`,
  ];
  for (const cookie of planted) {
    // Alone, it must not sign the victim in as the attacker.
    assert.equal((await send('refresh', cookie)).status, 401, cookie);
  }
  // Together with the real cookie, it must not get in the way.
  const refreshed = await send('refresh', [...planted, victim.pair].join('; '));
  assert.equal(refreshed.status, 200, refreshed.text);
  assert.equal(refreshed.body.user.id, victim.user.user.id);

  const real = refreshed.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  assert.equal((await send('logout', [real, ...planted].join('; '))).status, 204);
  assert.equal((await send('refresh', real)).status, 401, 'signed out for real');
  const me = { token: refreshed.body.accessToken as string };
  assert.equal((await api.request('/api/v1/users/me', me)).status, 401);
  assert.equal((await send('refresh', attacker.pair)).status, 200, 'planted ones were not used');
});

it('refuses to guess between two cookies with the real name', async () => {
  const { pair } = await register();
  for (const cookie of [
    `${pair}; ${COOKIE}=${generateRefreshToken()}`,
    `${COOKIE}=${generateRefreshToken()}; ${pair}`,
  ]) {
    for (const action of ['refresh', 'logout']) {
      const response = await send(action, cookie);
      assert.equal(response.status, 400, action);
      assert.equal(response.body.error.code, 'AMBIGUOUS_SESSION_COOKIE');
      assert.equal(response.headers.getSetCookie().length, 0);
    }
  }
  assert.equal((await send('refresh', pair)).status, 200);
});
