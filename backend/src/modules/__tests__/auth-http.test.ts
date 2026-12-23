import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { SignJWT } from 'jose';
import { startHttpHarness, type HttpHarness } from '../../test-support/http-harness.js';
import { TEST_JWT_CONFIG } from '../../test-support/offline-env.js';
import { verifyJwtToken } from '../auth/jwt.js';
import { hashPassword } from '../auth/password.js';

const PASSWORD = 'Str0ng!Password#2026';
const REGISTER = '/api/v1/auth/register';
const LOGIN = '/api/v1/auth/login';
const ME = '/api/v1/users/me';

let api: HttpHarness;
let passwordHash: string;

before(async () => {
  api = await startHttpHarness();
  passwordHash = await hashPassword(PASSWORD);
});
after(() => api.close());
beforeEach(() => api.users.clear());

function assertNoPasswordHash(text: string): void {
  assert.doesNotMatch(text, /password_?hash|\$argon2/i);
}

describe('POST /auth/register', () => {
  const validBody = { name: 'Alice', email: 'alice@example.test', password: PASSWORD };
  const register = (body: unknown) => api.request(REGISTER, { method: 'POST', body });

  it('creates an active user, returns a usable token, and never returns the hash', async () => {
    const res = await register({ ...validBody, email: '  Alice@Example.TEST ' });

    assert.equal(res.status, 201);
    assert.equal(res.body.user.email, 'alice@example.test');
    assert.equal(res.body.user.status, 'active');
    assertNoPasswordHash(res.text);

    const stored = api.users.get(res.body.user.id);
    assert.match(stored?.passwordHash ?? '', /^\$argon2id\$/);
    const claims = await verifyJwtToken(res.body.accessToken, TEST_JWT_CONFIG);
    assert.equal(claims.userId, res.body.user.id);
    assert.equal((await api.request(ME, { token: res.body.accessToken })).status, 200);
  });

  it('rejects a duplicate email regardless of letter case', async () => {
    assert.equal((await register(validBody)).status, 201);
    const res = await register({ ...validBody, email: 'ALICE@example.test' });

    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'EMAIL_ALREADY_EXISTS');
    assert.equal(api.users.size, 1);
  });

  const invalidBodies: Array<[string, Record<string, unknown>, string]> = [
    ['a missing email', { email: undefined }, 'email'],
    ['an email without a domain', { email: 'alice' }, 'email'],
    ['an email containing spaces', { email: 'al ice@example.test' }, 'email'],
    ['an email over 255 characters', { email: `${'a'.repeat(250)}@example.test` }, 'email'],
    ['a non-string email', { email: { $ne: null } }, 'email'],
    ['a missing password', { password: undefined }, 'password'],
    ['a password under 12 characters', { password: 'Sh0rt!Pass1' }, 'password'],
    ['a password over 128 characters', { password: `Aa1!${'x'.repeat(125)}` }, 'password'],
    ['a password without lowercase', { password: 'STR0NG!PASSWORD' }, 'password'],
    ['a password without uppercase', { password: 'str0ng!password' }, 'password'],
    ['a password without a number', { password: 'Strong!Password' }, 'password'],
    ['a password without a symbol', { password: 'Str0ngPassword1' }, 'password'],
  ];
  for (const [name, override, field] of invalidBodies) {
    it(`rejects ${name}`, async () => {
      const res = await register({ ...validBody, ...override });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
      assert.deepEqual(Object.keys(res.body.error.details.fieldErrors), [field]);
      assert.equal(api.users.size, 0);
    });
  }

  for (const extra of [{ id: crypto.randomUUID() }, { status: 'active' }, { role: 'owner' }]) {
    it(`rejects the client-supplied field "${Object.keys(extra)[0]}"`, async () => {
      assert.equal((await register({ ...validBody, ...extra })).status, 400);
      assert.equal(api.users.size, 0);
    });
  }
});

