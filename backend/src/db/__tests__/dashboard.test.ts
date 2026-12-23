import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { startLocalDatabase, type LocalDatabase } from '../../local-db/local-database.js';
import { createCrmClient } from '../../test-support/crm-client.js';
import { applyOfflineTestEnv } from '../../test-support/offline-env.js';
import { startTestServer, type TestServer } from '../../test-support/http-server.js';
import {
  createOrganizationFixture,
  type Person,
  type PersonName,
} from '../../test-support/organization-fixture.js';

const inHours = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();

describe('Dashboard', () => {
  let local: LocalDatabase;
  let api: TestServer;
  let people: Record<PersonName, Person>;
  let crm: ReturnType<typeof createCrmClient>;
  let customer: { id: string };

  const load = async (part: string, query = '', who?: PersonName) =>
    Object.values(await crm.get(`/dashboard/${part}${query}`, who))[0] as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const deal = (body: object = {}, who?: PersonName) =>
    crm.addDeal({ title: 'Deal', customerId: customer.id, value: '100', ...body }, who);
  const activity = (body: object = {}) =>
    crm.addActivity({ title: 'Call', type: 'call', customerId: customer.id, ...body });
  const asAdministrator = (statement: string) =>
    local.runAs('postgres', (db) => db.exec(statement));

  before(async () => {
    local = await startLocalDatabase();
    applyOfflineTestEnv({ DATABASE_URL: local.url });
    api = await startTestServer();
    ({ people } = await createOrganizationFixture(api, local));
    crm = createCrmClient(api, people);
  });
  after(async () => {
    await api.close();
    await (await import('../client.js')).closePool();
    await local.close();
  });
  beforeEach(async () => {
    await asAdministrator('TRUNCATE customers CASCADE');
    customer = await crm.addCustomer({ name: 'Harbor' });
    // Another organization, which must never show up in any figure.
    const foreign = await crm.addCustomer({ name: 'Foreign Secret' }, 'outsider');
    await crm.addContact(foreign.id, 'Foreign', 'outsider');
    const about = { title: 'Foreign Secret', customerId: foreign.id };
    for (const stage of ['lead', 'closed_won']) {
      await crm.addDeal({ ...about, value: '9999', stage }, 'outsider');
    }
    for (const hours of [-1, 1]) {
      await crm.addActivity({ ...about, type: 'task', dueAt: inHours(hours) }, 'outsider');
    }
    await crm.addActivity({ ...about, type: 'task', status: 'completed' }, 'outsider');
  });

  it('counts everything, and keeps currencies apart', async () => {
    await crm.addCustomer({ name: 'Lakeside' });
    await crm.addContact(customer.id, 'Ida');
    await deal({ value: '0.01', probability: 50 });
    await deal({ value: '0.01', probability: 50 });
    await deal({ value: '1000.55', stage: 'negotiation' });
    await deal({ value: '70', stage: 'closed_won' });
    await deal({ value: '30', stage: 'closed_lost' });
    await deal({ value: '500', currency: 'EUR', probability: 33 });
    await activity({ dueAt: inHours(-1) });
    await activity({ dueAt: inHours(-2) });
    await activity({ dueAt: inHours(2) });
    await activity();
    await activity({ dueAt: inHours(-1), status: 'completed' });
    const expected = {
      customers: 2,
      contacts: 1,
      deals: { total: 6, open: 4, won: 1, lost: 1 },
      activities: { overdue: 2, upcoming: 1 },
      currencies: [
        {
          currency: 'EUR',
          openCount: 1,
          openValue: '500.00',
          weightedValue: '165.00',
          wonCount: 0,
          wonValue: '0.00',
          lostCount: 0,
          lostValue: '0.00',
        },
        {
          currency: 'USD',
          openCount: 3,
          openValue: '1000.57',
          // Rounded once, like the totals above the deal list.
          weightedValue: '750.42',
          wonCount: 1,
          wonValue: '70.00',
          lostCount: 1,
          lostValue: '30.00',
        },
      ],
    };
    assert.deepEqual(await load('overview'), expected);
    // Everyone may read, and sees the same.
    assert.deepEqual(await load('overview', '', 'viewer'), expected);
    // And the lists agree.
    assert.deepEqual((await crm.get('/deals/summary')).summary.currencies, expected.currencies);
    assert.equal((await crm.get('/activities?due=overdue')).pagination.total, 2);
  });

  it('is empty, not broken, for a new organization', async () => {
    await asAdministrator('TRUNCATE customers CASCADE');
    assert.deepEqual(await load('overview'), {
      customers: 0,
      contacts: 0,
      deals: { total: 0, open: 0, won: 0, lost: 0 },
      activities: { overdue: 0, upcoming: 0 },
      currencies: [],
    });
    const { stages, outcome } = await load('pipeline');
    assert.equal(stages.length, 6);
    assert.deepEqual(outcome, { won: 0, lost: 0, winRate: null, minimumClosed: 5 });
    assert.ok(Object.values(await load('recent-activity')).every((list) => !(list as []).length));
  });

  it('shows the pipeline by stage and currency', async () => {
    await deal({ value: '10.10', probability: 50 });
    await deal({ value: '20.20', probability: 10 });
    await deal({ value: '5', currency: 'EUR' });
    await deal({ value: '7', stage: 'closed_won' });
    const { stages } = await load('pipeline');
    assert.deepEqual(
      stages.map(({ stage, count }: { stage: string; count: number }) => [stage, count]),
      [
        ['lead', 3],
        ['qualified', 0],
        ['proposal', 0],
        ['negotiation', 0],
        ['closed_won', 1],
        ['closed_lost', 0],
      ],
    );
    assert.deepEqual(stages[0].currencies, [
      { currency: 'EUR', count: 1, value: '5.00', weightedValue: '0.50' },
      { currency: 'USD', count: 2, value: '30.30', weightedValue: '7.07' },
    ]);
  });

  it('names a win rate only when enough deals are closed', async () => {
    const outcome = async (query?: string) => (await load('pipeline', query)).outcome;
    for (const stage of ['closed_won', 'closed_won', 'closed_lost', 'closed_lost']) {
      await deal({ stage });
    }
    await deal();
    assert.equal((await outcome()).winRate, null);
    await deal({ stage: 'closed_lost' });
    await deal({ stage: 'closed_lost' });
    assert.deepEqual(await outcome(), { won: 2, lost: 4, winRate: 33.3, minimumClosed: 5 });
    // Would be 0 % by definition.
    for (let index = 0; index < 2; index += 1) await deal({ stage: 'closed_lost' });
    assert.deepEqual((await outcome('?stage=closed_lost')).winRate, null);
  });

  it('filters by assignee, stage and period, with contacts following their customer', async () => {
    const { member } = people;
    const lake = await crm.addCustomer({ name: 'Lakeside', assignedTo: member.id });
    await crm.addContact(customer.id, 'Ida');
    await crm.addContact(lake.id, 'Otto');
    await crm.addContact(lake.id, 'Eva');
    await deal({ assignedTo: member.id });
    await deal({ stage: 'proposal' });
    await activity({ assignedTo: member.id, dueAt: inHours(-1) });
    await activity({ dueAt: inHours(72) });
    const figures = async (query: string, who?: PersonName) => {
      const { customers, contacts, deals, activities } = await load('overview', query, who);
      return [customers, contacts, deals.total, activities.overdue, activities.upcoming];
    };
    assert.deepEqual(await figures(''), [2, 3, 2, 1, 1]);
    assert.deepEqual(await figures(`?assignedTo=${member.id}`), [1, 2, 1, 1, 0]);
    assert.deepEqual(await figures('?assignedTo=me', 'member'), [1, 2, 1, 1, 0]);
    assert.deepEqual(await figures('?assignedTo=unassigned'), [1, 1, 1, 0, 1]);
    assert.deepEqual(await figures('?stage=proposal'), [2, 3, 1, 1, 1]);
    assert.equal((await load('pipeline', '?stage=proposal')).stages[0].count, 0);

    await asAdministrator(
      `UPDATE customers SET created_at = '2026-01-31T23:59:59Z' WHERE name = 'Harbor';
       UPDATE contacts SET created_at = '2026-02-01T00:00:00Z' WHERE first_name = 'Ida';
       UPDATE deals SET created_at = '2026-02-28T23:59:59Z' WHERE stage = 'proposal'`,
    );
    const february = '?from=2026-02-01T00:00:00Z&before=2026-03-01T00:00:00Z';
    assert.deepEqual(await figures(february), [0, 1, 1, 0, 0]);
    // Activities count by their due time.
    assert.deepEqual(await figures(`?from=${inHours(48)}`), [0, 0, 0, 0, 1]);
    assert.deepEqual(await figures(`?before=${inHours(0)}`), [2, 3, 2, 1, 0]);
  });

  it('shows the latest records of each kind, five at most', async () => {
    for (let index = 0; index < 6; index += 1) await crm.addCustomer({ name: `C${index}` });
    const first = await deal({ title: 'First' });
    await deal({ title: 'Second' });
    await crm.succeed(200, crm.send('PATCH', `/deals/${first.id}`, { title: 'First, changed' }));
    await activity({ title: 'Late', dueAt: inHours(-1) });
    await activity({ title: 'Very late', dueAt: inHours(-9) });
    await activity({ title: 'Later', dueAt: inHours(9) });
    await activity({ title: 'Soon', dueAt: inHours(1) });
    await activity({ title: 'Done', status: 'completed' });
    await activity({ title: 'Done after', status: 'completed', assignedTo: people.member.id });
    const recent = async (query?: string) => {
      const lists = await load('recent-activity', query);
      return Object.fromEntries(
        Object.entries(lists as Record<string, Array<{ name?: string; title?: string }>>).map(
          ([name, rows]) => [name, rows.map((row) => row.name ?? row.title)],
        ),
      );
    };
    assert.deepEqual(await recent(), {
      newCustomers: ['C5', 'C4', 'C3', 'C2', 'C1'],
      updatedDeals: ['First, changed', 'Second'],
      completedActivities: ['Done after', 'Done'],
      upcomingActivities: ['Soon', 'Later'],
      overdueActivities: ['Very late', 'Late'],
    });
    assert.deepEqual(await recent(`?assignedTo=${people.member.id}`), {
      newCustomers: [],
      updatedDeals: [],
      completedActivities: ['Done after'],
      upcomingActivities: [],
      overdueActivities: [],
    });
    const past = await recent(`?before=${inHours(-2)}`);
    assert.deepEqual(past['completedActivities'], []);
    assert.deepEqual(past['overdueActivities'], ['Very late']);
  });

  it('shows nothing of another organization, and no personal data of colleagues', async () => {
    await activity({ assignedTo: people.member.id, dueAt: inHours(1) });
    await deal({ assignedTo: people.member.id });
    for (const part of ['overview', 'pipeline', 'recent-activity']) {
      const { text } = await crm.send('GET', `/dashboard/${part}`, undefined, 'viewer');
      assert.doesNotMatch(text, /Foreign|9999|example\.test|passwordHash/, part);
      const { identityToken } = people.owner;
      const path = `/api/v1/dashboard/${part}`;
      assert.equal((await api.request(path)).status, 401);
      assert.equal((await api.request(path, { token: identityToken })).status, 403);
    }
    const { deals } = await load('overview', '', 'outsider');
    assert.deepEqual(deals, { total: 2, open: 1, won: 1, lost: 0 });
  });

  it('refuses invalid and unknown filters', async () => {
    for (const part of ['overview', 'pipeline', 'recent-activity']) {
      for (const query of [
        'from=2026-02-01',
        'before=x',
        'from=2026-02-02T00:00:00Z&before=2026-02-01T00:00:00Z',
        'assignedTo=x',
        'stage=won',
        'organizationId=x',
        'stage=lead&stage=proposal',
      ]) {
        const response = await crm.send('GET', `/dashboard/${part}?${query}`);
        crm.assertError(response, 400, 'VALIDATION_ERROR', query);
      }
    }
  });
});
