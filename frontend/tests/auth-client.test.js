import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createAuthClient } from '../src/lib/auth-client.ts';

const USER = { id: 'user-1', name: 'Test', email: 'test@example.test', status: 'active' };
const reply = (status, body) => ({ status, body });
const refusal = (status, code) => reply(status, { error: { code, message: code } });

/** Imitates the API: each refresh issues a new access token and invalidates none. */
function createServer() {
  const server = {
    calls: [],
    issued: 0,
    expiresIn: 900,
    hasSession: true,
    user: USER,
    valid: new Set(),
    /** Token to ID of the user it was issued to. */
    owners: new Map(),
    override: {},
    count: (path) => server.calls.filter((call) => call.path === path).length,
  };
  const issue = (prefix) => {
    const token = `${prefix}-${(server.issued += 1)}`;
    server.valid.add(token);
    server.owners.set(token, server.user.id);
    return token;
  };
  const session = () => ({
    user: server.user,
    accessToken: issue('access'),
    expiresIn: server.expiresIn,
  });
  const routes = {
    '/auth/login': () => ((server.hasSession = true), reply(200, session())),
    '/auth/refresh': () =>
      server.hasSession ? reply(200, session()) : refusal(401, 'SESSION_EXPIRED'),
    '/auth/logout': () => ((server.hasSession = false), reply(204)),
    '/organizations/select': ({ body }) =>
      reply(200, { orgAccessToken: issue(`org-${body.organizationId}`), expiresIn: 600 }),
    '/echo': ({ token }) => reply(200, { token }),
  };
  server.fetch = async (url, init) => {
    const path = url.replace('https://api.test', '');
    const token = init.headers.authorization?.replace('Bearer ', '');
    const call = { path, token, init, body: init.body ? JSON.parse(init.body) : undefined };
    server.calls.push(call);
    await new Promise((resolve) => setImmediate(resolve));
    let result = server.override[path]?.(call);
    result ??=
      !path.startsWith('/auth/') && !server.valid.has(token)
        ? refusal(401, 'INVALID_TOKEN')
        : routes[path](call);
    return new Response(result.body ? JSON.stringify(result.body) : null, {
      status: result.status,
    });
  };
  return server;
}