describe('POST /auth/login', () => {
  const login = (email: string, password: string) =>
    api.request(LOGIN, { method: 'POST', body: { email, password } });

  it('returns a usable token for valid credentials and never returns the hash', async () => {
    const user = api.addUser({ email: 'alice@example.test', passwordHash });
    const res = await login('ALICE@example.test', PASSWORD);

    assert.equal(res.status, 200);
    assertNoPasswordHash(res.text);
    const claims = await verifyJwtToken(res.body.accessToken, TEST_JWT_CONFIG);
    assert.equal(claims.userId, user.id);
    assert.equal(claims.tokenType, 'access');
  });

  it('gives the same response for wrong password, unknown email, and every inactive status', async () => {
    api.addUser({ email: 'active@example.test', passwordHash });
    const attempts = [
      login('active@example.test', 'Wrong!Password#2026'),
      login('unknown@example.test', PASSWORD),
    ];
    for (const status of ['invited', 'suspended', 'deactivated'] as const) {
      api.addUser({ email: `${status}@example.test`, passwordHash, status });
      attempts.push(login(`${status}@example.test`, PASSWORD));
    }

    for (const res of await Promise.all(attempts)) {
      assert.equal(res.status, 401);
      assert.equal(res.body.accessToken, undefined);
      const { requestId: _requestId, ...error } = res.body.error;
      assert.deepEqual(error, {
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }
  });
});

describe('Access token enforcement', () => {
  const protectedRoutes: Array<[string, string]> = [
    ['GET', ME],
    ['PATCH', ME],
    ['GET', '/api/v1/organizations'],
    ['POST', '/api/v1/organizations'],
    ['POST', '/api/v1/organizations/select'],
    ['GET', '/api/v1/organizations/current'],
    ['PATCH', '/api/v1/organizations/current'],
    ['GET', '/api/v1/organizations/current/members'],
  ];
  for (const [method, path] of protectedRoutes) {
    it(`rejects ${method} ${path} without a token`, async () => {
      const res = await api.request(path, { method });
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHORIZED');
    });
  }

  it('accepts only a well-formed Bearer header', async () => {
    const { token } = await api.identityToken(api.addUser().id);
    for (const authorization of [`Basic ${token}`, token, 'Bearer', `Bearer ${token} extra`]) {
      const res = await api.request(ME, { headers: { authorization } });
      assert.equal(res.status, 401, authorization.split(' ')[0]);
      assert.equal(res.body.error.code, 'UNAUTHORIZED');
    }
  });

  interface TokenOptions {
    claims?: Record<string, unknown>;
    secret?: string;
    alg?: string;
    expiresIn?: number;
  }
  async function signCustom(userId: string, options: TokenOptions = {}): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      typ: 'access',
      sub: userId,
      sid: api.addSession(userId),
      jti: crypto.randomUUID(),
      iss: TEST_JWT_CONFIG.issuer,
      aud: TEST_JWT_CONFIG.audience,
      iat: now - 120,
      exp: now + (options.expiresIn ?? 300),
      ...options.claims,
    })
      .setProtectedHeader({ alg: options.alg ?? 'HS256' })
      .sign(new TextEncoder().encode(options.secret ?? TEST_JWT_CONFIG.secret));
  }

  it('accepts the custom-signed baseline token used by the rejection cases below', async () => {
    const token = await signCustom(api.addUser().id);
    assert.equal((await api.request(ME, { token })).status, 200);
  });

  const invalidTokens: Array<[string, TokenOptions]> = [
    ['an expired token', { expiresIn: -60 }],
    ['a token signed with another secret', { secret: 'x'.repeat(48) }],
    ['a token using another HMAC algorithm', { alg: 'HS512' }],
    ['a token from another issuer', { claims: { iss: 'someone-else' } }],
    ['a token for another audience', { claims: { aud: 'someone-else' } }],
    ['a token without an expiry', { claims: { exp: undefined } }],
    ['a token without a token ID', { claims: { jti: undefined } }],
    ['a token without a session', { claims: { sid: undefined } }],
    ['a token of an unknown session', { claims: { sid: crypto.randomUUID() } }],
    ['a token with a non-UUID session', { claims: { sid: "' OR true" } }],
    ['a token with a non-UUID subject', { claims: { sub: 'admin' } }],
    ['a token of an unknown type', { claims: { typ: 'refresh' } }],
    ['an organization token without an organization', { claims: { typ: 'org_access' } }],
  ];
  for (const [name, options] of invalidTokens) {
    it(`rejects ${name}`, async () => {
      const res = await api.request(ME, { token: await signCustom(api.addUser().id, options) });
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'INVALID_TOKEN');
    });
  }

  it('rejects a token that names the session of another user', async () => {
    const sid = api.addSession(api.addUser().id);
    const token = await signCustom(api.addUser().id, { claims: { sid } });
    assert.equal((await api.request(ME, { token })).status, 401);
  });

  it('rejects garbage, unsigned, and payload-tampered tokens', async () => {
    const attacker = api.addUser();
    const victim = api.addUser();
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const [header, payload, signature] = (await signCustom(attacker.id)).split('.');
    const claims = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString());
    const forged = encode({ ...claims, sub: victim.id });

    for (const token of [
      'garbage',
      `${encode({ alg: 'none' })}.${forged}.`,
      `${header}.${forged}.${signature}`,
    ]) {
      const res = await api.request(ME, { token });
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'INVALID_TOKEN');
    }
  });
});

