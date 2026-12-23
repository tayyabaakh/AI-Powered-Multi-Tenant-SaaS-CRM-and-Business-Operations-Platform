import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { startHttpHarness, type HttpHarness } from '../../test-support/http-harness.js';

// Separate file (and therefore process) because the limit is read once at import time.
let api: HttpHarness;
before(async () => {
  api = await startHttpHarness({ AUTH_RATE_LIMIT_MAX: '2', REFRESH_RATE_LIMIT_MAX: '3' });
});
after(() => api.close());

it('blocks further login attempts once the limit is reached', async () => {
  const attempt = () =>
    api.request('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'nobody@example.test', password: 'guess' },
    });
  assert.equal((await attempt()).status, 401);
  assert.equal((await attempt()).status, 401);

  const blocked = await attempt();
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'RATE_LIMIT_EXCEEDED');
});

it('limits password guesses through email changes per user, without limiting other updates', async () => {
  const update = async (userId: string, body: unknown) => {
    const { token } = await api.identityToken(userId);
    return (await api.request('/api/v1/users/me', { method: 'PATCH', token, body })).status;
  };
  const guess = { email: 'new@example.test', currentPassword: 'guess' };
  const victim = api.addUser().id;

  assert.equal(await update(victim, { name: 'One' }), 200);
  assert.equal(await update(victim, guess), 403);
  assert.equal(await update(victim, guess), 403);
  assert.equal(await update(victim, guess), 429);
  assert.equal(await update(victim, { name: 'Two' }), 200);
  assert.equal(await update(api.addUser().id, guess), 403);
});

it('ignores X-Forwarded-For by default, so clients cannot forge a new address', async () => {
  const attempt = (address: string) =>
    api.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': address },
      body: { email: 'nobody@example.test', password: 'guess' },
    });
  await attempt('203.0.113.1');
  await attempt('203.0.113.2');
  assert.equal((await attempt('203.0.113.3')).status, 429);
});

it('limits refreshing separately from signing in', async () => {
  const headers = { origin: 'http://localhost:5173', 'x-csrf-protection': '1' };
  const refresh = async () =>
    (await api.request('/api/v1/auth/refresh', { method: 'POST', headers })).status;
  assert.deepEqual([await refresh(), await refresh(), await refresh()], [401, 401, 401]);
  assert.equal(await refresh(), 429);
});
