import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { sql } from 'drizzle-orm';
import { startLocalDatabase, type LocalDatabase } from '../../local-db/local-database.js';
import { createCrmClient } from '../../test-support/crm-client.js';
import { applyOfflineTestEnv } from '../../test-support/offline-env.js';
import { startTestServer, type TestServer } from '../../test-support/http-server.js';
import {
  createMigrationHarness,
  inTransaction,
  readMigration,
  readRevert,
} from '../../test-support/migration-harness.js';
import {
  createOrganizationFixture,
  type Person,
  type PersonName,
} from '../../test-support/organization-fixture.js';
import { activities, notes } from '../schema/index.js';
import { withTenantTransaction } from '../tenant.js';

const UNKNOWN = '00000000-0000-4000-8000-000000000000';
const HOUR = 3_600_000;
const inHours = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();

describe('Activities and notes', () => {
  let local: LocalDatabase;
  let api: TestServer;
  let people: Record<PersonName, Person>;
  let orgId: string;
  let otherOrgId: string;
  let crm: ReturnType<typeof createCrmClient>;
  /** Exist before every test. */
  let customer: { id: string };
  let contact: { id: string };
  let deal: { id: string };
  /** The same in the organization of `outsider`. */
  let foreign: { customer: { id: string }; contact: { id: string }; deal: { id: string } };

  const activity = (body: object = {}, who?: PersonName) =>
    crm.addActivity({ title: 'Call back', type: 'call', customerId: customer.id, ...body }, who);
  const note = (body: object = {}, who?: PersonName) =>
    crm.addNote({ content: 'Prefers email', customerId: customer.id, ...body }, who);
  const titles = async (query: string, who?: PersonName): Promise<string[]> =>
    (await crm.get(`/activities${query}`, who)).activities.map(
      ({ title }: { title: string }) => title,
    );

  before(async () => {
    local = await startLocalDatabase();
    applyOfflineTestEnv({ DATABASE_URL: local.url });
    api = await startTestServer();
    ({ people, orgId, otherOrgId } = await createOrganizationFixture(api, local));
    crm = createCrmClient(api, people);
  });
  after(async () => {
    await api.close();
    await (await import('../client.js')).closePool();
    await local.close();
  });
  beforeEach(async () => {
    await local.runAs('postgres', (db) => db.exec('TRUNCATE customers CASCADE'));
    const addAll = async (who: PersonName) => {
      const added = await crm.addCustomer({ name: `Harbor of ${who}` }, who);
      return {
        customer: added,
        contact: await crm.addContact(added.id, 'Ida', who),
        deal: await crm.addDeal({ title: 'Contract', customerId: added.id, value: '10' }, who),
      };
    };
    ({ customer, contact, deal } = await addAll('owner'));
    foreign = await addAll('outsider');
  });

  describe('Activity CRUD', () => {
    it('creates, reads, changes and deletes an activity', async () => {
      const dueAt = inHours(24);
      const created = await activity({
        title: '  Discuss terms ',
        type: 'follow_up',
        description: 'Bring the draft',
        priority: 'high',
        dueAt,
        contactId: contact.id,
        dealId: deal.id,
        assignedTo: people.member.id,
      });
      const { id, createdAt, updatedAt, ...rest } = created;
      assert.deepEqual(rest, {
        organizationId: orgId,
        customerId: customer.id,
        contactId: contact.id,
        dealId: deal.id,
        assignedTo: people.member.id,
        type: 'follow_up',
        title: 'Discuss terms',
        description: 'Bring the draft',
        status: 'pending',
        priority: 'high',
        dueAt,
        completedAt: null,
        isOverdue: false,
        customer: { id: customer.id, name: 'Harbor of owner' },
        contact: { id: contact.id, firstName: 'Ida', lastName: 'Berg' },
        deal: { id: deal.id, title: 'Contract' },
        assignee: { userId: people.member.id, role: 'member' },
      });
      assert.equal(createdAt, updatedAt);
      const path = `/activities/${id}`;
      assert.deepEqual((await crm.get(path)).activity, created);

      const change = { title: 'New', description: ' ', dueAt: null, contactId: null, dealId: null };
      const { activity: changed } = await crm.succeed(200, crm.send('PATCH', path, change));
      assert.deepEqual(
        { ...changed, updatedAt: null },
        { ...created, ...change, description: null, contact: null, deal: null, updatedAt: null },
      );
      assert.ok(changed.updatedAt > updatedAt);
      await crm.succeed(204, crm.send('DELETE', path));
      crm.assertError(await crm.send('GET', path), 404, 'ACTIVITY_NOT_FOUND');
    });

    it('starts as pending, with medium priority, and nobody assigned', async () => {
      const { status, priority, dueAt, assignee } = await activity();
      assert.deepEqual([status, priority, dueAt, assignee], ['pending', 'medium', null, null]);
    });

    it('sets the completion time itself, keeps it, and removes it when reopened', async () => {
      const { id } = await activity({ dueAt: inHours(-1) });
      const change = async (body: object) =>
        (await crm.succeed(200, crm.send('PATCH', `/activities/${id}`, body))).activity;
      const before = Date.now();
      const completed = await change({ status: 'completed' });
      const completedAt = Date.parse(completed.completedAt);
      assert.ok(completedAt >= before - 1000 && completedAt <= Date.now() + 1000);
      assert.equal(completed.isOverdue, false);
      const again = await change({ status: 'completed', title: 'Renamed' });
      assert.equal(again.completedAt, completed.completedAt);
      const reopened = await change({ status: 'pending' });
      assert.deepEqual([reopened.completedAt, reopened.isOverdue], [null, true]);
      const cancelled = await change({ status: 'cancelled' });
      assert.deepEqual([cancelled.completedAt, cancelled.isOverdue], [null, false]);
      // For what has already been done.
      assert.ok((await activity({ status: 'completed' })).completedAt);
    });

    it('protects the completion time in the database as well', async () => {
      await activity();
      for (const change of [sql`completed_at = now()`, sql`status = 'completed'`]) {
        await assert.rejects(
          withTenantTransaction(orgId, (tx) => tx.execute(sql`UPDATE activities SET ${change}`)),
          /activities_completed_consistent_chk/,
        );
      }
    });
  });

  describe('Activity validation', () => {
    it('refuses invalid values, and says which field is wrong', async () => {
      const { id } = await activity();
      for (const [field, values] of Object.entries({
        title: ['', '  ', 'x'.repeat(201), 'a\0b', null],
        type: ['demo', 'Call', null],
        status: ['done', null],
        priority: ['urgent', 1],
        dueAt: [
          '2027-02-28',
          '2027-02-30T10:00:00Z',
          '2027-02-28T10:00:00',
          '9999-01-01T00:00:00Z',
        ],
        customerId: ['x', null],
        contactId: ['x'],
        dealId: [1],
        assignedTo: ['me'],
        description: ['x'.repeat(5001)],
      })) {
        for (const value of values) {
          crm.assertInvalid(
            await crm.send('PATCH', `/activities/${id}`, { [field]: value }),
            field,
          );
        }
      }
      const incomplete = await crm.send('POST', '/activities', { description: 'x' });
      assert.deepEqual(Object.keys(incomplete.body.error.details.fieldErrors).sort(), [
        'customerId',
        'title',
        'type',
      ]);
    });

    it('refuses protected and unknown fields instead of ignoring them', async () => {
      const { id } = await activity();
      for (const extra of [
        { organizationId: otherOrgId },
        { completedAt: inHours(0) },
        { createdAt: inHours(0) },
        { id: UNKNOWN },
        { role: 'owner' },
        { isOverdue: true },
      ]) {
        const body = { title: 'x', type: 'call', customerId: customer.id, ...extra };
        crm.assertError(await crm.send('POST', '/activities', body), 400, 'VALIDATION_ERROR');
        const patch = await crm.send('PATCH', `/activities/${id}`, { title: 'x', ...extra });
        crm.assertError(patch, 400, 'VALIDATION_ERROR');
      }
      crm.assertError(await crm.send('PATCH', `/activities/${id}`, {}), 400, 'VALIDATION_ERROR');
      assert.equal((await crm.get('/activities')).pagination.total, 1);
    });

    it('refuses invalid IDs and query parameters', async () => {
      for (const method of ['GET', 'PATCH', 'DELETE']) {
        const body = method === 'PATCH' ? { title: 'x' } : undefined;
        crm.assertInvalid(await crm.send(method, '/activities/x', body), 'id');
      }
      for (const query of [
        'type=demo',
        'status=open',
        'priority=1',
        'due=late',
        'dueFrom=2027-01-01',
        'assignedTo=nobody',
        'customerId=x',
        'dealId=x',
        'sort=customerId',
        'sort=dueAt;DROP',
        'order=up',
        'page=0',
        'pageSize=101',
        'organizationId=x',
        'type=call&type=task',
        `search=${'x'.repeat(101)}`,
      ]) {
        crm.assertError(
          await crm.send('GET', `/activities?${query}`),
          400,
          'VALIDATION_ERROR',
          query,
        );
      }
    });
  });

  describe('Listing activities', () => {
    it('filters by everything, also together, and searches title and customer literally', async () => {
      const lake = await crm.addCustomer({ name: 'Lakeside 50%' });
      const { member } = people;
      await activity({ title: 'Alpha', dealId: deal.id, priority: 'high', assignedTo: member.id });
      await activity({ title: 'beta', type: 'task', status: 'completed' });
      await activity({ title: 'Gamma', customerId: lake.id, status: 'cancelled' });
      const found = async (query: string, who?: PersonName) => titles(`?sort=title&${query}`, who);
      assert.deepEqual(await found(''), ['Alpha', 'beta', 'Gamma']);
      assert.deepEqual(await found('search=BET'), ['beta']);
      assert.deepEqual(await found('search=lakeside'), ['Gamma']);
      assert.deepEqual(await found('search=50%25'), ['Gamma']);
      assert.deepEqual(await found('search=_'), []);
      assert.deepEqual(await found('type=task'), ['beta']);
      assert.deepEqual(await found('status=cancelled'), ['Gamma']);
      assert.deepEqual(await found('priority=high'), ['Alpha']);
      assert.deepEqual(await found('assignedTo=me', 'member'), ['Alpha']);
      assert.deepEqual(await found(`assignedTo=${member.id}`), ['Alpha']);
      assert.deepEqual(await found('assignedTo=unassigned'), ['beta', 'Gamma']);
      assert.deepEqual(await found(`customerId=${lake.id}`), ['Gamma']);
      assert.deepEqual(await found(`dealId=${deal.id}`), ['Alpha']);
      assert.deepEqual(await found('type=call&assignedTo=unassigned'), ['Gamma']);
    });

    it('tells overdue from upcoming, and only pending ones with a due time are either', async () => {
      await activity({ title: 'Late', dueAt: inHours(-1) });
      await activity({ title: 'Later', dueAt: inHours(-48) });
      await activity({ title: 'Soon', dueAt: inHours(1) });
      await activity({ title: 'Some day' });
      await activity({ title: 'Done late', dueAt: inHours(-1), status: 'completed' });
      await activity({ title: 'Dropped', dueAt: inHours(1), status: 'cancelled' });
      assert.deepEqual(await titles('?due=overdue'), ['Later', 'Late']);
      assert.deepEqual(await titles('?due=upcoming'), ['Soon']);
      const { activities: all } = await crm.get('/activities?sort=title');
      assert.deepEqual(
        all
          .filter((row: { isOverdue: boolean }) => row.isOverdue)
          .map((row: { title: string }) => row.title),
        ['Late', 'Later'],
      );
      // The first moment is included, the last one is not.
      const [from, before] = ['2027-05-01T00:00:00Z', '2027-05-02T00:00:00+02:00'];
      await activity({ title: 'First', dueAt: from });
      await activity({ title: 'Last', dueAt: '2027-05-01T21:59:59Z' });
      await activity({ title: 'After', dueAt: '2027-05-01T22:00:00Z' });
      const range = `?dueFrom=${from}&dueBefore=${encodeURIComponent(before)}`;
      assert.deepEqual(await titles(range), ['First', 'Last']);
    });

    it('sorts by due time first, and puts what has none at the end', async () => {
      await activity({ title: 'b', dueAt: inHours(5), priority: 'low' });
      await activity({ title: 'A', dueAt: inHours(2), priority: 'high' });
      await activity({ title: 'c' });
      assert.deepEqual(await titles(''), ['A', 'b', 'c']);
      assert.deepEqual(await titles('?order=desc'), ['b', 'A', 'c']);
      assert.deepEqual(await titles('?sort=priority&order=desc'), ['A', 'c', 'b']);
      assert.deepEqual(await titles('?sort=title&order=desc'), ['c', 'b', 'A']);
      assert.deepEqual(await titles('?sort=createdAt'), ['b', 'A', 'c']);
    });

    it('splits the result into pages in a fixed order', async () => {
      for (let index = 0; index < 7; index += 1) await activity();
      const seen: string[] = [];
      for (const page of [1, 2, 3, 4]) {
        const result = await crm.get(`/activities?pageSize=3&page=${page}`);
        assert.deepEqual(result.pagination, { page, pageSize: 3, total: 7, totalPages: 3 });
        seen.push(...result.activities.map(({ id }: { id: string }) => id));
      }
      assert.equal(new Set(seen).size, 7);
      assert.deepEqual(seen, [...seen].sort());
    });
  });

  describe('What activities and notes are about', () => {
    it('accepts only a contact and a deal of the selected customer', async () => {
      const lake = await crm.addCustomer({ name: 'Lakeside' });
      const otto = await crm.addContact(lake.id, 'Otto');
      const pilot = await crm.addDeal({ title: 'Pilot', customerId: lake.id, value: '1' });
      const mine = await activity({ contactId: contact.id, dealId: deal.id });
      const mineNote = await note({ dealId: deal.id });
      const path = `/activities/${mine.id}`;
      crm.assertInvalid(await crm.send('PATCH', path, { contactId: otto.id }), 'contactId');
      crm.assertInvalid(await crm.send('PATCH', path, { dealId: pilot.id }), 'dealId');
      const notePath = `/notes/${mineNote.id}`;
      crm.assertInvalid(await crm.send('PATCH', notePath, { dealId: pilot.id }), 'dealId');
      const body = { title: 'x', type: 'call', content: 'x', customerId: lake.id, dealId: deal.id };
      const { content: _content, ...forActivity } = body;
      crm.assertInvalid(await crm.send('POST', '/activities', forActivity), 'dealId');
      const { type: _type, ...forNote } = body;
      crm.assertInvalid(await crm.send('POST', '/notes', forNote), 'dealId');

      // Another customer starts without contact and deal, unless the change names new ones.
      const move = async (target: string, change: object) => {
        const response = await crm.succeed(200, crm.send('PATCH', target, change));
        const { customerId, contactId, dealId } = response.activity ?? response.note;
        return [customerId, contactId, dealId];
      };
      assert.deepEqual(await move(path, { customerId: lake.id }), [lake.id, null, null]);
      assert.deepEqual(await move(notePath, { customerId: lake.id }), [lake.id, undefined, null]);
      const back = { customerId: customer.id, contactId: contact.id, dealId: deal.id };
      assert.deepEqual(await move(path, back), [customer.id, contact.id, deal.id]);
    });

    it('refuses records of another organization, like unknown ones', async () => {
      const { id } = await activity();
      const { id: noteId } = await note();
      for (const [name, record] of Object.entries(foreign)) {
        const field = `${name}Id`;
        for (const value of [record.id, UNKNOWN]) {
          crm.assertInvalid(
            await crm.send('PATCH', `/activities/${id}`, { [field]: value }),
            field,
          );
          if (name === 'contact') continue;
          crm.assertInvalid(await crm.send('PATCH', `/notes/${noteId}`, { [field]: value }), field);
          const body = { customerId: customer.id, content: 'x', [field]: value };
          crm.assertInvalid(await crm.send('POST', '/notes', body), field);
        }
        const body = { title: 'x', type: 'call', customerId: customer.id, [field]: record.id };
        crm.assertInvalid(await crm.send('POST', '/activities', body), field);
      }
    });

    it('enforces the same in the database', async () => {
      const lake = await crm.addCustomer({ name: 'Lakeside' });
      await activity();
      await note();
      const run = (statement: ReturnType<typeof sql>) =>
        withTenantTransaction(orgId, (tx) => tx.execute(statement));
      await run(sql`UPDATE activities SET customer_id = ${lake.id}`);
      await run(sql`UPDATE notes SET customer_id = ${lake.id}`);
      for (const [statement, key] of [
        [sql`UPDATE activities SET deal_id = ${deal.id}`, /activities_org_customer_deal_fk/],
        [
          sql`UPDATE activities SET contact_id = ${contact.id}`,
          /activities_org_customer_contact_fk/,
        ],
        [
          sql`UPDATE activities SET deal_id = ${foreign.deal.id}`,
          /activities_org_(customer_)?deal_fk/,
        ],
        [
          sql`UPDATE activities SET assigned_to = ${people.outsider.id}`,
          /activities_org_assignee_fk/,
        ],
        [sql`UPDATE activities SET customer_id = NULL`, /not-null/],
        [sql`UPDATE notes SET deal_id = ${deal.id}`, /notes_org_customer_deal_fk/],
        [sql`UPDATE notes SET customer_id = ${foreign.customer.id}`, /notes_org_customer_fk/],
        [sql`UPDATE notes SET title = ' '`, /notes_title_not_empty_chk/],
      ] as const) {
        await assert.rejects(run(statement), key);
      }
    });

    it('keeps an activity when its contact is deleted', async () => {
      const { id } = await activity({ contactId: contact.id });
      await crm.succeed(204, crm.send('DELETE', `/contacts/${contact.id}`));
      const { activity: kept } = await crm.get(`/activities/${id}`);
      assert.deepEqual([kept.contactId, kept.customerId], [null, customer.id]);
    });
  });

  describe('Permissions', () => {
    // Status codes: read, create, then for one of their own and one of someone else's:
    // change, delete.
    const EXPECTED = {
      owner: [200, 201, 200, 204, 200, 204],
      admin: [200, 201, 200, 204, 200, 204],
      manager: [200, 201, 200, 204, 200, 204],
      member: [200, 201, 200, 204, 403, 403],
      viewer: [200, 403, 403, 403, 403, 403],
    } as const;
    for (const [role, expected] of Object.entries(EXPECTED) as Array<
      [keyof typeof EXPECTED, readonly number[]]
    >) {
      it(`gives ${role} exactly the expected access`, async () => {
        const others = role === 'owner' ? 'secondMember' : 'owner';
        const insert = (createdBy: string) =>
          withTenantTransaction(orgId, async (tx) => {
            const values = {
              organizationId: orgId,
              customerId: customer.id,
              createdBy,
              content: 'x',
            };
            const [row] = await tx.insert(notes).values(values).returning();
            return row as { id: string };
          });
        const kinds = [
          {
            path: '/activities',
            body: { title: 'x', type: 'call', customerId: customer.id },
            change: { status: 'completed' },
            records: [
              await activity({ assignedTo: people[role].id }),
              await activity({ assignedTo: people[others].id }),
            ],
          },
          {
            path: '/notes',
            body: { content: 'x', customerId: customer.id },
            change: { content: 'y' },
            records: [await insert(people[role].id), await insert(people[others].id)],
          },
        ];
        for (const { path, body, change, records } of kinds) {
          const statuses = [
            (await crm.send('GET', path, undefined, role)).status,
            (await crm.send('POST', path, body, role)).status,
          ];
          for (const { id } of records) {
            statuses.push((await crm.send('PATCH', `${path}/${id}`, change, role)).status);
            statuses.push((await crm.send('DELETE', `${path}/${id}`, undefined, role)).status);
          }
          assert.deepEqual(statuses, expected, path);
        }
      });
    }

    it('lets members create and assign activities only for themselves', async () => {
      const own = await activity({}, 'member');
      assert.equal(own.assignedTo, people.member.id);
      const others = [people.owner.id, people.secondMember.id, null];
      for (const assignedTo of others) {
        const body = { title: 'x', type: 'call', customerId: customer.id, assignedTo };
        const created = await crm.send('POST', '/activities', body, 'member');
        crm.assertError(created, 403, 'ASSIGNMENT_FORBIDDEN');
        const given = await crm.send('PATCH', `/activities/${own.id}`, { assignedTo }, 'member');
        crm.assertError(given, 403, 'ASSIGNMENT_FORBIDDEN');
      }
      // Taking over is an edit of something that is not theirs.
      const open = await activity();
      const taken = { assignedTo: people.member.id };
      const response = await crm.send('PATCH', `/activities/${open.id}`, taken, 'member');
      crm.assertError(response, 403, 'FORBIDDEN');
    });

    it('refuses assignees outside the organization, without saying whether they exist', async () => {
      const { id } = await activity();
      const answers = [];
      for (const assignedTo of [people.outsider.id, UNKNOWN]) {
        const response = await crm.send('PATCH', `/activities/${id}`, { assignedTo });
        crm.assertInvalid(response, 'assignedTo');
        answers.push(response.body.error.message, response.body.error.details);
      }
      assert.deepEqual(answers.slice(0, 2), answers.slice(2));
    });

    it('needs an organization token on every route', async () => {
      const { id } = await activity();
      for (const path of ['/activities', `/activities/${id}`, '/notes', '/dashboard/overview']) {
        const url = `/api/v1${path}`;
        assert.equal((await api.request(url)).status, 401);
        const { identityToken } = people.owner;
        assert.equal((await api.request(url, { token: identityToken })).status, 403);
      }
    });
  });

  describe('Notes', () => {
    it('creates, reads, changes and deletes a note', async () => {
      const created = await note({ title: ' Call ', content: ' Line 1\nLine 2 ', dealId: deal.id });
      const { id, createdAt, updatedAt, ...rest } = created;
      assert.deepEqual(rest, {
        organizationId: orgId,
        customerId: customer.id,
        dealId: deal.id,
        createdBy: people.owner.id,
        title: 'Call',
        content: 'Line 1\nLine 2',
        customer: { id: customer.id, name: 'Harbor of owner' },
        deal: { id: deal.id, title: 'Contract' },
        author: { userId: people.owner.id, role: 'owner' },
      });
      assert.equal(createdAt, updatedAt);
      const path = `/notes/${id}`;
      const change = { title: '', content: 'New' };
      const response = crm.send('PATCH', path, change, 'manager');
      const { note: changed } = await crm.succeed(200, response);
      // The author stays, whoever edits.
      assert.deepEqual({ ...changed, updatedAt }, { ...created, title: null, content: 'New' });
      assert.ok(changed.updatedAt > updatedAt);
      assert.deepEqual((await crm.get(path)).note, changed);
      await crm.succeed(204, crm.send('DELETE', path));
      crm.assertError(await crm.send('GET', path), 404, 'NOTE_NOT_FOUND');
    });

    it('refuses invalid, protected and unknown fields', async () => {
      const { id } = await note();
      const refused = async (body: object, field?: string) => {
        for (const response of [
          await crm.send('PATCH', `/notes/${id}`, body),
          await crm.send('POST', '/notes', { customerId: customer.id, content: 'x', ...body }),
        ]) {
          if (field) crm.assertInvalid(response, field);
          else crm.assertError(response, 400, 'VALIDATION_ERROR');
        }
      };
      await refused({ content: ' ' }, 'content');
      await refused({ content: 'x'.repeat(10_001) }, 'content');
      await refused({ title: 'x'.repeat(201) }, 'title');
      await refused({ customerId: null }, 'customerId');
      await refused({ createdBy: people.member.id });
      await refused({ organizationId: otherOrgId });
      await refused({ contactId: contact.id });
      crm.assertError(await crm.send('PATCH', `/notes/${id}`, {}), 400, 'VALIDATION_ERROR');
      crm.assertInvalid(await crm.send('GET', '/notes/x'), 'id');
      crm.assertError(await crm.send('GET', '/notes?author=me'), 400, 'VALIDATION_ERROR');
    });

    it('lists newest first, for a customer or a deal, and searches text', async () => {
      await note({ content: 'First', dealId: deal.id });
      await note({ content: 'Second', title: 'Budget 100%' });
      const lake = await crm.addCustomer({ name: 'Lakeside' });
      await note({ content: 'Third', customerId: lake.id });
      const contents = async (query: string) =>
        (await crm.get(`/notes?${query}`)).notes.map(({ content }: { content: string }) => content);
      assert.deepEqual(await contents(''), ['Third', 'Second', 'First']);
      assert.deepEqual(await contents(`customerId=${customer.id}`), ['Second', 'First']);
      assert.deepEqual(await contents(`dealId=${deal.id}`), ['First']);
      assert.deepEqual(await contents('search=100%25'), ['Second']);
      assert.deepEqual(await contents('search=thi'), ['Third']);
      assert.deepEqual(await contents('pageSize=1&page=2'), ['Second']);
      assert.equal((await crm.get('/notes?pageSize=1')).pagination.total, 3);
    });
  });

  describe('Tenant isolation', () => {
    it('answers 404 for records of another organization, whatever the role there', async () => {
      const kinds = [
        ['/activities', await activity({ title: 'Secret' }), { title: 'x' }, 'ACTIVITY_NOT_FOUND'],
        ['/notes', await note({ content: 'Secret' }), { content: 'x' }, 'NOTE_NOT_FOUND'],
      ] as const;
      for (const [path, { id }, change, code] of kinds) {
        for (const method of ['GET', 'PATCH', 'DELETE']) {
          const body = method === 'PATCH' ? change : undefined;
          const response = await crm.send(method, `${path}/${id}`, body, 'outsider');
          crm.assertError(response, 404, code, method);
          const unknown = await crm.send(method, `${path}/${UNKNOWN}`, body, 'outsider');
          assert.deepEqual(unknown.body.error.message, response.body.error.message);
        }
        for (const query of [
          '',
          `?customerId=${customer.id}`,
          `?dealId=${deal.id}`,
          '?search=sec',
        ]) {
          const response = await crm.send('GET', `${path}${query}`, undefined, 'outsider');
          assert.equal(response.body.pagination.total, 0, query);
          assert.doesNotMatch(response.text, /Secret/);
        }
        assert.equal(
          (await crm.get(`${path}/${id}`))[path === '/notes' ? 'note' : 'activity'].id,
          id,
        );
      }
    });

    it('does the same in RLS alone, for queries without any organization condition', async () => {
      await activity();
      await note();
      await withTenantTransaction(otherOrgId, async (tx) => {
        for (const table of [activities, notes]) {
          assert.deepEqual(await tx.select().from(table), []);
          assert.deepEqual(await tx.delete(table).returning(), []);
        }
        assert.deepEqual(await tx.update(activities).set({ title: 'x' }).returning(), []);
        assert.deepEqual(await tx.update(notes).set({ content: 'x' }).returning(), []);
      });
      const about = { organizationId: orgId, customerId: customer.id };
      for (const insert of [
        () =>
          withTenantTransaction(otherOrgId, (tx) =>
            tx.insert(activities).values({ ...about, type: 'call', title: 'x' }),
          ),
        () =>
          withTenantTransaction(otherOrgId, (tx) =>
            tx.insert(notes).values({ ...about, createdBy: people.owner.id, content: 'x' }),
          ),
      ]) {
        await assert.rejects(insert(), /row-level security/);
      }
    });

    it('never gives out names or email addresses of colleagues', async () => {
      const { id } = await activity({ assignedTo: people.member.id }, 'manager');
      const { id: noteId } = await note({}, 'member');
      for (const path of ['/activities', `/activities/${id}`, '/notes', `/notes/${noteId}`]) {
        const { text } = await crm.send('GET', path, undefined, 'viewer');
        assert.doesNotMatch(text, /example\.test|passwordHash|"name":"(member|manager)"/, path);
      }
    });
  });
});