describe('Users who are no longer active', () => {
  it('lose access immediately on every route, with identity and organization tokens', async () => {
    const user = api.addUser();
    const org = api.addOrganization();
    api.addMember(org.id, user.id, 'owner');
    const identity = await api.identityToken(user.id);
    const organization = await api.organizationToken(user.id, org.id);
    const CURRENT = '/api/v1/organizations/current';
    const attempts = [
      { path: ME, token: identity.token },
      { path: '/api/v1/organizations', token: identity.token },
      {
        path: '/api/v1/organizations/select',
        token: identity.token,
        method: 'POST',
        body: { organizationId: org.id },
      },
      { path: CURRENT, token: organization.token },
      { path: `${CURRENT}/members`, token: organization.token },
    ];
    const statuses = () =>
      Promise.all(
        attempts.map(async ({ path, ...options }) => (await api.request(path, options)).status),
      );

    assert.deepEqual(await statuses(), [200, 200, 200, 200, 200]);
    for (const status of ['suspended', 'deactivated', 'invited'] as const) {
      user.status = status;
      assert.deepEqual(await statuses(), [401, 401, 401, 401, 401], status);
    }
    user.status = 'active';
    assert.deepEqual(await statuses(), [200, 200, 200, 200, 200]);
    api.users.delete(user.id);
    assert.deepEqual(await statuses(), [401, 401, 401, 401, 401]);
  });

  it('are not let through when the status check itself fails', async () => {
    const { token } = await api.identityToken(api.addUser().id);
    const lookup = mock.method(api.users, 'get', () => {
      throw new Error('database unavailable');
    });
    try {
      assert.equal((await api.request('/api/v1/organizations', { token })).status, 500);
    } finally {
      lookup.mock.restore();
    }
  });
});

describe('Email change', () => {
  const newEmail = 'new@example.test';
  async function setup() {
    const user = api.addUser({ email: 'old@example.test', passwordHash });
    const { token } = await api.identityToken(user.id);
    return { user, patch: (body: unknown) => api.request(ME, { method: 'PATCH', token, body }) };
  }

  it('requires the current password', async () => {
    const { user, patch } = await setup();
    const res = await patch({ name: 'Changed', email: newEmail });
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.body.error.details.fieldErrors), ['currentPassword']);
    assert.equal(user.email, 'old@example.test');
  });

  it('changes nothing when the current password is wrong', async () => {
    const { user, patch } = await setup();
    const res = await patch({
      name: 'Changed',
      email: newEmail,
      currentPassword: 'Wrong!Password#2026',
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'INVALID_CURRENT_PASSWORD');
    assert.equal(user.email, 'old@example.test');
    assert.equal(user.name, 'Test User');
  });

  it('succeeds with the current password and never stores or returns it', async () => {
    const { user, patch } = await setup();
    const res = await patch({ email: newEmail, currentPassword: PASSWORD });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.email, newEmail);
    assert.equal('currentPassword' in user, false);
    assert.ok(!res.text.includes(PASSWORD));
    assertNoPasswordHash(res.text);
  });

  it('still reports an email that is already taken', async () => {
    const { patch } = await setup();
    api.addUser({ email: newEmail });
    const res = await patch({ email: newEmail, currentPassword: PASSWORD });
    assert.equal(res.status, 409);
  });
});

describe('Own profile', () => {
  it('uses only the token identity and never returns the hash', async () => {
    const alice = api.addUser({ name: 'Alice', passwordHash });
    const bob = api.addUser({ name: 'Bob', passwordHash });
    const { token } = await api.identityToken(alice.id);

    const read = await api.request(`${ME}?userId=${bob.id}`, {
      token,
      headers: { 'x-user-id': bob.id },
    });
    assert.equal(read.body.user.id, alice.id);
    assertNoPasswordHash(read.text);

    const update = await api.request(ME, { method: 'PATCH', token, body: { name: 'Alicia' } });
    assert.equal(update.status, 200);
    assert.equal(update.body.user.name, 'Alicia');
    assert.equal(bob.name, 'Bob');
    assertNoPasswordHash(update.text);
  });

  it('rejects changes to protected fields', async () => {
    const user = api.addUser({ passwordHash });
    const { token } = await api.identityToken(user.id);
    for (const extra of [
      { id: crypto.randomUUID() },
      { status: 'suspended' },
      { passwordHash: 'x' },
    ]) {
      const body = { name: 'Changed', ...extra };
      assert.equal((await api.request(ME, { method: 'PATCH', token, body })).status, 400);
    }
    assert.equal(user.name, 'Test User');
  });
});