describe('Auth client', () => {
  let server;
  let waits;
  const createClient = (options = {}) =>
    createAuthClient({
      baseUrl: 'https://api.test',
      fetch: server.fetch,
      locks: undefined,
      channel: { postMessage() {}, addEventListener() {} },
      wait: async (delay) => void waits.push(delay),
      ...options,
    });
  beforeEach(() => {
    server = createServer();
    waits = [];
  });

  it('restores a session from the cookie, and reports when there is none', async () => {
    const client = createClient();
    assert.equal(client.getState().status, 'unknown');
    assert.deepEqual(await client.restore(), { status: 'signedIn', user: USER });
    const { init } = server.calls[0];
    assert.equal(init.credentials, 'include');
    assert.equal(init.headers['x-csrf-protection'], '1');
    assert.equal(init.keepalive, true);

    server.hasSession = false;
    const visitor = createClient();
    assert.deepEqual(await visitor.restore(), { status: 'signedOut', user: null, expired: false });
  });

  it('stays undecided when the server cannot be reached, so that it can be retried', async () => {
    const client = createClient();
    server.override['/auth/refresh'] = () => refusal(503, 'UNAVAILABLE');
    await assert.rejects(client.restore(), { status: 503 });
    assert.equal(client.getState().status, 'unknown');
    server.override = {};
    assert.equal((await client.restore()).status, 'signedIn');
  });

  it('sends one refresh for any number of simultaneous requests', async () => {
    const client = createClient();
    const results = await Promise.all([
      client.restore(),
      client.restore(),
      ...Array.from({ length: 5 }, () => client.request('/echo')),
    ]);
    assert.equal(server.count('/auth/refresh'), 1);
    assert.ok(results.slice(2).every((result) => result.token === 'access-1'));
    assert.equal(server.calls.at(-1).init.credentials, 'omit', 'only /auth gets the cookie');
  });

  it('replaces an access token that is about to expire before using it', async () => {
    server.expiresIn = 20;
    const client = createClient();
    await client.restore();
    server.expiresIn = 900;
    assert.deepEqual(await client.request('/echo'), { token: 'access-2' });
  });

  it('refreshes once and retries when the server rejects the access token', async () => {
    const client = createClient();
    await client.login({ email: USER.email, password: 'x' });
    server.valid.clear();
    const results = await Promise.all([client.request('/echo'), client.request('/echo')]);
    assert.deepEqual(results, [{ token: 'access-2' }, { token: 'access-2' }]);
    assert.equal(server.count('/auth/refresh'), 1);
  });

  it('gives up after one retry, and passes other errors through unchanged', async () => {
    const client = createClient();
    await client.restore();
    server.override['/echo'] = () => refusal(401, 'INVALID_TOKEN');
    await assert.rejects(client.request('/echo'), { status: 401 });
    assert.equal(server.count('/echo'), 2);
    server.override['/echo'] = () => refusal(403, 'FORBIDDEN');
    await assert.rejects(client.request('/echo'), { status: 403, code: 'FORBIDDEN' });
    assert.equal(server.count('/echo'), 3);
  });

  it('signs out when the session was revoked, and then sends nothing more', async () => {
    const client = createClient();
    const states = [];
    await client.restore();
    client.subscribe(() => states.push(client.getState()));
    server.valid.clear();
    server.hasSession = false;
    await assert.rejects(client.request('/echo'), { code: 'SESSION_EXPIRED' });
    assert.deepEqual(states, [{ status: 'signedOut', user: null, expired: true }]);
    const sent = server.calls.length;
    await assert.rejects(client.request('/echo'), { code: 'SIGNED_OUT' });
    assert.equal(server.calls.length, sent);
  });

  it('waits and tries again when another tab has just refreshed', async () => {
    const client = createClient();
    let conflicts = 1;
    server.override['/auth/refresh'] = () =>
      conflicts-- > 0 ? refusal(409, 'REFRESH_IN_PROGRESS') : undefined;
    assert.equal((await client.restore()).status, 'signedIn');
    assert.deepEqual(waits, [250]);
  });

  it('runs refreshes of several tabs one after another', async () => {
    let queue = Promise.resolve();
    let active = 0;
    let most = 0;
    const locks = {
      request: (_name, task) =>
        (queue = queue.then(async () => {
          most = Math.max(most, (active += 1));
          await task();
          active -= 1;
        })),
    };
    await Promise.all([1, 2, 3].map(() => createClient({ locks }).restore()));
    assert.equal(server.count('/auth/refresh'), 3);
    assert.equal(most, 1);
  });

  it('forgets tokens at once on logout and ignores a refresh that finishes later', async () => {
    const messages = [];
    const client = createClient({
      channel: { postMessage: (message) => messages.push(message), addEventListener() {} },
    });
    const restoring = client.restore();
    const leaving = client.logout();
    assert.equal(client.getState().status, 'signedOut');
    await Promise.all([restoring, leaving]);
    assert.deepEqual(client.getState(), { status: 'signedOut', user: null, expired: false });
    assert.deepEqual(messages, ['signed-out']);
    await assert.rejects(client.request('/echo'), { code: 'SIGNED_OUT' });
  });

  it('reports a failed logout, but still forgets the tokens', async () => {
    const client = createClient();
    await client.restore();
    server.override['/auth/logout'] = () => refusal(500, 'INTERNAL_SERVER_ERROR');
    await assert.rejects(client.logout(), { status: 500 });
    await assert.rejects(client.request('/echo'), { code: 'SIGNED_OUT' });
  });

  it('signs out when another tab does', async () => {
    let notify;
    const client = createClient({
      channel: { postMessage() {}, addEventListener: (_type, listener) => (notify = listener) },
    });
    await client.restore();
    notify({ data: 'signed-out' });
    assert.equal(client.getState().status, 'signedOut');
  });

  it('switches organizations and renews an organization token with the identity token', async () => {
    const client = createClient();
    await client.restore();
    const inOrganization = () => client.request('/echo', { scope: 'organization' });
    await assert.rejects(inOrganization(), { code: 'ORG_CONTEXT_REQUIRED' });

    await client.selectOrganization('a');
    assert.deepEqual(await inOrganization(), { token: 'org-a-2' });
    await client.selectOrganization('b');
    assert.deepEqual(await inOrganization(), { token: 'org-b-3' });

    server.valid.delete('org-b-3');
    const results = await Promise.all([inOrganization(), inOrganization()]);
    assert.deepEqual(results, [{ token: 'org-b-4' }, { token: 'org-b-4' }]);
    const selections = server.calls.filter((call) => call.path === '/organizations/select');
    assert.ok(selections.every((call) => call.token === 'access-1'));
  });

  it('keeps the last chosen organization when an earlier choice answers later', async () => {
    const client = createClient();
    await client.restore();
    const first = client.selectOrganization('a');
    const second = client.selectOrganization('b');
    await Promise.all([first, second]);
    const { token } = await client.request('/echo', { scope: 'organization' });
    assert.match(token, /^org-b-/);
  });

  describe('when the organization changes', () => {
    /** Holds back the answer to the next selection of an organization. */
    const holdSelection = () => {
      let release;
      let arrive;
      const released = new Promise((resolve) => (release = resolve));
      const arrived = new Promise((resolve) => (arrive = resolve));
      const { fetch } = server;
      server.fetch = async (url, init) => {
        if (!url.endsWith('/organizations/select')) return fetch(url, init);
        server.fetch = fetch;
        const response = await fetch(url, init);
        arrive();
        await released;
        return response;
      };
      return { arrived, release };
    };
    const changed = { status: 409, code: 'ORGANIZATION_CHANGED' };
    const start = async () => {
      const client = createClient({ fetch: (...args) => server.fetch(...args) });
      await client.restore();
      await client.selectOrganization('a');
      return client;
    };
    const inOrganization = { scope: 'organization' };

    it('refuses a request of a page that shows another organization', async () => {
      const client = await start();
      await client.request('/echo', { ...inOrganization, organizationId: 'a' });
      await client.selectOrganization('b');
      await assert.rejects(
        client.request('/echo', { ...inOrganization, organizationId: 'a' }),
        changed,
      );
      assert.equal(server.count('/echo'), 1);
    });

    it('never makes the earlier organization active again by renewing its token', async () => {
      const client = await start();
      server.valid.delete('org-a-2');
      const renewal = holdSelection();
      const waiting = client.request('/echo', { ...inOrganization, method: 'DELETE' });
      await renewal.arrived;
      await client.selectOrganization('b');
      renewal.release();
      await assert.rejects(waiting, changed);
      assert.equal(server.count('/echo'), 1, 'only the attempt before the switch');
      const { token } = await client.request('/echo', { ...inOrganization, organizationId: 'b' });
      assert.match(token, /^org-b-/);
    });

    it('keeps a switch that is still under way while a token is renewed', async () => {
      const client = await start();
      server.valid.delete('org-a-2');
      const switching = holdSelection();
      const selected = client.selectOrganization('b');
      await switching.arrived;
      const { token: old } = await client.request('/echo', inOrganization);
      assert.match(old, /^org-a-/);
      switching.release();
      await selected;
      const { token } = await client.request('/echo', inOrganization);
      assert.match(token, /^org-b-/);
    });
  });

  describe('when the signed-in user changes', () => {
    const OTHER = { ...USER, id: 'user-2' };
    const input = { email: USER.email, password: 'x' };
    const changed = { status: 409, code: 'SESSION_CHANGED' };
    /** Another tab signed in as someone else: the cookie is theirs, and our session has ended. */
    const otherTabSignsIn = () => {
      server.user = OTHER;
      server.valid.clear();
    };
    /** Holds back the answer to the next request to `path`, and says when it arrived. */
    const hold = (path) => {
      const fetch = server.fetch;
      let release;
      const released = new Promise((resolve) => (release = resolve));
      let arrive;
      const arrived = new Promise((resolve) => (arrive = resolve));
      server.fetch = async (url, init) => {
        if (!url.endsWith(path)) return fetch(url, init);
        server.fetch = fetch;
        const response = await fetch(url, init);
        arrive();
        await released;
        return response;
      };
      return { arrived, release };
    };
    const createHeldClient = () => createClient({ fetch: (...args) => server.fetch(...args) });
    /** The user whose token was sent with each request to `path`. */
    const sendersOf = (path) =>
      server.calls
        .filter((call) => call.path === path)
        .map((call) => server.owners.get(call.token));

    it('never repeats a rejected request with the token of the new user', async () => {
      const client = createClient();
      await client.restore();
      await client.selectOrganization('a');
      otherTabSignsIn();
      const change = { method: 'PATCH', body: { name: 'Mine' } };
      const results = await Promise.allSettled([
        client.request('/echo', change),
        client.request('/echo', change),
        client.request('/echo', { ...change, scope: 'organization' }),
        client.selectOrganization('b'),
      ]);
      for (const { reason } of results) {
        assert.deepEqual({ status: reason?.status, code: reason?.code }, changed);
      }
      assert.deepEqual(new Set(sendersOf('/echo')), new Set([USER.id]));
      assert.deepEqual(new Set(sendersOf('/organizations/select')), new Set([USER.id]));

      // The page now shows the new user, whose own requests work.
      assert.equal(client.getState().user.id, OTHER.id);
      await client.request('/echo');
      assert.equal(sendersOf('/echo').at(-1), OTHER.id);
      await assert.rejects(client.request('/echo', { scope: 'organization' }), {
        code: 'ORG_CONTEXT_REQUIRED',
      });
    });

    it('never sends a request that waited for a refresh as the new user', async () => {
      server.expiresIn = 20;
      const client = createClient();
      await client.restore();
      otherTabSignsIn();
      await assert.rejects(client.request('/echo', { method: 'DELETE' }), changed);
      assert.equal(server.count('/echo'), 0);
    });

    it('drops requests that wait for a refresh when this tab signs in as someone else', async () => {
      server.expiresIn = 20;
      const client = createHeldClient();
      await client.restore();
      server.expiresIn = 900;
      const refresh = hold('/auth/refresh');
      const waiting = client.request('/echo', { method: 'DELETE' });
      await refresh.arrived;

      server.user = OTHER;
      await client.login(input);
      refresh.release();
      await assert.rejects(waiting, changed);
      assert.equal(server.count('/echo'), 0);
      // The late answer to the old refresh must not bring the first user back.
      assert.equal(client.getState().user.id, OTHER.id);
      await client.request('/echo');
      assert.deepEqual(sendersOf('/echo'), [OTHER.id]);
    });

    it('drops a request that is rejected only after this tab signed in as someone else', async () => {
      const client = createHeldClient();
      await client.restore();
      server.valid.clear();
      const echo = hold('/echo');
      const waiting = client.request('/echo', { method: 'DELETE' });
      await echo.arrived;
      server.user = OTHER;
      await client.login(input);
      echo.release();
      await assert.rejects(waiting, changed);
      assert.deepEqual(sendersOf('/echo'), [USER.id]);
    });

    it('drops an organization request whose renewal finished after the switch', async () => {
      const client = createHeldClient();
      await client.restore();
      await client.selectOrganization('a');
      server.valid.delete('org-a-2');
      const selection = hold('/organizations/select');
      const waiting = client.request('/echo', { method: 'DELETE', scope: 'organization' });
      await selection.arrived;
      server.user = OTHER;
      await client.login(input);
      selection.release();
      await assert.rejects(waiting, changed);
      assert.equal(server.count('/echo'), 1, 'only the attempt before the switch');
      await assert.rejects(client.request('/echo', { scope: 'organization' }), {
        code: 'ORG_CONTEXT_REQUIRED',
      });
    });

    it('sends nothing for a request that waited while the user signed out', async () => {
      server.expiresIn = 20;
      const client = createHeldClient();
      await client.restore();
      const refresh = hold('/auth/refresh');
      const waiting = client.request('/echo', { method: 'DELETE' });
      await refresh.arrived;
      const leaving = client.logout();
      refresh.release();
      await assert.rejects(waiting, { code: 'SIGNED_OUT' });
      await leaving;
      assert.equal(server.count('/echo'), 0);
    });

    it('keeps two tabs apart while both have requests waiting', async () => {
      const [first, second] = [createClient(), createClient()];
      await Promise.all([first.restore(), second.restore()]);
      server.user = OTHER;
      server.valid.clear();
      await second.login(input);
      const results = await Promise.allSettled([
        first.request('/echo', { method: 'DELETE' }),
        second.request('/echo'),
      ]);
      assert.equal(results[0].reason?.code, 'SESSION_CHANGED');
      assert.equal(results[1].status, 'fulfilled');
      assert.deepEqual(sendersOf('/echo').sort(), [USER.id, OTHER.id]);
    });

    it('still retries when a refresh returns the same user', async () => {
      const client = createClient();
      await client.restore();
      server.valid.clear();
      await client.request('/echo');
      assert.deepEqual(sendersOf('/echo'), [USER.id, USER.id]);
    });
  });

  it('never touches browser storage', async () => {
    const touched = [];
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        get: () => (touched.push(name), undefined),
      });
    }
    const client = createClient();
    await client.login({ email: USER.email, password: 'x' });
    await client.selectOrganization('a');
    await client.logout();
    assert.deepEqual(touched, []);
  });
});
