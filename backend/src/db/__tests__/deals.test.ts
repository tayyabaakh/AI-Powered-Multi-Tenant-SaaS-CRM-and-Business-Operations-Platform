import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import {
  DEAL_STAGES,
  isClosedStage,
  STAGE_PROBABILITY,
  type DealStage,
} from '../../common/deal-pipeline.js';
import { startLocalDatabase, type LocalDatabase } from '../../local-db/local-database.js';
import {
  startTestServer,
  type ApiResponse,
  type TestServer,
} from '../../test-support/http-server.js';
import {
  createMigrationHarness,
  inTransaction,
  readMigration,
  readRevert,
} from '../../test-support/migration-harness.js';
import { applyOfflineTestEnv } from '../../test-support/offline-env.js';
import {
  createOrganizationFixture,
  type Person,
  type PersonName,
} from '../../test-support/organization-fixture.js';
import {
  activities,
  contacts,
  customers,
  deals,
  dealStageChanges,
  notes,
  organizationMembers,
} from '../schema/index.js';
import { withTenantTransaction } from '../tenant.js';

/**
 * Deals through the real API, pool, RLS and migrations on local PostgreSQL (PGlite). Its
 * connections share one session, so row locks and races are not covered.
 */
const DEALS = '/api/v1/deals';
const ROLES = ['owner', 'admin', 'manager', 'member', 'viewer'] as const;
const today = () => new Date().toISOString().slice(0, 10);

