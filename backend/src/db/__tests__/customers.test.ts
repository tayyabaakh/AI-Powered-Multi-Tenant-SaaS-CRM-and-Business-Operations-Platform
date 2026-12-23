import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { startLocalDatabase, type LocalDatabase } from '../../local-db/local-database.js';
import type { OrganizationRole } from '../../modules/rbac/permissions.js';
import {
  startTestServer,
  type ApiResponse,
  type TestServer,
} from '../../test-support/http-server.js';
import { applyOfflineTestEnv } from '../../test-support/offline-env.js';
import { activities, contacts, customers, deals, notes } from '../schema/index.js';
import { withTenantTransaction } from '../tenant.js';

/**
 * Customers and contacts through the real API, pool, RLS and migrations on local PostgreSQL
 * (PGlite). Its connections share one session, so row locks and races are not covered.
 */
const CUSTOMERS = '/api/v1/customers';
const CONTACTS = '/api/v1/contacts';
const PASSWORD = 'Local-password-1';
const ROLES = ['owner', 'admin', 'manager', 'member', 'viewer'] as const;

interface Person {
  id: string;
  identityToken: string;
  token: string;
}

describe('Customers and contacts', () => {
  let local: LocalDatabase;
  let api: TestServer;
  const logs: string[] = [];
  const writeToStdout = process.stdout.write.bind(process.stdout);
  let orgId: string;
  let otherOrgId: string;
  const people = {} as Record<OrganizationRole | 'secondMember' | 'outsider', Person>;

  const send = (
    method: string,
    path: string,
    body?: unknown,
    who: keyof typeof people = 'owner',
  ): Promise<ApiResponse> =>
    api.request(path, { method, token: people[who].token, ...(body ? { body } : {}) });
  const list = async (query: string, who?: keyof typeof people): Promise<ApiResponse> => {
    const response = await send('GET', `${CUSTOMERS}${query}`, undefined, who);
    assert.equal(response.status, 200, response.text);
    return response;
  };
  const names = async (query: string, who?: keyof typeof people): Promise<string[]> =>
    (await list(query, who)).body.customers.map(({ name }: { name: string }) => name);
  const create = async (body: object, who?: keyof typeof people) => {
    const response = await send('POST', CUSTOMERS, body, who);
    assert.equal(response.status, 201, response.text);
    return response.body.customer;
  };
  const addContact = async (customerId: string, body: object = {}) => {
    const response = await send('POST', `${CUSTOMERS}/${customerId}/contacts`, {
      firstName: 'Ida',
      lastName: 'Berg',
      ...body,
    });
    assert.equal(response.status, 201, response.text);
    return response.body.contact;
  };
  const addDeal = (customerId: string) =>
    withTenantTransaction(orgId, (tx) =>
      tx.insert(deals).values({ organizationId: orgId, customerId, title: 'Deal' }),
    );
  const assertError = (response: ApiResponse, status: number, code: string, label = ''): void => {
    assert.deepEqual([response.status, response.body?.error?.code], [status, code], label);
  };

  before(async () => {
    process.stdout.write = ((chunk: unknown, ...rest: never[]) => {
      if (typeof chunk === 'string' && chunk.startsWith('{"level"')) {
        logs.push(chunk);
        return true;
      }
      return writeToStdout(chunk as string, ...rest);
    }) as typeof process.stdout.write;
    local = await startLocalDatabase();
    applyOfflineTestEnv({ DATABASE_URL: local.url, LOG_LEVEL: 'info' });
    api = await startTestServer();

    for (const name of [...ROLES, 'secondMember', 'outsider'] as const) {
      const response = await api.request('/api/v1/auth/register', {
        method: 'POST',
        body: { name, email: `${name}@example.test`, password: PASSWORD },
      });
      assert.equal(response.status, 201, response.text);
      const { user, accessToken } = response.body;
      people[name] = { id: user.id, identityToken: accessToken, token: '' };
    }
    const createOrganization = async (who: 'owner' | 'outsider', slug: string) => {
      const response = await api.request('/api/v1/organizations', {
        method: 'POST',
        token: people[who].identityToken,
        body: { name: slug, slug },
      });
      assert.equal(response.status, 201, response.text);
      people[who].token = response.body.orgAccessToken;
      return response.body.organization.id as string;
    };
    orgId = await createOrganization('owner', 'first');
    otherOrgId = await createOrganization('outsider', 'second');
    for (const name of ['admin', 'manager', 'member', 'viewer', 'secondMember'] as const) {
      const role = name === 'secondMember' ? 'member' : name;
      await local.runAs('postgres', (db) =>
        db.query(
          'INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, $3)',
          [orgId, people[name].id, role],
        ),
      );
      const response = await api.request('/api/v1/organizations/select', {
        method: 'POST',
        token: people[name].identityToken,
        body: { organizationId: orgId },
      });
      assert.equal(response.status, 200, response.text);
      people[name].token = response.body.orgAccessToken;
    }
  });

  after(async () => {
    process.stdout.write = writeToStdout;
    await api.close();
    await (await import('../client.js')).closePool();
    await local.close();
  });

  beforeEach(() =>
    local.runAs('postgres', (db) => db.exec('TRUNCATE customers, contacts, deals, notes CASCADE')),
  );

  describe('CRUD', () => {
    it('creates, reads, changes and deletes a customer', async () => {
      const created = await create({
        name: '  Meridian Freight ',
        email: 'hello@meridian.example',
        phone: '+1 555 0100',
        company: 'Meridian Ltd',
        status: 'active',
        assignedTo: people.member.id,
      });
      assert.deepEqual(
        [created.name, created.status, created.organizationId, created.assignedTo],
        ['Meridian Freight', 'active', orgId, people.member.id],
      );
      const path = `${CUSTOMERS}/${created.id}`;
      assert.deepEqual((await send('GET', path)).body.customer, created);

      const changed = await send('PATCH', path, { phone: null, email: ' ', assignedTo: null });
      assert.equal(changed.status, 200, changed.text);
      const { phone, email, assignedTo, name, company, updatedAt } = changed.body.customer;
      assert.deepEqual([phone, email, assignedTo], [null, null, null]);
      assert.deepEqual([name, company], ['Meridian Freight', 'Meridian Ltd'], 'left alone');
      assert.ok(Date.parse(updatedAt) > Date.parse(created.updatedAt));

      const deleted = await send('DELETE', path);
      assert.deepEqual([deleted.status, deleted.text], [204, '']);
      for (const method of ['GET', 'DELETE']) {
        assertError(await send(method, path), 404, 'CUSTOMER_NOT_FOUND', method);
      }
      assertError(await send('PATCH', path, { name: 'X' }), 404, 'CUSTOMER_NOT_FOUND');
    });

    it('starts customers as unassigned leads', async () => {
      const customer = await create({ name: 'New' });
      assert.deepEqual(
        [customer.status, customer.assignedTo, customer.email, customer.company],
        ['lead', null, null, null],
      );
    });

    it('creates, lists, changes and deletes contacts of one customer', async () => {
      const customer = await create({ name: 'With contacts' });
      const other = await create({ name: 'Other' });
      const contact = await addContact(customer.id, { jobTitle: 'Buyer' });
      await addContact(customer.id, { firstName: 'Bo', lastName: 'adams' });
      await addContact(other.id, { lastName: 'Elsewhere' });
      assert.deepEqual([contact.customerId, contact.organizationId], [customer.id, orgId]);

      const path = `${CUSTOMERS}/${customer.id}/contacts`;
      const listed = await send('GET', path);
      assert.deepEqual(
        listed.body.contacts.map(({ lastName }: { lastName: string }) => lastName),
        ['adams', 'Berg'],
      );
      assert.equal(listed.body.pagination.total, 2);
      const second = await send('GET', `${path}?page=2&pageSize=1`);
      assert.deepEqual(second.body.contacts, [contact]);

      const changed = await send('PATCH', `${CONTACTS}/${contact.id}`, { jobTitle: '' });
      assert.equal(changed.status, 200, changed.text);
      assert.deepEqual(
        [changed.body.contact.jobTitle, changed.body.contact.firstName],
        [null, 'Ida'],
      );
      assert.equal((await send('DELETE', `${CONTACTS}/${contact.id}`)).status, 204);
      for (const [method, body] of [['DELETE'], ['PATCH', { phone: '1' }]] as const) {
        const response = await send(method, `${CONTACTS}/${contact.id}`, body);
        assertError(response, 404, 'CONTACT_NOT_FOUND', method);
      }
      assert.equal((await send('GET', path)).body.pagination.total, 1);
      const missing = `${CUSTOMERS}/${crypto.randomUUID()}/contacts`;
      assertError(await send('GET', missing), 404, 'CUSTOMER_NOT_FOUND');
      const added = await send('POST', missing, { firstName: 'A', lastName: 'B' });
      assertError(added, 404, 'CUSTOMER_NOT_FOUND');
    });
  });

  describe('Validation', () => {
    it('refuses invalid customers and contacts, and says which field is wrong', async () => {
      const customer = await create({ name: 'Valid' });
      const contact = await addContact(customer.id);
      const invalid: Array<[string, string, object, string | null]> = [
        ['POST', CUSTOMERS, {}, 'name'],
        ['POST', CUSTOMERS, { name: '   ' }, 'name'],
        ['POST', CUSTOMERS, { name: 'x'.repeat(181) }, 'name'],
        ['POST', CUSTOMERS, { name: 'a\0b' }, 'name'],
        ['POST', CUSTOMERS, { name: 'A', email: 'not-an-email' }, 'email'],
        ['POST', CUSTOMERS, { name: 'A', phone: '1'.repeat(41) }, 'phone'],
        ['POST', CUSTOMERS, { name: 'A', status: 'vip' }, 'status'],
        ['POST', CUSTOMERS, { name: 'A', assignedTo: 'me' }, 'assignedTo'],
        ['POST', CUSTOMERS, { name: 'A', organizationId: otherOrgId }, null],
        ['POST', CUSTOMERS, { name: 'A', id: crypto.randomUUID() }, null],
        ['PATCH', `${CUSTOMERS}/${customer.id}`, {}, null],
        ['PATCH', `${CUSTOMERS}/${customer.id}`, { name: null }, 'name'],
        ['PATCH', `${CUSTOMERS}/${customer.id}`, { organizationId: otherOrgId }, null],
        ['PATCH', `${CUSTOMERS}/not-a-uuid`, { name: 'A' }, 'id'],
        ['POST', `${CUSTOMERS}/${customer.id}/contacts`, { firstName: 'A' }, 'lastName'],
        ['PATCH', `${CONTACTS}/${contact.id}`, { firstName: ' ' }, 'firstName'],
        ['PATCH', `${CONTACTS}/${contact.id}`, { email: 'x@' }, 'email'],
        ['PATCH', `${CONTACTS}/${contact.id}`, { customerId: crypto.randomUUID() }, null],
        ['PATCH', `${CONTACTS}/${contact.id}`, {}, null],
      ];
      for (const [method, path, body, field] of invalid) {
        const label = `${method} ${path} ${JSON.stringify(body).slice(0, 80)}`;
        const response = await send(method, path, body);
        assertError(response, 400, 'VALIDATION_ERROR', label);
        if (field) assert.ok(response.body.error.details.fieldErrors[field], label);
      }
      assert.deepEqual(await names(''), ['Valid']);
      const { contacts: rows } = (await send('GET', `${CUSTOMERS}/${customer.id}/contacts`)).body;
      assert.deepEqual(rows, [contact]);
    });

    it('refuses unknown, repeated and out-of-range query parameters', async () => {
      for (const query of [
        'page=0',
        'page=1.5',
        'page=999999999999',
        'pageSize=0',
        'pageSize=101',
        'sort=organizationId',
        'sort=name;DROP TABLE customers',
        'sort=constructor',
        'order=sideways',
        'status=vip',
        'status=lead&status=active',
        'assignedTo=someone',
        `search=${'x'.repeat(101)}`,
        'search=%00',
        `organizationId=${otherOrgId}`,
      ]) {
        const response = await send('GET', `${CUSTOMERS}?${query}`);
        assertError(response, 400, 'VALIDATION_ERROR', query);
      }
      assert.equal((await list('?pageSize=100')).body.pagination.pageSize, 100);
    });
  });

  describe('Listing', () => {
    beforeEach(async () => {
      const { member, manager } = people;
      await create({ name: 'beta', company: 'Zeta', status: 'active', assignedTo: member.id });
      await create({ name: 'Alpha', company: 'yard', status: 'lead', email: 'Sales@A.example' });
      await create({ name: 'Gamma 100%', status: 'churned', assignedTo: manager.id });
      await create({ name: 'delta_x', company: 'Acme', status: 'lead', phone: '555-0199' });
    });

    it('sorts by the allowed fields, newest first by default', async () => {
      const expected: Record<string, string[]> = {
        '': ['delta_x', 'Gamma 100%', 'Alpha', 'beta'],
        '?sort=createdAt&order=asc': ['beta', 'Alpha', 'Gamma 100%', 'delta_x'],
        '?sort=name&order=asc': ['Alpha', 'beta', 'delta_x', 'Gamma 100%'],
        '?sort=name': ['Gamma 100%', 'delta_x', 'beta', 'Alpha'],
        // Customers without a company come last either way.
        '?sort=company&order=asc': ['delta_x', 'Alpha', 'beta', 'Gamma 100%'],
        '?sort=company&order=desc': ['beta', 'Alpha', 'delta_x', 'Gamma 100%'],
      };
      for (const [query, order] of Object.entries(expected)) {
        assert.deepEqual(await names(query), order, query);
      }
      assert.deepEqual((await names('?sort=status&order=asc')).slice(2), ['beta', 'Gamma 100%']);
      const [beta] = (await list('?search=beta')).body.customers;
      await send('PATCH', `${CUSTOMERS}/${beta.id}`, { phone: '1' });
      assert.equal((await names('?sort=updatedAt'))[0], 'beta');
    });

    it('searches name, company, email and phone, and takes every character literally', async () => {
      const expected: Record<string, string[]> = {
        ALPHA: ['Alpha'],
        acme: ['delta_x'],
        'sales@a': ['Alpha'],
        '555-01': ['delta_x'],
        '%25': ['Gamma 100%'],
        _: ['delta_x'],
        '%5C': [],
        "'%20OR%201=1--": [],
        nothing: [],
        '%20%20': ['delta_x', 'Gamma 100%', 'Alpha', 'beta'],
      };
      for (const [search, found] of Object.entries(expected)) {
        assert.deepEqual(await names(`?search=${search}`), found, search);
      }
    });

    it('filters by status and assignee, also together', async () => {
      const { member, manager } = people;
      assert.deepEqual(await names('?status=lead'), ['delta_x', 'Alpha']);
      assert.deepEqual(await names('?assignedTo=unassigned'), ['delta_x', 'Alpha']);
      assert.deepEqual(await names(`?assignedTo=${manager.id}`), ['Gamma 100%']);
      assert.deepEqual(await names('?assignedTo=me', 'member'), ['beta']);
      assert.deepEqual(await names('?assignedTo=me', 'viewer'), []);
      assert.deepEqual(await names(`?assignedTo=${member.id}&status=active&search=zeta`), ['beta']);
      assert.deepEqual(await names(`?assignedTo=${member.id}&status=lead`), []);
      assert.deepEqual(await names(`?assignedTo=${people.outsider.id}`), []);
    });

    it('splits the result into pages without gaps or repetitions', async () => {
      // Identical times and names, so that only the ID can decide the order.
      await withTenantTransaction(orgId, (tx) =>
        tx
          .insert(customers)
          .values(Array.from({ length: 9 }, () => ({ organizationId: orgId, name: 'Same' }))),
      );
      const seen: string[] = [];
      for (const page of [1, 2, 3]) {
        const { body } = await list(`?sort=name&order=asc&pageSize=5&page=${page}`);
        assert.deepEqual(body.pagination, { page, pageSize: 5, total: 13, totalPages: 3 });
        seen.push(...body.customers.map(({ id }: { id: string }) => id));
      }
      assert.deepEqual([seen.length, new Set(seen).size], [13, 13]);
      const beyond = (await list('?page=99')).body;
      assert.deepEqual([beyond.customers, beyond.pagination.total], [[], 13]);
      const none = (await list('?search=nothing')).body.pagination;
      assert.deepEqual(none, { page: 1, pageSize: 25, total: 0, totalPages: 0 });
    });

    it('keeps search terms out of the logs', async () => {
      logs.length = 0;
      await list('?search=private-person%40example.test');
      const entry = logs.find((line) => line.includes('/api/v1/customers'));
      assert.ok(entry, 'the request itself is logged');
      assert.ok(logs.every((line) => !line.includes('private-person')));
    });
  });

  describe('Permissions', () => {
    // Status codes for a customer that is assigned to someone else, or to the user.
    const expected: Record<OrganizationRole, Record<string, [number, number]>> = {
      owner: { create: [201, 201], update: [200, 200], contact: [201, 201], remove: [204, 204] },
      admin: { create: [201, 201], update: [200, 200], contact: [201, 201], remove: [204, 204] },
      manager: { create: [201, 201], update: [200, 200], contact: [201, 201], remove: [204, 204] },
      member: { create: [403, 201], update: [403, 200], contact: [403, 201], remove: [403, 403] },
      viewer: { create: [403, 403], update: [403, 403], contact: [403, 403], remove: [403, 403] },
    };

    for (const role of ROLES) {
      it(`gives ${role} exactly the expected access`, async () => {
        for (const [index, assignee] of [people.secondMember, people[role]].entries()) {
          const label = index === 0 ? 'assigned to someone else' : 'assigned to the user';
          const assignedTo = assignee.id;
          const status = (action: string) => expected[role][action]?.[index];

          const made = await send('POST', CUSTOMERS, { name: 'By role', assignedTo }, role);
          assert.equal(made.status, status('create'), `create ${label}`);

          const customer = await create({ name: 'Theirs', assignedTo });
          const contact = await addContact(customer.id);
          const path = `${CUSTOMERS}/${customer.id}`;
          const contactPath = `${CONTACTS}/${contact.id}`;
          for (const readable of [CUSTOMERS, path, `${path}/contacts`]) {
            assert.equal((await send('GET', readable, undefined, role)).status, 200, readable);
          }
          const changed = await send('PATCH', path, { name: 'Changed' }, role);
          assert.equal(changed.status, status('update'), `update ${label}`);
          const added = await send(
            'POST',
            `${path}/contacts`,
            { firstName: 'A', lastName: 'B' },
            role,
          );
          assert.equal(added.status, status('contact'), `add contact ${label}`);
          const contactChanged = await send('PATCH', contactPath, { phone: '2' }, role);
          assert.equal(contactChanged.status, status('update'), `update contact ${label}`);
          const contactRemoved = await send('DELETE', contactPath, undefined, role);
          assert.equal(contactRemoved.status, status('remove'), `delete contact ${label}`);
          const removed = await send('DELETE', path, undefined, role);
          assert.equal(removed.status, status('remove'), `delete ${label}`);

          // A refusal must also have changed nothing.
          const left = await send('GET', path);
          assert.equal(left.status, removed.status === 204 ? 404 : 200);
          if (left.status === 200) {
            const name = changed.status === 200 ? 'Changed' : 'Theirs';
            assert.equal(left.body.customer.name, name);
          }
        }
      });
    }

    it('requires an organization token on every route', async () => {
      const id = crypto.randomUUID();
      for (const [method, path] of [
        ['GET', CUSTOMERS],
        ['POST', CUSTOMERS],
        ['GET', `${CUSTOMERS}/${id}`],
        ['PATCH', `${CUSTOMERS}/${id}`],
        ['DELETE', `${CUSTOMERS}/${id}`],
        ['GET', `${CUSTOMERS}/${id}/contacts`],
        ['POST', `${CUSTOMERS}/${id}/contacts`],
        ['PATCH', `${CONTACTS}/${id}`],
        ['DELETE', `${CONTACTS}/${id}`],
      ] as const) {
        const anonymous = await api.request(path, { method });
        assert.equal(anonymous.status, 401, `${method} ${path}`);
        const identity = await api.request(path, { method, token: people.owner.identityToken });
        assertError(identity, 403, 'ORG_CONTEXT_REQUIRED', `${method} ${path}`);
      }
    });
  });

  describe('Assignment', () => {
    it('assigns what a member creates to that member', async () => {
      const customer = await create({ name: 'Mine' }, 'member');
      assert.equal(customer.assignedTo, people.member.id);
      const path = `${CUSTOMERS}/${customer.id}`;
      assert.equal((await send('PATCH', path, { name: 'Still mine' }, 'member')).status, 200);
    });

    it('does not let a member assign to others, take over, or give away', async () => {
      const own = await create({ name: 'Own', assignedTo: people.member.id });
      const free = await create({ name: 'Free' });
      const unassigned = await send('POST', CUSTOMERS, { name: 'A', assignedTo: null }, 'member');
      assertError(unassigned, 403, 'ASSIGNMENT_FORBIDDEN');
      for (const assignedTo of [people.secondMember.id, null]) {
        const response = await send('PATCH', `${CUSTOMERS}/${own.id}`, { assignedTo }, 'member');
        assertError(response, 403, 'ASSIGNMENT_FORBIDDEN');
      }
      const taken = await send(
        'PATCH',
        `${CUSTOMERS}/${free.id}`,
        { assignedTo: people.member.id },
        'member',
      );
      assertError(taken, 403, 'FORBIDDEN');
      // Sending the unchanged value along is fine.
      const unchanged = { name: 'Renamed', assignedTo: people.member.id };
      const response = await send('PATCH', `${CUSTOMERS}/${own.id}`, unchanged, 'member');
      assert.equal(response.status, 200, response.text);
    });

    it('ends the access of a member when the customer is assigned to someone else', async () => {
      const customer = await create({ name: 'Moves', assignedTo: people.member.id });
      const contact = await addContact(customer.id);
      const path = `${CUSTOMERS}/${customer.id}`;
      await send('PATCH', path, { assignedTo: people.secondMember.id }, 'manager');
      assert.equal((await send('PATCH', path, { name: 'X' }, 'member')).status, 403);
      const contactPath = `${CONTACTS}/${contact.id}`;
      assert.equal((await send('PATCH', contactPath, { phone: '1' }, 'member')).status, 403);
      assert.equal((await send('PATCH', contactPath, { phone: '1' }, 'secondMember')).status, 200);
    });

    it('refuses people outside the organization, without saying whether they exist', async () => {
      const customer = await create({ name: 'Customer' });
      const answers: unknown[] = [];
      for (const assignedTo of [people.outsider.id, crypto.randomUUID()]) {
        for (const response of [
          await send('POST', CUSTOMERS, { name: 'A', assignedTo }),
          await send('PATCH', `${CUSTOMERS}/${customer.id}`, { assignedTo }),
        ]) {
          assertError(response, 400, 'VALIDATION_ERROR');
          const { requestId: _requestId, ...error } = response.body.error;
          answers.push(error);
        }
      }
      for (const answer of answers) assert.deepEqual(answer, answers[0]);

      // Without the check in the API, PostgreSQL still refuses.
      await assert.rejects(
        withTenantTransaction(orgId, (tx) =>
          tx.update(customers).set({ assignedTo: people.outsider.id }),
        ),
        /customers_org_assignee_fk/,
      );
    });
  });

  describe('Tenant isolation', () => {
    it('answers 404 for records of another organization, whatever the role there', async () => {
      const customer = await create({ name: 'Secret', email: 'secret@example.test' });
      const contact = await addContact(customer.id);
      const path = `${CUSTOMERS}/${customer.id}`;
      const name = { firstName: 'A', lastName: 'B' };
      for (const [method, target, body] of [
        ['GET', path],
        ['PATCH', path, { name: 'Stolen' }],
        ['DELETE', path],
        ['GET', `${path}/contacts`],
        ['POST', `${path}/contacts`, name],
        ['PATCH', `${CONTACTS}/${contact.id}`, { phone: '1' }],
        ['DELETE', `${CONTACTS}/${contact.id}`],
      ] as const) {
        const response = await send(method, target, body, 'outsider');
        assert.equal(response.status, 404, `${method} ${target}`);
        assert.ok(!/Secret|secret|Berg/.test(response.text));
        // The same as for an ID that exists nowhere.
        const unknown = target.replace(customer.id, crypto.randomUUID());
        if (unknown !== target) {
          const missing = await send(method, unknown, body, 'outsider');
          assert.equal(missing.body.error.message, response.body.error.message);
        }
      }
      assert.deepEqual(await names('', 'outsider'), []);
      assert.deepEqual(await names('?search=secret', 'outsider'), []);
      assert.deepEqual((await send('GET', path)).body.customer, customer);
      const { contacts: rows } = (await send('GET', `${path}/contacts`)).body;
      assert.deepEqual(rows, [contact]);
    });

    it('does the same in RLS alone, for queries without any organization condition', async () => {
      const customer = await create({ name: 'Secret' });
      const contact = await addContact(customer.id);
      await withTenantTransaction(otherOrgId, async (tx) => {
        assert.deepEqual(await tx.select().from(customers), []);
        assert.deepEqual(await tx.select().from(contacts), []);
        const changedCustomers = await tx.update(customers).set({ name: 'X' }).returning();
        const changedContacts = await tx.update(contacts).set({ firstName: 'X' }).returning();
        const deleted = await tx.delete(contacts).returning();
        assert.deepEqual([changedCustomers, changedContacts, deleted], [[], [], []]);
      });
      for (const attempt of [
        { organizationId: orgId, customerId: customer.id },
        { organizationId: otherOrgId, customerId: customer.id },
      ]) {
        // Refused by RLS, and by the foreign key that includes the organization.
        await assert.rejects(
          withTenantTransaction(otherOrgId, (tx) =>
            tx.insert(contacts).values({ ...attempt, firstName: 'A', lastName: 'B' }),
          ),
          /row-level security|contacts_org_customer_fk/,
        );
      }
      await assert.rejects(
        withTenantTransaction(orgId, (tx) =>
          tx
            .update(contacts)
            .set({ organizationId: otherOrgId })
            .where(eq(contacts.id, contact.id)),
        ),
        /row-level security/,
      );
    });
  });

  describe('Deleting', () => {
    it('keeps a customer that has deals, for every role', async () => {
      const customer = await create({ name: 'Has a deal' });
      await addContact(customer.id);
      await addDeal(customer.id);
      const path = `${CUSTOMERS}/${customer.id}`;
      for (const role of ['owner', 'admin', 'manager'] as const) {
        assertError(await send('DELETE', path, undefined, role), 409, 'CUSTOMER_HAS_DEALS', role);
      }
      assert.equal((await send('GET', `${path}/contacts`)).body.pagination.total, 1);
      const { isForeignKeyViolation } = await import('../errors.js');
      // A deal that appears after the check runs into this key, which the API translates.
      await assert.rejects(
        withTenantTransaction(orgId, (tx) => tx.delete(customers)),
        (error) => isForeignKeyViolation(error, 'deals_org_customer_fk'),
      );
    });

    it('deletes contacts, activities and notes with the customer, and nothing else', async () => {
      const customer = await create({ name: 'Goes' });
      const kept = await create({ name: 'Stays' });
      for (const { id: customerId } of [customer, kept]) {
        await addContact(customerId);
        await withTenantTransaction(orgId, async (tx) => {
          const common = { organizationId: orgId, customerId };
          await tx.insert(activities).values({ ...common, type: 'call', title: 'Call' });
          await tx.insert(notes).values({ ...common, createdBy: people.owner.id, content: 'Hi' });
        });
      }
      const path = `${CUSTOMERS}/${customer.id}`;
      assert.equal((await send('DELETE', path, undefined, 'manager')).status, 204);
      await withTenantTransaction(orgId, async (tx) => {
        for (const table of [contacts, activities, notes]) {
          const rows = await tx.select({ customerId: table.customerId }).from(table);
          assert.deepEqual(rows, [{ customerId: kept.id }]);
        }
      });
    });
  });
});