describe('Migration 0008', () => {
  const migration = readMigration('0008_activities_notes');
  const revert = readRevert('phase6-revert-0008');
  let local: LocalDatabase;
  before(async () => {
    local = await startLocalDatabase();
  });
  after(() => local.close());

  it('can be reverted and applied again with rows present, only by nexacrm_migrator', async () => {
    const { run, query, structure } = createMigrationHarness(local);
    const applied = await structure();
    await assert.rejects(run(revert, 'postgres'), /must run as nexacrm_migrator/);
    assert.deepEqual(await structure(), applied);
    await run(revert);
    const reverted = await structure();
    assert.ok(reverted.includes('type activity_type {call,email,meeting,task,demo,follow_up}'));
    assert.ok(
      !reverted.some((line) =>
        /activity_(status|priority)|notes\.title|_customer_deal_/.test(line),
      ),
    );

    // Rows from before the migration.
    await run(
      `INSERT INTO organizations (name, slug) VALUES ('Org', 'org');
       INSERT INTO users (name, email, password_hash) VALUES ('U', 'u@example.test', 'x');
       INSERT INTO organization_members (organization_id, user_id, role)
         SELECT o.id, u.id, 'owner' FROM organizations o, users u;
       INSERT INTO customers (organization_id, name) SELECT id, 'Customer' FROM organizations;
       INSERT INTO activities (organization_id, customer_id, type, subject, completed_at, created_at)
         SELECT organization_id, id, type, type::text,
                CASE WHEN type = 'call' THEN '2026-03-02T00:00:00Z'::timestamptz END, '2026-03-01T00:00:00Z'
           FROM customers, unnest(enum_range(NULL::activity_type)) AS type;
       INSERT INTO notes (organization_id, customer_id, created_by, content)
         SELECT c.organization_id, c.id, u.id, 'Old' FROM customers c, users u;`,
      'postgres',
    );
    await assert.rejects(run(inTransaction(migration), 'postgres'), /0008 must run as/);

    const trigger = 'CREATE TRIGGER "activities_set_updated_at_trg"';
    const before = (statement: string): [string, string] => [trigger, `${statement}; ${trigger}`];
    const faults: Array<[[string, string], RegExp]> = [
      [['SET NULL ("contact_id")', 'CASCADE'], /activities_org_customer_contact_fk is missing or/],
      [before('ALTER TABLE activities NO FORCE ROW LEVEL SECURITY'), /RLS on public\.activities/],
      [before('ALTER TABLE notes DISABLE ROW LEVEL SECURITY'), /RLS on public\.notes/],
      [
        before('GRANT TRUNCATE ON notes TO nexacrm_app'),
        /other privileges than expected on public\.notes/,
      ],
      [before('ALTER TABLE deals DISABLE TRIGGER USER'), /public\.deals has no updated_at trigger/],
      [["ENUM('low', 'medium', 'high')", "ENUM('low', 'medium', 'high', 'x')"], /priorities are/],
    ];
    for (const [[from, to], message] of faults) {
      assert.equal(migration.split(from).length, 2, from);
      await assert.rejects(run(inTransaction(migration.replace(from, to))), message);
      assert.deepEqual(await structure(), reverted);
    }
    // A row without a customer stops it, and nothing is changed.
    for (const table of ['activities', 'notes']) {
      await run(`UPDATE ${table} SET customer_id = NULL`, 'postgres');
      await assert.rejects(run(inTransaction(migration)), /contains null values/);
      assert.deepEqual(await structure(), reverted);
      await run(`UPDATE ${table} SET customer_id = (SELECT id FROM customers)`, 'postgres');
    }

    await run(inTransaction(migration));
    assert.deepEqual(await structure(), applied);
    const rows = await query(
      `SELECT subject, type, status, priority, contact_id,
              updated_at = created_at AS unchanged FROM activities ORDER BY subject`,
    );
    const expected = ['call', 'demo', 'email', 'follow_up', 'meeting', 'task'].map((subject) => ({
      subject,
      type: subject === 'demo' ? 'meeting' : subject,
      status: subject === 'call' ? 'completed' : 'pending',
      priority: 'medium',
      contact_id: null,
      unchanged: true,
    }));
    assert.deepEqual(rows, expected);
    assert.deepEqual(await query('SELECT title, content FROM notes'), [
      { title: null, content: 'Old' },
    ]);
    await run(revert);
    assert.deepEqual(await structure(), reverted);
    assert.equal((await query('SELECT 1 FROM activities'))?.length, 6);
  });

  it('comes with a check that finds the rows PostgreSQL does not notice', async () => {
    const { run, query } = createMigrationHarness(local);
    // Continues from the reverted state of the test before.
    await run(
      `INSERT INTO customers (organization_id, name) SELECT id, 'Other' FROM organizations;
       INSERT INTO deals (organization_id, customer_id, title)
         SELECT organization_id, id, 'Deal' FROM customers WHERE name = 'Other';
       UPDATE activities SET deal_id = (SELECT id FROM deals) WHERE subject = 'call';
       UPDATE notes SET customer_id = NULL;`,
      'postgres',
    );
    const check = readRevert('phase6-administrator-check');
    const [select = ''] = check.match(/SELECT 'activities'[^;]+/) ?? [];
    const rows = (await query(select)) as Array<Record<string, unknown>>;
    assert.deepEqual(
      rows.map((row) => Object.values(row).map(String)),
      [
        ['activities', '6', '0', '1'],
        ['notes', '1', '1', '0'],
      ],
    );
  });
});
