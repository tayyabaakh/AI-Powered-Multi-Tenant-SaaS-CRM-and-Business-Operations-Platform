import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { startHttpHarness, type HttpHarness } from '../../test-support/http-harness.js';

// Separate file (and therefore process) because the settings are read once at import time.
let api: HttpHarness;
before(async () => {
  api = await startHttpHarness({ AUTH_RATE_LIMIT_MAX: '1', TRUST_PROXY_HOPS: '1' });
});
after(() => api.close());

const loginFrom = async (forwardedFor: string): Promise<number> => {
  const response = await api.request('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': forwardedFor },
    body: { email: 'nobody@example.test', password: 'guess' },
  });
  return response.status;
};

it('limits each client behind the proxy separately and ignores addresses the client forged', async () => {
  assert.equal(await loginFrom('203.0.113.1'), 401);
  assert.equal(await loginFrom('203.0.113.2'), 401);
  // The proxy appends the real address last; anything before it came from the client.
  assert.equal(await loginFrom('198.51.100.7, 203.0.113.1'), 429);
});