describe('Deals', () => {
  let local: LocalDatabase;
  let api: TestServer;
  let people: Record<PersonName, Person>;
  let orgId: string;
  let otherOrgId: string;
  /** Exists before every test. */
  let customer: { id: string };
  let contact: { id: string };

  const send = (method: string, path: string, body?: unknown, who: PersonName = 'owner') =>
    api.request(path, { method, token: people[who].token, ...(body ? { body } : {}) });
  const succeed = async (status: number, request: Promise<ApiResponse>) => {
    const response = await request;
    assert.equal(response.status, status, response.text);
    return response.body;
  };
  const create = async (body: object = {}, who?: PersonName) =>
    (
      await succeed(
        201,
        send('POST', DEALS, { title: 'Deal', customerId: customer.id, value: '100', ...body }, who),
      )
    ).deal;
  const patch = (id: string, body: object, who?: PersonName) =>
    send('PATCH', `${DEALS}/${id}`, body, who);
  const move = (id: string, stage: string, who?: PersonName, rest: object = {}) =>
    send('PATCH', `${DEALS}/${id}/stage`, { stage, ...rest }, who);
  const read = async (id: string) => succeed(200, send('GET', `${DEALS}/${id}`));
  const titles = async (query: string, who?: PersonName): Promise<string[]> =>
    (await succeed(200, send('GET', `${DEALS}${query}`, undefined, who))).deals.map(
      ({ title }: { title: string }) => title,
    );
  const summary = async (query = '', who?: PersonName) =>
    (await succeed(200, send('GET', `${DEALS}/summary${query}`, undefined, who))).summary
      .currencies;
  const addCustomer = async (name: string, who?: PersonName) =>
    (await succeed(201, send('POST', '/api/v1/customers', { name }, who))).customer;
  const addContact = async (customerId: string, firstName: string, who?: PersonName) => {
    const path = `/api/v1/customers/${customerId}/contacts`;
    return (await succeed(201, send('POST', path, { firstName, lastName: 'Berg' }, who))).contact;
  };
  const assertError = (response: ApiResponse, status: number, code: string, label = ''): void => {
    assert.deepEqual([response.status, response.body?.error?.code], [status, code], label);
  };
  const assertInvalid = (response: ApiResponse, field: string): void => {
    assertError(response, 400, 'VALIDATION_ERROR', field);
    const { fieldErrors } = response.body.error.details;
    assert.deepEqual(Object.keys(fieldErrors), [field], response.text);
  };

  before(async () => {
    local = await startLocalDatabase();
    applyOfflineTestEnv({ DATABASE_URL: local.url });
    api = await startTestServer();
    ({ people, orgId, otherOrgId } = await createOrganizationFixture(api, local));
  });
  after(async () => {
    await api.close();
    await (await import('../client.js')).closePool();
    await local.close();
  });
  beforeEach(async () => {
    await local.runAs('postgres', (db) => db.exec('TRUNCATE customers CASCADE'));
    customer = await addCustomer('Harbor Freight');
    contact = await addContact(customer.id, 'Ida');
  });

  describe('CRUD', () => {
    it('creates, reads, changes and deletes a deal', async () => {
      const deal = await create({
        title: '  Annual contract ',
        contactId: contact.id,
        description: 'Three sites',
        value: '1250.5',
        currency: 'EUR',
        stage: 'proposal',
        probability: 60,
        expectedCloseDate: '2027-02-28',
        assignedTo: people.member.id,
      });
      const { id, createdAt, updatedAt, ...rest } = deal;
      assert.ok(Date.parse(createdAt) && Date.parse(updatedAt));
      assert.deepEqual(rest, {
        organizationId: orgId,
        customerId: customer.id,
        contactId: contact.id,
        title: 'Annual contract',
        description: 'Three sites',
        value: '1250.50',
        currency: 'EUR',
        stage: 'proposal',
        probability: 60,
        expectedCloseDate: '2027-02-28',
        actualCloseDate: null,
        assignedTo: people.member.id,
        createdBy: people.owner.id,
        customer: { id: customer.id, name: 'Harbor Freight' },
        contact: { id: contact.id, firstName: 'Ida', lastName: 'Berg' },
        assignee: { userId: people.member.id, role: 'member' },
      });
      const found = await read(id);
      assert.deepEqual(found.deal, deal);
      assert.equal(found.stageChanges.length, 1);

      const changed = await succeed(
        200,
        patch(id, { title: 'Renamed', description: null, contactId: null, assignedTo: null }),
      );
      assert.equal(changed.deal.title, 'Renamed');
      for (const field of ['description', 'contactId', 'contact', 'assignedTo', 'assignee']) {
        assert.equal(changed.deal[field], null, field);
      }
      assert.equal(changed.deal.value, '1250.50');
      assert.equal(changed.deal.probability, 60);
      assert.ok(Date.parse(changed.deal.updatedAt) > Date.parse(updatedAt));

      assert.equal((await send('DELETE', `${DEALS}/${id}`)).status, 204);
      assertError(await send('GET', `${DEALS}/${id}`), 404, 'DEAL_NOT_FOUND');
      assert.equal((await send('GET', `/api/v1/customers/${customer.id}`)).status, 200);
    });

    it('starts deals as unassigned leads in dollars, with the usual probability', async () => {
      const deal = await create();
      assert.deepEqual(
        [deal.stage, deal.probability, deal.currency, deal.value, deal.assignedTo],
        ['lead', 10, 'USD', '100.00', null],
      );
    });

    it('never gives out names or email addresses of colleagues', async () => {
      const deal = await create({ assignedTo: people.member.id });
      for (const path of [DEALS, `${DEALS}/${deal.id}`]) {
        const { text } = await send('GET', path);
        assert.doesNotMatch(text, /@example\.test|"name":"(owner|member)"|password/);
      }
    });
  });

  describe('Validation', () => {
    it('refuses invalid values, and says which field is wrong', async () => {
      const deal = await create();
      const long = 'x'.repeat(5001);
      for (const [field, values] of Object.entries({
        title: ['', '   ', 'x'.repeat(201), null, 'nul\0'],
        customerId: ['nope', null, crypto.randomUUID()],
        contactId: ['nope', crypto.randomUUID()],
        description: [long],
        value: ['-1', '1.005', '1e3', 'NaN', '', '1234567890123', 100, null, 'Infinity'],
        currency: ['usd', 'XXX', '', null],
        stage: ['won', 'qualification', '', null],
        probability: [-1, 101, 50.5, '50', null],
        expectedCloseDate: ['2027-02-30', '28.02.2027', '2027-02-28T00:00:00Z', '0000-01-01'],
        assignedTo: ['me', crypto.randomUUID()],
      })) {
        for (const value of values) {
          const base = { title: 'Deal', customerId: customer.id, value: '1' };
          assertInvalid(await send('POST', DEALS, { ...base, [field]: value }), field);
          assertInvalid(await patch(deal.id, { [field]: value }), field);
        }
      }
      for (const field of ['title', 'customerId', 'value']) {
        const base = { title: 'Deal', customerId: customer.id, value: '1' };
        assertInvalid(await send('POST', DEALS, { ...base, [field]: undefined }), field);
      }
      assertError(await patch(deal.id, {}), 400, 'VALIDATION_ERROR');
      assert.deepEqual((await read(deal.id)).deal, deal);
    });

    it('refuses protected and unknown fields instead of ignoring them', async () => {
      const deal = await create();
      for (const forged of [
        { organizationId: otherOrgId },
        { createdBy: people.admin.id },
        { id: crypto.randomUUID() },
        { createdAt: '2020-01-01T00:00:00Z' },
      ]) {
        const base = { title: 'Deal', customerId: customer.id, value: '1' };
        for (const response of [
          await send('POST', DEALS, { ...base, ...forged }),
          await patch(deal.id, { title: 'Forged', ...forged }),
          await move(deal.id, 'proposal', 'owner', forged),
        ]) {
          assertError(response, 400, 'VALIDATION_ERROR', JSON.stringify(forged));
        }
      }
      assertError(
        await send('GET', `${DEALS}?organizationId=${otherOrgId}`),
        400,
        'VALIDATION_ERROR',
      );
      assert.deepEqual((await read(deal.id)).deal, deal);
    });

    it('refuses invalid IDs and query parameters', async () => {
      for (const [method, path, body] of [
        ['GET', 'nope'],
        ['PATCH', 'nope', { title: 'A' }],
        ['PATCH', 'nope/stage', { stage: 'lead' }],
        ['DELETE', 'nope'],
      ] as const) {
        assertError(await send(method, `${DEALS}/${path}`, body), 400, 'VALIDATION_ERROR', path);
      }
      const filters = [
        'stage=open',
        'stage=lead&stage=proposal',
        'assignedTo=everyone',
        'customerId=1',
        'expectedCloseFrom=yesterday',
        'expectedCloseTo=2027-13-01',
        'currency=usd',
        'minValue=1',
        'maxValue=1',
        'currency=USD&minValue=-1',
        'currency=USD&maxValue=abc',
        `search=${'x'.repeat(101)}`,
        'unknown=1',
      ];
      const paging = ['page=0', 'page=1.5', 'pageSize=0', 'pageSize=101', 'sort=createdBy'];
      for (const query of [...filters, ...paging, 'order=up', 'sort=value;DROP']) {
        assertError(await send('GET', `${DEALS}?${query}`), 400, 'VALIDATION_ERROR', query);
      }
      for (const query of [...filters, 'page=1']) {
        assertError(await send('GET', `${DEALS}/summary?${query}`), 400, 'VALIDATION_ERROR', query);
      }
    });
  });

  describe('Money', () => {
    it('keeps amounts exact, up to the largest', async () => {
      for (const [value, stored] of [
        ['0', '0.00'],
        ['0.1', '0.10'],
        ['1.15', '1.15'],
        ['999999999999.99', '999999999999.99'],
      ] as const) {
        const deal = await create({ value });
        assert.equal(deal.value, stored);
        assert.equal((await read(deal.id)).deal.value, stored);
      }
    });

    it('is protected in the database as well', async () => {
      const { id } = await create();
      const inDatabase = (values: Partial<typeof deals.$inferInsert>) =>
        withTenantTransaction(orgId, (tx) => tx.update(deals).set(values).where(eq(deals.id, id)));
      await assert.rejects(inDatabase({ value: '-0.01' }), /deals_value_non_negative_chk/);
      await assert.rejects(inDatabase({ probability: 101 }), /deals_probability_range_chk/);
      await assert.rejects(inDatabase({ probability: -1 }), /deals_probability_range_chk/);
    });
  });

  describe('Listing', () => {
    it('searches title and customer, and takes every character literally', async () => {
      const other = await addCustomer('Lakeside 100%');
      await create({ title: 'Annual contract' });
      await create({ title: 'Pilot_1', customerId: other.id });
      assert.deepEqual(await titles('?search=CONTRACT'), ['Annual contract']);
      assert.deepEqual(await titles('?search=harbor'), ['Annual contract']);
      assert.deepEqual(await titles('?search=100%25'), ['Pilot_1']);
      assert.deepEqual(await titles('?search=_'), ['Pilot_1']);
      assert.deepEqual(await titles('?search=nothing'), []);
    });

    it('filters by stage, assignee, customer, close date and value, also together', async () => {
      const other = await addCustomer('Lakeside');
      const mine = { assignedTo: people.owner.id };
      await create({ title: 'A', ...mine, expectedCloseDate: '2027-01-31', value: '10' });
      await create({ title: 'B', stage: 'proposal', customerId: other.id, value: '20' });
      await create({ title: 'C', ...mine, stage: 'proposal', expectedCloseDate: '2027-02-01' });
      await create({ title: 'D', currency: 'EUR', value: '20', assignedTo: people.member.id });
      const sorted = async (query: string) => titles(`?sort=title&order=asc&${query}`);
      assert.deepEqual(await sorted('stage=proposal'), ['B', 'C']);
      assert.deepEqual(await sorted('assignedTo=me'), ['A', 'C']);
      assert.deepEqual(await sorted('assignedTo=unassigned'), ['B']);
      assert.deepEqual(await sorted(`assignedTo=${people.member.id}`), ['D']);
      assert.deepEqual(await sorted(`customerId=${other.id}`), ['B']);
      assert.deepEqual(await sorted('expectedCloseFrom=2027-02-01'), ['C']);
      assert.deepEqual(await sorted('expectedCloseTo=2027-01-31'), ['A']);
      assert.deepEqual(await sorted('expectedCloseFrom=2027-01-31&expectedCloseTo=2027-02-01'), [
        'A',
        'C',
      ]);
      assert.deepEqual(await sorted('currency=USD&minValue=20'), ['B', 'C']);
      assert.deepEqual(await sorted('currency=USD&minValue=10&maxValue=20'), ['A', 'B']);
      assert.deepEqual(await sorted('stage=proposal&assignedTo=me'), ['C']);
    });

    it('sorts by the allowed fields, newest first by default', async () => {
      const other = await addCustomer('aardvark');
      await create({ title: 'beta', value: '9', stage: 'negotiation', probability: 5 });
      await create({ title: 'Alpha', value: '100', expectedCloseDate: '2027-01-01' });
      const last = { customerId: other.id, currency: 'EUR', value: '50', stage: 'proposal' };
      await create({ title: 'gamma', ...last, expectedCloseDate: '2026-12-31' });
      assert.deepEqual(await titles(''), ['gamma', 'Alpha', 'beta']);
      for (const [sort, expected] of Object.entries({
        title: ['Alpha', 'beta', 'gamma'],
        customer: ['gamma', 'beta', 'Alpha'],
        stage: ['Alpha', 'gamma', 'beta'],
        probability: ['beta', 'Alpha', 'gamma'],
        // Without a date last, in both directions.
        expectedCloseDate: ['gamma', 'Alpha', 'beta'],
        createdAt: ['beta', 'Alpha', 'gamma'],
        // One currency after the other, never mixed.
        value: ['gamma', 'beta', 'Alpha'],
      })) {
        const found = await titles(`?sort=${sort}&order=asc`);
        // Both belong to one customer, so only the ID decides their order.
        if (sort === 'customer') assert.equal(found[0], 'gamma');
        else assert.deepEqual(found, expected, sort);
      }
      assert.deepEqual(await titles('?sort=value&order=desc'), ['gamma', 'Alpha', 'beta']);
      assert.equal((await titles('?sort=expectedCloseDate&order=desc')).at(-1), 'beta');
    });

    it('splits the result into pages without gaps or repetitions', async () => {
      for (let index = 0; index < 7; index += 1) await create({ title: `Deal ${index}` });
      const seen: string[] = [];
      for (const page of [1, 2, 3, 4]) {
        const query = `?sort=stage&pageSize=3&page=${page}`;
        const { deals: rows, pagination } = await succeed(200, send('GET', `${DEALS}${query}`));
        assert.deepEqual(pagination, { page, pageSize: 3, total: 7, totalPages: 3 });
        seen.push(...rows.map(({ id }: { id: string }) => id));
      }
      assert.equal(new Set(seen).size, 7);
      // All are in the same stage, so only the ID gives them a fixed order.
      assert.deepEqual(seen, [...seen].sort());
    });
  });

  describe('Stages', () => {
    it('moves a deal, sets the usual probability, and records who moved it', async () => {
      const { id } = await create({ assignedTo: people.member.id });
      for (const stage of ['qualified', 'negotiation', 'proposal'] as const) {
        const { deal } = await succeed(200, move(id, stage, 'member'));
        assert.deepEqual([deal.stage, deal.probability], [stage, STAGE_PROBABILITY[stage]]);
        assert.equal(deal.actualCloseDate, null);
      }
      // The same stage again is not a move.
      await succeed(200, move(id, 'proposal', 'manager'));
      const { stageChanges } = await read(id);
      assert.deepEqual(
        stageChanges
          .map(({ fromStage, toStage, changedBy }: Record<string, string>) => [
            fromStage,
            toStage,
            changedBy,
          ])
          .reverse(),
        [
          [null, 'lead', people.owner.id],
          ['lead', 'qualified', people.member.id],
          ['qualified', 'negotiation', people.member.id],
          ['negotiation', 'proposal', people.member.id],
        ],
      );
    });

    it('closes a deal with a date and a fixed probability', async () => {
      const won = await create({ probability: 40 });
      const { deal } = await succeed(200, move(won.id, 'closed_won'));
      assert.deepEqual([deal.probability, deal.actualCloseDate], [100, today()]);
      const lost = await create();
      const past = { actualCloseDate: '2026-01-15' };
      const { deal: closed } = await succeed(200, move(lost.id, 'closed_lost', 'owner', past));
      assert.deepEqual([closed.probability, closed.actualCloseDate], [0, '2026-01-15']);
      // Other changes keep the date.
      const { deal: renamed } = await succeed(200, patch(lost.id, { title: 'Renamed' }));
      assert.equal(renamed.actualCloseDate, '2026-01-15');

      const direct = await create({ stage: 'closed_won', actualCloseDate: '2026-02-01' });
      assert.deepEqual([direct.probability, direct.actualCloseDate], [100, '2026-02-01']);
    });

    it('refuses combinations that contradict each other', async () => {
      const open = await create();
      const won = await create({ stage: 'closed_won' });
      const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      assertInvalid(await patch(won.id, { probability: 50 }), 'probability');
      assertInvalid(await patch(won.id, { actualCloseDate: null }), 'actualCloseDate');
      assertInvalid(await patch(won.id, { actualCloseDate: future }), 'actualCloseDate');
      assertInvalid(await patch(open.id, { actualCloseDate: '2026-01-01' }), 'actualCloseDate');
      assertInvalid(await patch(open.id, { stage: 'closed_lost', probability: 5 }), 'probability');
      const early = { actualCloseDate: '2026-01-01' };
      assertInvalid(await move(open.id, 'proposal', 'owner', early), 'actualCloseDate');
      assertInvalid(
        await move(open.id, 'closed_won', 'owner', { actualCloseDate: future }),
        'actualCloseDate',
      );
      assertInvalid(await move(open.id, 'archived'), 'stage');
      for (const { id, ...before } of [open, won]) {
        assert.deepEqual((await read(id)).deal, { id, ...before });
      }
    });

    it('keeps closed deals closed, except for those who may reopen them', async () => {
      const outcomes: Record<string, [number, number]> = {
        // Status codes for reopening a won and a lost deal.
        owner: [200, 200],
        admin: [200, 200],
        manager: [403, 200],
        member: [403, 403],
        viewer: [403, 403],
      };
      for (const role of ROLES) {
        for (const [index, stage] of (['closed_won', 'closed_lost'] as const).entries()) {
          const { id } = await create({ stage, assignedTo: people[role].id });
          const other: DealStage = stage === 'closed_won' ? 'closed_lost' : 'closed_won';
          for (const attempt of [
            () => move(id, 'negotiation', role),
            () => patch(id, { stage: 'negotiation' }, role),
            () => move(id, other, role),
          ]) {
            const response = await attempt();
            assert.equal(response.status, outcomes[role]?.[index], `${role} ${stage}`);
            const { deal } = await read(id);
            if (response.status === 403) {
              const code = role === 'viewer' ? 'FORBIDDEN' : 'DEAL_REOPEN_FORBIDDEN';
              assertError(response, 403, code);
              assert.equal(deal.stage, stage);
            } else {
              assert.equal(deal.actualCloseDate === null, !isClosedStage(deal.stage));
              await succeed(200, move(id, stage));
            }
          }
        }
      }
    });

    it('is protected in the database as well', async () => {
      const { id } = await create();
      const inDatabase = (values: Partial<typeof deals.$inferInsert>) =>
        withTenantTransaction(orgId, (tx) => tx.update(deals).set(values).where(eq(deals.id, id)));
      const closed = { stage: 'closed_won', probability: 100, actualCloseDate: today() } as const;
      for (const values of [
        { ...closed, actualCloseDate: null },
        { ...closed, probability: 99 },
        { ...closed, stage: 'closed_lost' as const },
        { actualCloseDate: today() },
      ]) {
        await assert.rejects(inDatabase(values), /deals_closed_consistent_chk/);
      }
      await assert.rejects(
        inDatabase({ stage: sql`'qualification'` as unknown as DealStage }),
        /invalid input value for enum/,
      );
      await inDatabase(closed);
    });

    it('lets nobody rewrite the history, not even the API itself', async () => {
      const { id } = await create();
      for (const attempt of [
        () => withTenantTransaction(orgId, (tx) => tx.delete(dealStageChanges)),
        () =>
          withTenantTransaction(orgId, (tx) =>
            tx.update(dealStageChanges).set({ toStage: 'closed_won' }),
          ),
      ]) {
        await assert.rejects(attempt(), /permission denied/);
      }
      assert.equal((await read(id)).stageChanges.length, 1);
    });
  });

  describe('Customer and contact', () => {
    it('accepts only a contact of the selected customer', async () => {
      const other = await addCustomer('Lakeside');
      const theirs = await addContact(other.id, 'Otto');
      const base = { title: 'Deal', customerId: customer.id, value: '1' };
      assertInvalid(await send('POST', DEALS, { ...base, contactId: theirs.id }), 'contactId');
      const deal = await create({ contactId: contact.id });
      assertInvalid(await patch(deal.id, { contactId: theirs.id }), 'contactId');
      const both = { customerId: other.id, contactId: contact.id };
      assertInvalid(await patch(deal.id, both), 'contactId');
      // Another customer starts without a contact, unless the change names one.
      const { deal: moved } = await succeed(200, patch(deal.id, { customerId: other.id }));
      assert.deepEqual([moved.customer.name, moved.contactId], ['Lakeside', null]);
      const { deal: complete } = await succeed(200, patch(deal.id, { contactId: theirs.id }));
      assert.equal(complete.contact.firstName, 'Otto');

      // Without the check in the API, PostgreSQL still refuses.
      await assert.rejects(
        withTenantTransaction(orgId, (tx) => tx.update(deals).set({ contactId: contact.id })),
        /deals_org_customer_contact_fk/,
      );
    });

    it('takes its activities and notes along to another customer, without the contacts', async () => {
      const deal = await create({ contactId: contact.id });
      const other = await addCustomer('Lakeside');
      const about = { customerId: customer.id, dealId: deal.id };
      const added = [
        await succeed(
          201,
          send('POST', '/api/v1/activities', {
            ...about,
            title: 'Call',
            type: 'call',
            contactId: contact.id,
          }),
        ),
        await succeed(201, send('POST', '/api/v1/notes', { ...about, content: 'Hello' })),
      ];
      // About the customer alone, so it stays.
      const general = await succeed(
        201,
        send('POST', '/api/v1/notes', { customerId: customer.id, content: 'General' }),
      );
      await succeed(200, patch(deal.id, { customerId: other.id }));
      const customerOf = async (path: string) => {
        const body = await succeed(200, send('GET', path));
        const { customer: found, contact: person } = body.activity ?? body.note;
        return [found.id, person ?? null];
      };
      const [activity, note] = added.map((body) => body.activity ?? body.note);
      assert.deepEqual(await customerOf(`/api/v1/activities/${activity.id}`), [other.id, null]);
      assert.deepEqual(await customerOf(`/api/v1/notes/${note.id}`), [other.id, null]);
      assert.deepEqual(await customerOf(`/api/v1/notes/${general.note.id}`), [customer.id, null]);
    });

    it('keeps the deal when its contact is deleted', async () => {
      const deal = await create({ contactId: contact.id });
      await succeed(204, send('DELETE', `/api/v1/contacts/${contact.id}`));
      const { deal: left } = await read(deal.id);
      assert.deepEqual(
        [left.contactId, left.contact, left.customerId, left.organizationId],
        [null, null, customer.id, orgId],
      );
    });

    it('still keeps a customer that has deals', async () => {
      await create();
      const response = await send('DELETE', `/api/v1/customers/${customer.id}`);
      assertError(response, 409, 'CUSTOMER_HAS_DEALS');
    });
  });

  describe('Permissions', () => {
    // Status codes for a deal that is assigned to someone else, or to the user.
    const all = { create: [201, 201], update: [200, 200], remove: [204, 204], won: [204, 204] };
    const expected: Record<string, Record<string, number[]>> = {
      owner: all,
      admin: all,
      manager: { ...all, won: [403, 403] },
      member: { create: [403, 201], update: [403, 200], remove: [403, 403], won: [403, 403] },
      viewer: { create: [403, 403], update: [403, 403], remove: [403, 403], won: [403, 403] },
    };

    for (const role of ROLES) {
      it(`gives ${role} exactly the expected access`, async () => {
        for (const [index, assignee] of [people.secondMember, people[role]].entries()) {
          const assignedTo = assignee.id;
          const check = (response: ApiResponse, action: string) =>
            assert.equal(response.status, expected[role]?.[action]?.[index], `${action} ${index}`);
          const base = { title: 'By role', customerId: customer.id, value: '1' };
          check(await send('POST', DEALS, { ...base, assignedTo }, role), 'create');

          const deal = await create({ title: 'Theirs', assignedTo });
          const path = `${DEALS}/${deal.id}`;
          for (const readable of [DEALS, path, `${DEALS}/summary`]) {
            assert.equal((await send('GET', readable, undefined, role)).status, 200, readable);
          }
          const changed = await patch(deal.id, { title: 'Changed' }, role);
          check(changed, 'update');
          check(await move(deal.id, 'proposal', role), 'update');
          const { deal: now } = await read(deal.id);
          const isAllowed = changed.status === 200;
          assert.deepEqual(
            [now.title, now.stage],
            isAllowed ? ['Changed', 'proposal'] : ['Theirs', 'lead'],
          );
          const removed = await send('DELETE', path, undefined, role);
          check(removed, 'remove');
          assert.equal((await send('GET', path)).status, removed.status === 204 ? 404 : 200);

          const won = await create({ stage: 'closed_won', assignedTo });
          check(await send('DELETE', `${DEALS}/${won.id}`, undefined, role), 'won');
        }
      });
    }

    it('requires an organization token on every route', async () => {
      const id = crypto.randomUUID();
      for (const [method, path] of [
        ['GET', DEALS],
        ['POST', DEALS],
        ['GET', `${DEALS}/summary`],
        ['GET', `${DEALS}/${id}`],
        ['PATCH', `${DEALS}/${id}`],
        ['PATCH', `${DEALS}/${id}/stage`],
        ['DELETE', `${DEALS}/${id}`],
      ] as const) {
        assert.equal((await api.request(path, { method })).status, 401, `${method} ${path}`);
        const identity = await api.request(path, { method, token: people.owner.identityToken });
        assertError(identity, 403, 'ORG_CONTEXT_REQUIRED', `${method} ${path}`);
      }
    });
  });

  describe('Assignment', () => {
    it('assigns what a member creates to that member, also for customers of others', async () => {
      const deal = await create({}, 'member');
      assert.deepEqual([deal.assignedTo, deal.createdBy], [people.member.id, people.member.id]);
    });

    it('does not let a member assign to others, take over, or give away', async () => {
      const own = await create({ assignedTo: people.member.id });
      const free = await create();
      const base = { title: 'Deal', customerId: customer.id, value: '1' };
      for (const assignedTo of [people.secondMember.id, null]) {
        const code = 'ASSIGNMENT_FORBIDDEN';
        assertError(await send('POST', DEALS, { ...base, assignedTo }, 'member'), 403, code);
        assertError(await patch(own.id, { assignedTo }, 'member'), 403, code);
      }
      const take = { assignedTo: people.member.id };
      assertError(await patch(free.id, take, 'member'), 403, 'FORBIDDEN');
      // Sending the unchanged value along is fine.
      await succeed(200, patch(own.id, { title: 'Renamed', ...take }, 'member'));
      // The access ends with the assignment.
      await succeed(200, patch(own.id, { assignedTo: people.secondMember.id }, 'manager'));
      assertError(await patch(own.id, { title: 'X' }, 'member'), 403, 'FORBIDDEN');
      assertError(await move(own.id, 'proposal', 'member'), 403, 'FORBIDDEN');
    });

    it('refuses people outside the organization, without saying whether they exist', async () => {
      const deal = await create();
      const answers: unknown[] = [];
      for (const assignedTo of [people.outsider.id, crypto.randomUUID()]) {
        const base = { title: 'Deal', customerId: customer.id, value: '1', assignedTo };
        for (const response of [
          await send('POST', DEALS, base),
          await patch(deal.id, { assignedTo }),
        ]) {
          assertInvalid(response, 'assignedTo');
          const { requestId: _requestId, ...error } = response.body.error;
          answers.push(error);
        }
      }
      for (const answer of answers) assert.deepEqual(answer, answers[0]);
      await assert.rejects(
        withTenantTransaction(orgId, (tx) =>
          tx.update(deals).set({ assignedTo: people.outsider.id }),
        ),
        /deals_org_assignee_fk/,
      );
    });

    it('keeps deal and history when the creator leaves the organization', async () => {
      const deal = await create({ assignedTo: null }, 'admin');
      await local.runAs('postgres', (db) =>
        db.query('BEGIN').then(async () => {
          await db.query('DELETE FROM organization_members WHERE user_id = $1', [people.admin.id]);
          const { rows } = await db.query(
            `SELECT d.organization_id, d.created_by, c.changed_by, c.organization_id AS history_org
               FROM deals d JOIN deal_stage_changes c ON c.deal_id = d.id WHERE d.id = $1`,
            [deal.id],
          );
          await db.query('ROLLBACK');
          assert.deepEqual(rows, [
            { organization_id: orgId, created_by: null, changed_by: null, history_org: orgId },
          ]);
        }),
      );
    });
  });

  describe('Tenant isolation', () => {
    it('answers 404 for deals of another organization, whatever the role there', async () => {
      const deal = await create({ title: 'Secret', contactId: contact.id });
      const path = `${DEALS}/${deal.id}`;
      for (const [method, target, body] of [
        ['GET', path],
        ['PATCH', path, { title: 'Stolen' }],
        ['PATCH', `${path}/stage`, { stage: 'closed_won' }],
        ['DELETE', path],
      ] as const) {
        const response = await send(method, target, body, 'outsider');
        assertError(response, 404, 'DEAL_NOT_FOUND', `${method} ${target}`);
        assert.ok(!/Secret|Harbor|Berg/.test(response.text));
        const unknown = target.replace(deal.id, crypto.randomUUID());
        const missing = await send(method, unknown, body, 'outsider');
        assert.equal(missing.body.error.message, response.body.error.message);
      }
      for (const query of ['', '?search=secret', `?customerId=${customer.id}`]) {
        assert.deepEqual(await titles(query, 'outsider'), []);
        assert.deepEqual(await summary(query, 'outsider'), []);
      }
      assert.deepEqual((await read(deal.id)).deal, deal);
    });

    it('refuses customers and contacts of another organization, like unknown ones', async () => {
      const foreign = await addCustomer('Foreign Secret', 'outsider');
      const foreignContact = await addContact(foreign.id, 'Foreign', 'outsider');
      const deal = await create();
      const answers: unknown[] = [];
      for (const customerId of [foreign.id, crypto.randomUUID()]) {
        for (const response of [
          await send('POST', DEALS, { title: 'A', value: '1', customerId }),
          await patch(deal.id, { customerId }),
        ]) {
          assertInvalid(response, 'customerId');
          answers.push(response.body.error.details);
        }
      }
      for (const answer of answers) assert.deepEqual(answer, answers[0]);
      const mixed = { customerId: customer.id, contactId: foreignContact.id };
      assertInvalid(await send('POST', DEALS, { title: 'A', value: '1', ...mixed }), 'contactId');
      assertInvalid(await patch(deal.id, { contactId: foreignContact.id }), 'contactId');
      for (const [values, key] of [
        [{ customerId: foreign.id }, /deals_org_customer_fk/],
        [{ customerId: foreign.id, contactId: foreignContact.id }, /deals_org_customer/],
      ] as const) {
        await assert.rejects(
          withTenantTransaction(orgId, (tx) => tx.update(deals).set(values)),
          key,
        );
      }
    });

    it('does the same in RLS alone, for queries without any organization condition', async () => {
      const deal = await create({ title: 'Secret' });
      await withTenantTransaction(otherOrgId, async (tx) => {
        assert.deepEqual(await tx.select().from(deals), []);
        assert.deepEqual(await tx.select().from(dealStageChanges), []);
        assert.deepEqual(await tx.update(deals).set({ title: 'X' }).returning(), []);
        assert.deepEqual(await tx.delete(deals).returning(), []);
      });
      const history = { dealId: deal.id, toStage: 'lead' } as const;
      for (const organizationId of [orgId, otherOrgId]) {
        // Refused by RLS, and by the foreign keys that include the organization.
        await assert.rejects(
          withTenantTransaction(otherOrgId, (tx) =>
            tx.insert(deals).values({ organizationId, customerId: customer.id, title: 'A' }),
          ),
          /row-level security|deals_org_customer_fk/,
        );
        await assert.rejects(
          withTenantTransaction(otherOrgId, (tx) =>
            tx.insert(dealStageChanges).values({ organizationId, ...history }),
          ),
          /row-level security|deal_stage_changes_org_deal_fk/,
        );
      }
      await assert.rejects(
        withTenantTransaction(orgId, (tx) =>
          tx.update(deals).set({ organizationId: otherOrgId }).where(eq(deals.id, deal.id)),
        ),
        /row-level security/,
      );
    });
  });

  describe('Deleting', () => {
    it('deletes history, activities and notes with the deal, and nothing else', async () => {
      const goes = await create({ title: 'Goes', contactId: contact.id });
      const stays = await create({ title: 'Stays' });
      await withTenantTransaction(orgId, async (tx) => {
        for (const { id: dealId } of [goes, stays]) {
          const common = { organizationId: orgId, customerId: customer.id, dealId };
          await tx.insert(activities).values({ ...common, type: 'call', title: 'Call' });
          await tx.insert(notes).values({ ...common, createdBy: people.owner.id, content: 'Hi' });
        }
      });
      await succeed(204, send('DELETE', `${DEALS}/${goes.id}`, undefined, 'manager'));
      await withTenantTransaction(orgId, async (tx) => {
        for (const table of [dealStageChanges, activities, notes]) {
          const rows = await tx.select({ dealId: table.dealId }).from(table);
          assert.deepEqual(rows, [{ dealId: stays.id }]);
        }
        assert.equal((await tx.select().from(customers)).length, 1);
        assert.equal((await tx.select().from(contacts)).length, 1);
        assert.equal((await tx.select().from(organizationMembers)).length, 6);
      });
    });
  });

  describe('Summary', () => {
    it('adds up exactly, per currency, with closed deals apart from open ones', async () => {
      await create({ value: '0.01', probability: 50 });
      await create({ value: '0.01', probability: 50 });
      await create({ value: '1000.55', stage: 'negotiation' });
      await create({ value: '500', stage: 'closed_won' });
      await create({ value: '70.01', stage: 'closed_lost' });
      await create({ value: '999999999999.99', currency: 'EUR', probability: 100 });
      await create({ value: '999999999999.99', currency: 'EUR', probability: 33 });
      const foreign = await addCustomer('Foreign', 'outsider');
      await create({ customerId: foreign.id, value: '7777' }, 'outsider');
      assert.deepEqual(await summary(), [
        {
          currency: 'EUR',
          openCount: 2,
          openValue: '1999999999999.98',
          weightedValue: '1329999999999.99',
          wonCount: 0,
          wonValue: '0.00',
          lostCount: 0,
          lostValue: '0.00',
        },
        {
          currency: 'USD',
          openCount: 3,
          openValue: '1000.57',
          // 0.005 + 0.005 + 750.4125. Rounding each deal would give 750.43.
          weightedValue: '750.42',
          wonCount: 1,
          wonValue: '500.00',
          lostCount: 1,
          lostValue: '70.01',
        },
      ]);
      assert.equal((await summary('', 'viewer')).length, 2);
    });

    it('uses exactly the filters of the list', async () => {
      const other = await addCustomer('Lakeside');
      await create({ value: '1', assignedTo: people.member.id, expectedCloseDate: '2027-01-01' });
      await create({ value: '2', customerId: other.id, title: 'Pilot' });
      await create({ value: '4', stage: 'closed_won' });
      await create({ value: '8', currency: 'EUR', stage: 'proposal' });
      for (const query of [
        '',
        '?search=lakeside',
        '?search=pilot',
        '?stage=closed_won',
        '?stage=proposal',
        '?assignedTo=me',
        '?assignedTo=unassigned',
        `?customerId=${other.id}`,
        '?expectedCloseTo=2027-01-01',
        '?currency=USD&minValue=2',
      ]) {
        const { deals: rows } = await succeed(200, send('GET', `${DEALS}${query}`));
        const counts = (await summary(query)).map(
          (row: Record<string, number>) =>
            (row['openCount'] ?? 0) + (row['wonCount'] ?? 0) + (row['lostCount'] ?? 0),
        );
        const total = counts.reduce((sum: number, count: number) => sum + count, 0);
        assert.equal(total, rows.length, query);
      }
      const [won] = await summary('?stage=closed_won');
      assert.deepEqual([won.openValue, won.weightedValue, won.wonValue], ['0.00', '0.00', '4.00']);
      assert.deepEqual(await summary('?search=nothing'), []);
    });
  });
});