describe('Migration 0006', () => {
  const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const migration = read('../migrations/0006_customer_assignee.sql');
  const revert = read('../../../db-review/phase4-revert-0006.sql');
  const inTransaction = (statements: string) => `BEGIN;\n${statements}\n;COMMIT;`;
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
  const state = async () => {
    const [result] = await run(
      `SELECT (SELECT count(*)::int FROM information_schema.columns
                WHERE table_name = 'customers' AND column_name = 'assigned_to') AS columns,
              (SELECT count(*)::int FROM pg_constraint WHERE conname = 'customers_org_assignee_fk') AS keys,
              (SELECT count(*)::int FROM pg_indexes WHERE indexname = 'customers_org_assigned_to_idx') AS indexes,
              (SELECT string_agg(name || ' ' || status, ',') FROM customers) AS rows`,
      'postgres',
    );
    return result?.rows[0];
  };

  it('can be reverted and applied again with customers present, only by nexacrm_migrator', async () => {
    await run(
      `INSERT INTO organizations (id, name, slug) VALUES ('${crypto.randomUUID()}', 'Org', 'org');
       INSERT INTO customers (organization_id, name, status) SELECT id, 'Kept', 'active' FROM organizations;`,
      'postgres',
    );
    const applied = { columns: 1, keys: 1, indexes: 1, rows: 'Kept active' };
    const reverted = { columns: 0, keys: 0, indexes: 0, rows: 'Kept active' };
    assert.deepEqual(await state(), applied);
    await assert.rejects(run(revert, 'postgres'), /must run as nexacrm_migrator/);
    assert.deepEqual(await state(), applied);
    await run(revert);
    assert.deepEqual(await state(), reverted);

    await assert.rejects(run(inTransaction(migration), 'postgres'), /0006 must run as/);
    const faults: Array<[string, string, RegExp]> = [
      ['ON DELETE restrict', 'ON DELETE cascade', /foreign key is missing or different/],
      [
        'CREATE INDEX',
        'ALTER TABLE customers NO FORCE ROW LEVEL SECURITY; CREATE INDEX',
        /RLS on customers/,
      ],
      [
        'CREATE INDEX',
        'REVOKE UPDATE ON customers FROM nexacrm_app; CREATE INDEX',
        /cannot use customers\.assigned_to/,
      ],
    ];
    for (const [from, to, message] of faults) {
      assert.equal(migration.split(from).length, 2, from);
      await assert.rejects(run(inTransaction(migration.replace(from, to))), message);
      assert.deepEqual(await state(), reverted);
    }
    await run(inTransaction(migration));
    assert.deepEqual(await state(), applied);
  });
});