describe('Migration 0007', () => {
  const migration = readMigration('0007_deals_pipeline');
  const revert = readRevert('phase5-revert-0007');
  let local: LocalDatabase;
  let harness: ReturnType<typeof createMigrationHarness>;
  before(async () => {
    local = await startLocalDatabase();
    harness = createMigrationHarness(local);
    // Later migrations build on this one, so they have to go first.
    await harness.run(readRevert('phase6-revert-0008'));
  });
  after(() => local.close());

  it('can be reverted and applied again with deals present, only by nexacrm_migrator', async () => {
    const { run, query, structure } = harness;
    const rows = (columns: string) => query(`SELECT ${columns} FROM deals ORDER BY title`);
    const applied = await structure();
    await assert.rejects(run(revert, 'postgres'), /must run as nexacrm_migrator/);
    assert.deepEqual(await structure(), applied);
    await run(revert);
    const reverted = await structure();
    assert.ok(
      reverted.includes(
        'type deal_stage {qualification,discovery,proposal,negotiation,closed_won,closed_lost}',
      ),
    );
    assert.ok(!reverted.some((line) => /deal_stage_changes|probability|contact_id/.test(line)));

    // Deals from before the migration, in every stage.
    await run(
      `INSERT INTO organizations (name, slug) VALUES ('Org', 'org');
       INSERT INTO customers (organization_id, name) SELECT id, 'Customer' FROM organizations;
       INSERT INTO deals (organization_id, customer_id, title, value, stage, updated_at)
       SELECT c.organization_id, c.id, position || ' deal', 1.25, stage, '2026-03-01T23:30:00Z'
         FROM customers c, unnest(enum_range(NULL::deal_stage)) WITH ORDINALITY AS s (stage, position);`,
      'postgres',
    );
    const old = await rows('title, value, stage');

    await assert.rejects(run(inTransaction(migration), 'postgres'), /0007 must run as/);
    const index = 'CREATE INDEX "deals_org_created_at_idx"';
    const before = (statement: string): [string, string] => [index, `${statement}; ${index}`];
    const faults: Array<[[string, string], RegExp]> = [
      [['SET NULL ("contact_id")', 'CASCADE'], /deals_org_customer_contact_fk is missing or/],
      [['SET NULL ("created_by")', 'CASCADE'], /deals_org_creator_fk is missing or different/],
      [before('ALTER TABLE deals NO FORCE ROW LEVEL SECURITY'), /RLS on public\.deals/],
      [
        ['GRANT SELECT, INSERT ON', 'GRANT SELECT, INSERT, UPDATE ON'],
        /other privileges than expected on public\.deal_stage_changes/,
      ],
      [
        before('REVOKE DELETE ON deals FROM nexacrm_app'),
        /other privileges than expected on public\.deals/,
      ],
      [
        ['ALTER TABLE "deal_stage_changes" FORCE ROW LEVEL SECURITY', 'SELECT 1'],
        /RLS on public\.deal_stage_changes/,
      ],
    ];
    for (const [[from, to], message] of faults) {
      assert.equal(migration.split(from).length, 2, from);
      await assert.rejects(run(inTransaction(migration.replace(from, to))), message);
      assert.deepEqual(await structure(), reverted);
    }

    await run(inTransaction(migration));
    assert.deepEqual(await structure(), applied);
    assert.deepEqual(
      await rows(
        'stage, probability, actual_close_date::text AS closed, contact_id, created_by, updated_at::text',
      ),
      DEAL_STAGES.map((stage) => ({
        stage,
        probability: STAGE_PROBABILITY[stage],
        closed: isClosedStage(stage) ? '2026-03-01' : null,
        contact_id: null,
        created_by: null,
        updated_at: '2026-03-01 23:30:00+00',
      })),
    );
    // And back again, with the deals and their old stage names intact.
    await run(revert);
    assert.deepEqual(await structure(), reverted);
    assert.deepEqual(await rows('title, value, stage'), old);
  });
});
